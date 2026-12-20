import {
  CPU,
  avrInstruction,
  AVRTimer,
  timer0Config,
  timer1Config,
  timer2Config,
  AVRUSART,
  usart0Config,
  AVRIOPort,
  portBConfig,
  portCConfig,
  portDConfig,
  AVRTWI,
  twiConfig,
  AVRADC,
  adcConfig,
} from 'avr8js';
import type { TWIEventHandler } from 'avr8js';
import { buildNetlist, pinKey, type Netlist, type ResolvedNet } from '@breadbox/verifiers';
import type { ProjectDoc, PartLookup } from '@breadbox/schema';
import { hexToProgram } from './hex.js';
import { SSD1306Device } from './devices/ssd1306.js';
import { LCD1602Device } from './devices/lcd1602.js';
import { MPU6050Device } from './devices/mpu6050.js';
import { BH1750Device } from './devices/bh1750.js';
import { BMP280Device } from './devices/bmp280.js';
import { VL53L0XDevice } from './devices/vl53l0x.js';
import { DHTDevice } from './devices/dht.js';

export type SimFaultType = 'open' | 'short_gnd' | 'stuck' | 'rail_sag' | 'stall';

export interface SimFault {
  type: SimFaultType;
  value?: number;
}

const F_CPU = 16_000_000;
const DUTY_WINDOW_CYCLES = Math.round(F_CPU * 0.02); // 20 ms

type PortName = 'B' | 'C' | 'D';

const PIN_TO_PORT: Record<string, { port: PortName; bit: number }> = {};
const REVERSE_PIN: Record<PortName, Array<string | undefined>> = {
  B: new Array(8).fill(undefined),
  C: new Array(8).fill(undefined),
  D: new Array(8).fill(undefined),
};
for (let i = 0; i <= 7; i++) {
  PIN_TO_PORT[`D${i}`] = { port: 'D', bit: i };
  REVERSE_PIN.D[i] = `D${i}`;
}
for (let i = 0; i <= 5; i++) {
  PIN_TO_PORT[`D${8 + i}`] = { port: 'B', bit: i };
  REVERSE_PIN.B[i] = `D${8 + i}`;
  PIN_TO_PORT[`A${i}`] = { port: 'C', bit: i };
  REVERSE_PIN.C[i] = `A${i}`;
}

interface I2CDevice {
  start?(): void;
  stop?(): void;
  writeByte(value: number): void;
  readByte?(): number;
}

interface DeviceBinding {
  componentId: string;
  kind: string;
  params: Record<string, unknown>;
  boardPins: Record<string, string | undefined>;
  distanceCm?: number;
  oled?: SSD1306Device;
  lcd?: LCD1602Device;
  mpu6050?: MPU6050Device;
  bh1750?: BH1750Device;
  bmp280?: BMP280Device;
  vl53l0x?: VL53L0XDevice;
  dht?: DHTDevice;
  isRgbLed?: boolean;
  motor?: { driverId: string; in1?: string; in2?: string; en?: string };
  relayIn?: string;
  analogVolts?: number;
  digitalValue?: number;
}

export interface SimState {
  timeMs: number;
  pins: Record<string, number>;
  leds: Record<string, number>;
  rgbLeds: Record<string, { r: number; g: number; b: number }>;
  buzzers: Record<string, { on: boolean; freqHz: number }>;
  servos: Record<string, number>;
  motors: Record<string, { speed: number; duty: number; direction: number }>;
  displays: Record<
    string,
    | { kind: 'oled'; width: number; height: number; litPixels: number; displayOn: boolean; framebufferBase64: string }
    | { kind: 'lcd'; width: number; height: number; text: string[] }
  >;
  /** Relay / MOSFET switch states, keyed by component id. */
  relays: Record<string, { on: boolean }>;
  /** Virtual sensor readings (HC-SR04 cm, analog volts, button pressed/released), keyed by component id. */
  sensors: Record<string, { value: number; unit?: string; label?: string }>;
  /** Per-component activity derived from connected board pin levels — drives generic 3D actuators/sensors. */
  activity: Record<string, { signal: number; powered: boolean }>;
  /** Active injected faults keyed by component id (or "rail" for global rail sag). */
  faults?: Record<string, SimFault>;
  serial: string;
  power?: DynamicPowerState;
}

export interface PowerEvent {
  atMs: number;
  railV: number;
  currentA: number;
  kind: 'brownout_reset';
}

export interface DynamicPowerState {
  railV: number;
  batteryV: number;
  currentA: number;
  capV: number;
  brownoutCount: number;
  events: PowerEvent[];
  source: string;
  stalled: string[];
}

interface PowerMotor {
  componentId: string;
  stallA: number;
  noLoadA: number;
  stalled: boolean;
  viaRelay: boolean;
  binding: DeviceBinding;
}

interface PowerModel {
  vocV: number;
  rintOhm: number;
  dropoutV: number;
  mainRailV: number;
  brownoutV: number;
  vinFed: boolean;
  usbImplicit: boolean;
  baseLoadsA: number;
  capFarads: number;
  sourceId: string;
  railV: number;
  batteryV: number;
  currentA: number;
  capV: number;
  brownoutCount: number;
  events: PowerEvent[];
  nextBrownoutCycle: number;
  lastPowerCycle: number;
  motors: PowerMotor[];
}

class I2CBus implements TWIEventHandler {
  private current?: I2CDevice;
  constructor(private sim: AvrSimulator) {}
  start(): void {
    this.sim.twi.completeStart();
  }
  stop(): void {
    this.current?.stop?.();
    this.current = undefined;
    this.sim.twi.completeStop();
  }
  connectToSlave(addr: number, _write: boolean): void {
    const dev = this.sim.getI2CDevice(addr);
    this.current = dev;
    dev?.start?.();
    this.sim.twi.completeConnect(!!dev);
  }
  writeByte(value: number): void {
    if (this.current) {
      this.current.writeByte(value);
      this.sim.twi.completeWrite(true);
    } else {
      this.sim.twi.completeWrite(false);
    }
  }
  readByte(_ack: boolean): void {
    this.sim.twi.completeRead(this.current?.readByte?.() ?? 0xff);
  }
}

const DRIVER_CHANNEL_MAP: Record<
  string,
  Partial<Record<'A' | 'B', { in1: string; in2: string; en?: string; outs: string[] }>>
> = {
  l298n: {
    A: { in1: 'IN1', in2: 'IN2', en: 'ENA', outs: ['OUT1', 'OUT2'] },
    B: { in1: 'IN3', in2: 'IN4', en: 'ENB', outs: ['OUT3', 'OUT4'] },
  },
  tb6612: {
    A: { in1: 'AIN1', in2: 'AIN2', en: 'PWMA', outs: ['AO1', 'AO2'] },
    B: { in1: 'BIN1', in2: 'BIN2', en: 'PWMB', outs: ['BO1', 'BO2'] },
  },
  drv8833: {
    A: { in1: 'AIN1', in2: 'AIN2', outs: ['AOUT1', 'AOUT2'] },
    B: { in1: 'BIN1', in2: 'BIN2', outs: ['BOUT1', 'BOUT2'] },
  },
  l9110s: {
    A: { in1: 'IA', in2: 'IB', outs: ['OA', 'OB'] },
  },
};

export class AvrSimulator {
  readonly cpu: CPU;
  readonly netlist: Netlist;
  readonly twi: AVRTWI;
  readonly adc: AVRADC;
  private readonly usart: AVRUSART;
  private readonly ports: Record<PortName, AVRIOPort>;
  private readonly timers: AVRTimer[];
  private readonly i2cDevices = new Map<number, I2CDevice>();
  private readonly bindings = new Map<string, DeviceBinding>();
  private readonly transitions = new Map<string, Array<{ cycle: number; value: number }>>();
  private readonly pinValues = new Map<string, number>();
  private readonly riseCycle = new Map<string, number>();
  private readonly toneFreqHz = new Map<string, number>();
  private readonly servoPulseUs = new Map<string, number>();
  private readonly faults = new Map<string, SimFault>();
  private readonly pending: Array<{ atCycle: number; fn: () => void }> = [];
  private serialBuffer = '';
  private powerModel?: PowerModel;

  constructor(doc: ProjectDoc, catalog: PartLookup, firmwareHex: string, opts: { enablePowerModel?: boolean } = {}) {
    this.netlist = buildNetlist(doc, catalog);
    this.cpu = new CPU(hexToProgram(firmwareHex));
    this.timers = [
      new AVRTimer(this.cpu, timer0Config),
      new AVRTimer(this.cpu, timer1Config),
      new AVRTimer(this.cpu, timer2Config),
    ];
    this.usart = new AVRUSART(this.cpu, usart0Config, F_CPU);
    this.usart.onByteTransmit = (value: number) => {
      this.serialBuffer += String.fromCharCode(value);
      if (this.serialBuffer.length > 20000) this.serialBuffer = this.serialBuffer.slice(-10000);
    };
    this.ports = {
      B: new AVRIOPort(this.cpu, portBConfig),
      C: new AVRIOPort(this.cpu, portCConfig),
      D: new AVRIOPort(this.cpu, portDConfig),
    };
    (['B', 'C', 'D'] as PortName[]).forEach((p) => {
      this.ports[p].addListener((value: number) => this.onPortChange(p, value));
    });
    this.twi = new AVRTWI(this.cpu, twiConfig, F_CPU);
    this.twi.eventHandler = new I2CBus(this);
    this.adc = new AVRADC(this.cpu, adcConfig);
    this.setupDevices(doc, catalog);
    // Closed-loop sandbox mode disables the internal T3 power model so the external
    // electromechanical solver owns rail voltage, brownout detection and MCU resets.
    if (opts.enablePowerModel !== false) this.setupPowerModel(doc, catalog);
  }

  // ── Wiring helpers ────────────────────────────────────────────────────────

  private netOf(componentId: string, pinId: string): ResolvedNet | undefined {
    const rp = this.netlist.pins.get(pinKey({ componentId, pinId }));
    if (!rp?.netId) return undefined;
    return this.netlist.nets.find((n) => n.id === rp.netId);
  }

  private boardPinsForNet(netId: string, visited = new Set<string>()): string[] {
    if (visited.has(netId)) return [];
    visited.add(netId);
    const net = this.netlist.nets.find((n) => n.id === netId);
    if (!net) return [];
    const result: string[] = [];
    for (const p of net.pins) {
      if (p.boardRules && ['gpio', 'adc', 'pwm'].includes(p.pin.role)) result.push(p.pin.id);
    }
    if (result.length > 0) return result;
    for (const p of net.pins) {
      if (p.part.behavioral?.kind === 'resistor') {
        const other = p.part.electrical.pins.find((pp) => pp.id !== p.pin.id);
        if (other) {
          const otherRp = this.netlist.pins.get(pinKey({ componentId: p.componentId, pinId: other.id }));
          if (otherRp?.netId) result.push(...this.boardPinsForNet(otherRp.netId, visited));
        }
      }
    }
    return result;
  }

  private boardPinForComponentPin(componentId: string, pinId: string): string | undefined {
    const rp = this.netlist.pins.get(pinKey({ componentId, pinId }));
    if (!rp?.netId) return undefined;
    return this.boardPinsForNet(rp.netId)[0];
  }

  getI2CDevice(address: number): I2CDevice | undefined {
    return this.i2cDevices.get(address);
  }

  // ── Device setup ──────────────────────────────────────────────────────────

  private setupDevices(doc: ProjectDoc, catalog: PartLookup): void {
    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      const behavioral = part?.behavioral;
      if (!behavioral) continue;
      const kind = behavioral.kind;
      const params = behavioral.params ?? {};
      const binding: DeviceBinding = { componentId, kind, params, boardPins: {} };

      switch (kind) {
        case 'led':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'A');
          break;
        case 'buzzer':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'PLUS');
          break;
        case 'button':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'A');
          // Buttons are wired active-low with the MCU's internal pull-up: unpressed reads HIGH.
          if (binding.boardPins.signal) {
            this.driveBoardInput(binding.boardPins.signal, 1);
            this.pinValues.set(binding.boardPins.signal, 1);
          }
          break;
        case 'servo':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'SIG');
          break;
        case 'hc_sr04':
          binding.boardPins.trig = this.boardPinForComponentPin(componentId, 'TRIG');
          binding.boardPins.echo = this.boardPinForComponentPin(componentId, 'ECHO');
          binding.distanceCm = 100;
          break;
        case 'analog_sensor': {
          const sensorName = String(params.sensor ?? '').toLowerCase();
          binding.boardPins.signal =
            this.boardPinForComponentPin(componentId, 'OUT') ??
            this.boardPinForComponentPin(componentId, 'AO') ??
            this.boardPinForComponentPin(componentId, 'S');
          if (sensorName === 'mpu6050') {
            const dev = new MPU6050Device();
            binding.mpu6050 = dev;
            const addr = typeof params.address === 'number' ? params.address : 0x68;
            this.i2cDevices.set(addr, dev);
          } else if (sensorName === 'bh1750') {
            const dev = new BH1750Device();
            binding.bh1750 = dev;
            const addr = typeof params.address === 'number' ? params.address : 0x23;
            this.i2cDevices.set(addr, dev);
          } else if (sensorName === 'bmp280' || sensorName === 'bme280') {
            const dev = new BMP280Device(sensorName === 'bme280' ? 'bme280' : 'bmp280');
            binding.bmp280 = dev;
            const addr = typeof params.address === 'number' ? params.address : 0x76;
            this.i2cDevices.set(addr, dev);
          } else if (sensorName === 'vl53l0x') {
            const dev = new VL53L0XDevice();
            binding.vl53l0x = dev;
            const addr = typeof params.address === 'number' ? params.address : 0x29;
            this.i2cDevices.set(addr, dev);
          }
          break;
        }
        case 'display_generic': {
          if (params.displayType === 'rgb') {
            binding.isRgbLed = true;
            binding.boardPins.r = this.boardPinForComponentPin(componentId, 'R');
            binding.boardPins.g = this.boardPinForComponentPin(componentId, 'G');
            binding.boardPins.b = this.boardPinForComponentPin(componentId, 'B');
          }
          break;
        }
        case 'oled_ssd1306': {
          const oled = new SSD1306Device();
          binding.oled = oled;
          const address = typeof params.address === 'number' ? params.address : 0x3c;
          this.i2cDevices.set(address, oled);
          break;
        }
        case 'lcd_16x2_i2c': {
          const lcd = new LCD1602Device(
            typeof params.cols === 'number' ? params.cols : 16,
            typeof params.rows === 'number' ? params.rows : 2,
          );
          binding.lcd = lcd;
          const address = typeof params.address === 'number' ? params.address : 0x27;
          this.i2cDevices.set(address, lcd);
          break;
        }
        case 'dc_motor': {
          const plusNet = this.netOf(componentId, 'M+');
          const driverPin = plusNet?.pins.find((p) => p.pin.role === 'motor_out');
          if (driverPin) {
            const driverComp = doc.components[driverPin.componentId];
            const driverPart = driverComp ? catalog.get(driverComp.partId) : undefined;
            const driverType = driverPart?.behavioral?.kind === 'motor_driver' ? String(driverPart.behavioral.params.type ?? '') : '';
            const channels = DRIVER_CHANNEL_MAP[driverType];
            if (channels) {
              const channel = channels.A?.outs.includes(driverPin.pin.id)
                ? 'A'
                : channels.B?.outs.includes(driverPin.pin.id)
                  ? 'B'
                  : undefined;
              const ch = channel ? channels[channel] : undefined;
              if (ch) {
                binding.motor = {
                  driverId: driverPin.componentId,
                  in1: this.boardPinForComponentPin(driverPin.componentId, ch.in1),
                  in2: this.boardPinForComponentPin(driverPin.componentId, ch.in2),
                  ...(ch.en ? { en: this.boardPinForComponentPin(driverPin.componentId, ch.en) } : {}),
                };
              }
            }
          }
          break;
        }
        case 'pump': {
          const plusNet = this.netOf(componentId, 'PLUS');
          const relayPin = plusNet?.pins.find((p) => p.part.behavioral?.kind === 'relay' && (p.pin.id === 'NO' || p.pin.id === 'NC'));
          if (relayPin) {
            binding.relayIn = this.boardPinForComponentPin(relayPin.componentId, 'IN');
          }
          break;
        }
        case 'relay':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'IN');
          break;
        case 'ws2812b':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'DIN') ?? this.boardPinForComponentPin(componentId, 'IN');
          break;
        case 'dht11':
        case 'dht22': {
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'DATA');
          binding.dht = new DHTDevice(kind);
          break;
        }
        default:
          break;
      }
      this.bindings.set(componentId, binding);
    }
  }

  // ── Pin state tracking ────────────────────────────────────────────────────

  private onPortChange(port: PortName, value: number): void {
    for (let bit = 0; bit < 8; bit++) {
      const pinId = REVERSE_PIN[port][bit];
      if (!pinId) continue;
      const v = (value >> bit) & 1;
      const prev = this.pinValues.get(pinId) ?? 0;
      if (v !== prev) this.onBoardPinChange(pinId, v, prev);
    }
  }

  private onBoardPinChange(pinId: string, value: number, prev: number): void {
    const cycle = this.cpu.cycles;
    let list = this.transitions.get(pinId);
    if (!list) {
      list = [];
      this.transitions.set(pinId, list);
    }
    list.push({ cycle, value });
    const cutoff = cycle - DUTY_WINDOW_CYCLES * 3;
    while (list.length > 2 && list[0].cycle < cutoff) list.shift();
    this.pinValues.set(pinId, value);

    // Servo pulse measurement & tone() frequency tracking
    if (value === 1) {
      const prevRise = this.riseCycle.get(pinId);
      if (prevRise !== undefined && cycle > prevRise) {
        const periodCycles = cycle - prevRise;
        const hz = F_CPU / periodCycles;
        if (hz >= 20 && hz <= 20000) this.toneFreqHz.set(pinId, Math.round(hz));
      }
      this.riseCycle.set(pinId, cycle);
    } else if (prev === 1) {
      const rise = this.riseCycle.get(pinId);
      if (rise !== undefined) {
        const pulseUs = (cycle - rise) / (F_CPU / 1_000_000);
        this.servoPulseUs.set(pinId, pulseUs);
      }
    }

    // DHT11/DHT22 single-wire start pulse detection
    const cyclesPerUs = F_CPU / 1_000_000;
    for (const b of this.bindings.values()) {
      if (!b.dht || b.boardPins.signal !== pinId) continue;
      if (this.faults.get(b.componentId)?.type === 'open' || this.faults.get(b.componentId)?.type === 'short_gnd') continue;
      b.dht.onHostPinChange(
        value,
        cycle,
        cyclesPerUs,
        (at, fn) => this.schedule(at, fn),
        (v) => this.driveBoardInput(pinId, v),
      );
    }

    // HC-SR04 trigger → schedule echo pulse
    if (value === 1 && prev === 0) {
      for (const b of this.bindings.values()) {
        if (b.kind !== 'hc_sr04' || b.boardPins.trig !== pinId) continue;
        const echoPin = b.boardPins.echo;
        if (!echoPin) continue;
        const dist = Math.max(2, Math.min(400, b.distanceCm ?? 100));
        // The HC-SR04 emits its eight-cycle 40 kHz burst before driving ECHO high.
        // Keep that ~250 us analog front-end delay so pulseIn() is already waiting
        // for the rising edge; a zero-delay echo can be missed after TRIG goes low.
        const startDelay = Math.round(250 * (F_CPU / 1_000_000));
        const echoWidth = Math.round(58 * dist * (F_CPU / 1_000_000));
        this.schedule(cycle + startDelay, () => this.driveBoardInput(echoPin, 1));
        this.schedule(cycle + startDelay + echoWidth, () => this.driveBoardInput(echoPin, 0));
      }
    }
  }

  private schedule(atCycle: number, fn: () => void): void {
    this.pending.push({ atCycle, fn });
    this.pending.sort((a, b) => a.atCycle - b.atCycle);
  }

  private processPending(): void {
    while (this.pending.length > 0 && this.pending[0].atCycle <= this.cpu.cycles) {
      const ev = this.pending.shift()!;
      ev.fn();
    }
  }

  private driveBoardInput(boardPinId: string, value: number): void {
    const pm = PIN_TO_PORT[boardPinId];
    if (!pm) return;
    this.ports[pm.port].setPin(pm.bit, !!value);
  }

  // ── T3 coupled electromechanical power model ──────────────────────────────

  private setupPowerModel(doc: ProjectDoc, catalog: PartLookup): void {
    const rules = this.netlist.board?.rules;
    if (!rules) return;
    const mainRailId: '5V' | '3V3' = !rules.rails.some((r) => r.id === '5V') && rules.rails.some((r) => r.id === '3V3') ? '3V3' : '5V';
    const mainRailV = mainRailId === '3V3' ? 3.3 : 5;
    const regulatorDropout = mainRailId === '3V3' ? 0.6 : 1.0;
    const brownoutV = rules.brownoutV;

    // Which source feeds the board (VIN or main rail)? Otherwise implicit USB.
    let sourceId = 'usb';
    let vocV = mainRailV;
    let rintOhm = 0.25;
    let vinFed = false;
    let usbImplicit = true;
    let dropoutV = 0;
    const boardComp = this.netlist.board!;
    const boardPowerPins = boardComp.part.electrical.pins.filter((p) => p.role === 'power' && p.direction === 'power');
    outer: for (const bp of boardPowerPins) {
      if (bp.rail !== 'VIN' && bp.rail !== mainRailId) continue;
      const net = this.netOf(boardComp.componentId, bp.id);
      if (!net) continue;
      const srcPin = net.pins.find((p) => p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power');
      if (srcPin) {
        const sp = srcPin.part.behavioral!.params;
        sourceId = srcPin.componentId;
        vocV = typeof sp.vocV === 'number' ? sp.vocV : mainRailV;
        rintOhm = typeof sp.rintOhm === 'number' ? sp.rintOhm : 0.25;
        vinFed = bp.rail === 'VIN';
        usbImplicit = false;
        dropoutV = vinFed ? regulatorDropout : 0;
        break outer;
      }
    }
    if (usbImplicit) {
      vocV = mainRailV;
      rintOhm = 0.25;
      dropoutV = 0;
      vinFed = false;
    }

    // Static base loads (everything except motors/pumps/sources/passives)
    const boardParams = boardComp.part.behavioral?.params ?? {};
    let baseLoadsA = typeof boardParams.idleMa === 'number' ? (boardParams.idleMa as number) / 1000 : 0.05;
    let capFarads = 0;
    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      const kind = part?.behavioral?.kind;
      if (!part || !kind) continue;
      if (['power_source', 'capacitor', 'resistor', 'mechanical', 'mcu_board', 'dc_motor', 'pump', 'motor_driver'].includes(kind)) {
        if (kind === 'capacitor') {
          const uf = part.behavioral?.params.capacitanceUf;
          if (typeof uf === 'number') capFarads += uf * 1e-6;
        }
        continue;
      }
      if (componentId === boardComp.componentId) continue;
      // Only count modules powered from a board rail or source (not unpowered)
      baseLoadsA += (part.electrical.typicalCurrentMa ?? 0) / 1000;
    }

    const motors: PowerMotor[] = [];
    for (const [componentId, b] of this.bindings) {
      if (b.kind === 'dc_motor') {
        motors.push({
          componentId,
          stallA: typeof b.params.stallCurrentA === 'number' ? (b.params.stallCurrentA as number) : 0.8,
          noLoadA: typeof b.params.noLoadCurrentA === 'number' ? (b.params.noLoadCurrentA as number) : 0.15,
          stalled: false,
          viaRelay: false,
          binding: b,
        });
      } else if (b.kind === 'pump') {
        motors.push({
          componentId,
          stallA: typeof b.params.stallCurrentA === 'number' ? (b.params.stallCurrentA as number) : 0.45,
          noLoadA: 0.3,
          stalled: false,
          viaRelay: true,
          binding: b,
        });
      }
    }

    this.powerModel = {
      vocV,
      rintOhm,
      dropoutV,
      mainRailV,
      brownoutV,
      vinFed,
      usbImplicit,
      baseLoadsA,
      capFarads,
      sourceId,
      railV: mainRailV,
      batteryV: vocV,
      currentA: baseLoadsA,
      capV: mainRailV,
      brownoutCount: 0,
      events: [],
      nextBrownoutCycle: 0,
      lastPowerCycle: this.cpu.cycles,
      motors,
    };
  }

  private updatePower(dtMs: number): void {
    const pm = this.powerModel;
    if (!pm) return;
    let motorA = 0;
    for (const m of pm.motors) {
      if (m.stalled) {
        motorA += m.stallA;
        continue;
      }
      if (m.viaRelay) {
        const on = m.binding.relayIn ? this.pinValue(m.binding.relayIn) : 0;
        if (on) motorA += m.noLoadA;
      } else if (m.binding.motor) {
        const in1 = this.pinValue(m.binding.motor.in1);
        const in2 = this.pinValue(m.binding.motor.in2);
        const duty = m.binding.motor.en ? this.dutyOf(m.binding.motor.en) : 1;
        const running = in1 !== in2;
        if (running) motorA += m.noLoadA + duty * (m.stallA - m.noLoadA);
      }
    }
    const totalA = pm.baseLoadsA + motorA;
    let batteryA = totalA;
    if (!pm.usbImplicit && pm.vinFed) {
      // Board loads go through the regulator; motors draw directly from the pack
      batteryA = pm.baseLoadsA / 0.85 + motorA;
    }
    const batteryV = Math.max(0, pm.vocV - batteryA * pm.rintOhm);
    let railTarget = pm.usbImplicit
      ? Math.min(pm.mainRailV, Math.max(0, batteryV))
      : pm.vinFed
        ? Math.min(pm.mainRailV, Math.max(0, batteryV - pm.dropoutV))
        : Math.min(pm.mainRailV, Math.max(0, batteryV));
    // Apply any injected rail_sag fault
    for (const f of this.faults.values()) {
      if (f.type === 'rail_sag') {
        const sagV = typeof f.value === 'number' && Number.isFinite(f.value) ? f.value : Math.max(0, pm.brownoutV - 0.3);
        railTarget = Math.min(railTarget, sagV);
      }
    }
    if (pm.capFarads > 0) {
      const tauMs = Math.max(0.01, pm.rintOhm * pm.capFarads * 1000);
      const alpha = 1 - Math.exp(-dtMs / tauMs);
      pm.capV += (railTarget - pm.capV) * alpha;
    } else {
      pm.capV = railTarget;
    }
    pm.railV = Math.max(0, Math.min(pm.mainRailV, pm.capV));
    pm.batteryV = batteryV;
    pm.currentA = totalA;

    if (pm.railV < pm.brownoutV && this.cpu.cycles >= pm.nextBrownoutCycle) {
      pm.events.push({
        atMs: Math.round((this.cpu.cycles / F_CPU) * 1000 * 100) / 100,
        railV: Math.round(pm.railV * 100) / 100,
        currentA: Math.round(totalA * 100) / 100,
        kind: 'brownout_reset',
      });
      pm.brownoutCount++;
      pm.nextBrownoutCycle = this.cpu.cycles + Math.round(0.05 * F_CPU);
      // Brownout reset: restart the MCU and clear in-flight peripherals
      this.cpu.reset();
      this.usart.reset();
      this.pending.length = 0;
      this.pinValues.clear();
      this.transitions.clear();
      this.servoPulseUs.clear();
      this.riseCycle.clear();
      this.toneFreqHz.clear();
    }
  }

  /** Inject or clear a hardware fault on a component (or "rail" for rail_sag). */
  setFault(componentId: string, fault: SimFault | null): boolean {
    if (!fault) {
      this.faults.delete(componentId);
      if (this.powerModel) {
        const m = this.powerModel.motors.find((x) => x.componentId === componentId);
        if (m) m.stalled = false;
      }
      return true;
    }
    this.faults.set(componentId, { ...fault });
    const b = this.bindings.get(componentId);
    if (fault.type === 'stall') {
      this.setMotorStall(componentId, true);
    } else if (fault.type === 'short_gnd' && b) {
      for (const pin of Object.values(b.boardPins)) {
        if (!pin) continue;
        this.setBoardAnalog(pin, 0);
      }
      if (b.analogVolts !== undefined) b.analogVolts = 0;
      if (b.digitalValue !== undefined) b.digitalValue = 0;
    }
    return true;
  }

  /** Active injected faults keyed by component id. */
  getFaults(): Record<string, SimFault> {
    const out: Record<string, SimFault> = {};
    for (const [k, v] of this.faults) out[k] = { ...v };
    return out;
  }

  /** Feed live IMU readings (m/s², rad/s, optional °C) to all attached MPU6050 devices. */
  setImuSample(ax: number, ay: number, az: number, gx: number, gy: number, gz: number, tempC?: number): number {
    let count = 0;
    for (const b of this.bindings.values()) {
      if (!b.mpu6050) continue;
      const ft = this.faults.get(b.componentId)?.type;
      if (ft === 'stuck') continue;
      if (ft === 'open' || ft === 'short_gnd') {
        b.mpu6050.setSample(0, 0, 0, 0, 0, 0, 0);
      } else {
        b.mpu6050.setSample(ax, ay, az, gx, gy, gz, tempC);
      }
      count++;
    }
    return count;
  }

  /** Set DHT11/DHT22 temperature (°C) and humidity (%RH) directly. */
  setDhtSample(componentId: string, tempC: number, humidityPct: number): boolean {
    const b = this.bindings.get(componentId);
    if (!b?.dht) return false;
    const ft = this.faults.get(componentId)?.type;
    if (ft === 'stuck') return true;
    if (ft === 'open' || ft === 'short_gnd') {
      b.dht.setSample(0, 0);
      return true;
    }
    b.dht.setSample(tempC, humidityPct);
    return true;
  }

  /**
   * Set a physical sensor value by componentId OR global env key:
   * 'light' (0..1 -> 0..65535 lux), 'lux', 'temperatureC', 'humidity',
   * 'pressureHpa', 'rain' (0..1), 'waterLevel' (0..1), 'distanceM'.
   */
  setSensorPhysical(keyOrComponentId: string, value: number): boolean {
    if (!Number.isFinite(value)) return false;
    const direct = this.bindings.get(keyOrComponentId);
    if (direct) {
      const ft = this.faults.get(keyOrComponentId)?.type;
      if (ft === 'stuck') return true;
      if (ft === 'open' || ft === 'short_gnd') return true;
      if (direct.bh1750) {
        direct.bh1750.setLux(value);
        return true;
      }
      if (direct.vl53l0x) {
        direct.vl53l0x.setDistanceM(value);
        return true;
      }
      if (direct.bmp280) {
        direct.bmp280.setTemperatureC(value);
        return true;
      }
      if (direct.dht) {
        direct.dht.setTemperatureC(value);
        return true;
      }
      if (direct.kind === 'hc_sr04') {
        direct.distanceCm = Math.max(2, Math.min(400, value * 100));
        return true;
      }
      return this.setEnvironmentValue(keyOrComponentId, value);
    }

    let matched = false;
    const key = keyOrComponentId;
    for (const [cid, b] of this.bindings) {
      const ft = this.faults.get(cid)?.type;
      const sensorName = String(b.params?.sensor ?? '').toLowerCase();
      if (key === 'light' || key === 'lux') {
        const lux = key === 'light' ? Math.max(0, Math.min(1, value)) * 65535 : Math.max(0, Math.min(65535, value));
        const norm = key === 'light' ? Math.max(0, Math.min(1, value)) : Math.max(0, Math.min(1, lux / 1000));
        if (b.bh1750) {
          if (ft !== 'stuck') b.bh1750.setLux(ft === 'open' || ft === 'short_gnd' ? 0 : lux);
          matched = true;
        } else if (/light|ldr|photo|lux|solar|uv/.test(sensorName)) {
          this.setEnvironmentValue(cid, norm);
          matched = true;
        }
      } else if (key === 'temperatureC') {
        if (b.bmp280) {
          if (ft !== 'stuck') b.bmp280.setTemperatureC(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
        if (b.dht) {
          if (ft !== 'stuck') b.dht.setTemperatureC(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
        if (b.mpu6050) {
          if (ft !== 'stuck') b.mpu6050.setTemperatureC(value);
          matched = true;
        }
        if (sensorName === 'lm35') {
          this.setEnvironmentValue(cid, Math.max(0, Math.min(1, value / 100)));
          matched = true;
        } else if (/temp|ds18|therm/.test(sensorName) && !b.bmp280 && !b.dht) {
          this.setEnvironmentValue(cid, Math.max(0, Math.min(1, (value + 10) / 60)));
          matched = true;
        }
      } else if (key === 'humidity') {
        if (b.bmp280 && b.bmp280.variant === 'bme280') {
          if (ft !== 'stuck') b.bmp280.setHumidity(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
        if (b.dht) {
          if (ft !== 'stuck') b.dht.setHumidity(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
      } else if (key === 'pressureHpa') {
        if (b.bmp280) {
          if (ft !== 'stuck') b.bmp280.setPressureHpa(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
      } else if (key === 'rain') {
        if (/rain|flood|wet/.test(sensorName)) {
          this.setEnvironmentValue(cid, Math.max(0, Math.min(1, value)));
          matched = true;
        }
      } else if (key === 'waterLevel') {
        if (/water|soil|moisture|flood|level|liquid/.test(sensorName)) {
          this.setEnvironmentValue(cid, Math.max(0, Math.min(1, value)));
          matched = true;
        }
      } else if (key === 'distanceM') {
        if (b.vl53l0x) {
          if (ft !== 'stuck') b.vl53l0x.setDistanceM(ft === 'open' || ft === 'short_gnd' ? 0 : value);
          matched = true;
        }
        if (b.kind === 'hc_sr04') {
          if (ft !== 'stuck') b.distanceCm = ft === 'open' || ft === 'short_gnd' ? 0 : Math.max(2, Math.min(400, value * 100));
          matched = true;
        }
      }
    }
    return matched;
  }

  /** Per-channel PWM duties (0..1) for all RGB LED modules. */
  getRgbLeds(): Record<string, { r: number; g: number; b: number }> {
    const out: Record<string, { r: number; g: number; b: number }> = {};
    for (const [cid, b] of this.bindings) {
      if (!b.isRgbLed) continue;
      const ft = this.faults.get(cid)?.type;
      if (ft === 'open' || ft === 'short_gnd') {
        out[cid] = { r: 0, g: 0, b: 0 };
        continue;
      }
      const invert = b.params?.commonAnode === true;
      const ch = (pinId?: string) => {
        const d = this.dutyOf(pinId);
        const v = invert ? 1 - d : d;
        return Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
      };
      out[cid] = { r: ch(b.boardPins.r), g: ch(b.boardPins.g), b: ch(b.boardPins.b) };
    }
    return out;
  }

  /** Mark a motor/pump as mechanically stalled (wheel blocked) or released. */
  setMotorStall(componentId: string, stalled: boolean): boolean {
    const pm = this.powerModel;
    if (!pm) return false;
    const m = pm.motors.find((x) => x.componentId === componentId);
    if (!m) return false;
    m.stalled = stalled;
    return true;
  }

  // ── Public control API ────────────────────────────────────────────────────

  /** Run unthrottled for the given number of simulated milliseconds. */
  runMs(ms: number): void {
    this.runCycles(Math.round(ms * (F_CPU / 1000)));
  }

  runCycles(cycles: number): void {
    const target = this.cpu.cycles + cycles;
    while (this.cpu.cycles < target) {
      const step = Math.min(256, target - this.cpu.cycles);
      for (let i = 0; i < step; i++) {
        avrInstruction(this.cpu);
        this.cpu.tick();
      }
      if (this.powerModel) {
        while (this.cpu.cycles - this.powerModel.lastPowerCycle >= F_CPU / 1000) {
          this.powerModel.lastPowerCycle += F_CPU / 1000;
          this.updatePower(1);
        }
      }
      this.processPending();
    }
  }

  /**
   * Set the logic level driven onto a component pin (e.g., IR sensor OUT, button A).
   * The connected board input pin is updated through the project's netlist.
   */
  setDigitalInput(componentId: string, pinId: string, value: number | boolean): boolean {
    const ft = this.faults.get(componentId)?.type;
    if (ft === 'stuck') return true;
    const boardPin = this.boardPinForComponentPin(componentId, pinId) ?? this.bindings.get(componentId)?.boardPins.signal;
    if (!boardPin) return false;
    const v = ft === 'open' || ft === 'short_gnd' ? 0 : value ? 1 : 0;
    this.driveBoardInput(boardPin, v);
    this.pinValues.set(boardPin, v);
    const b = this.bindings.get(componentId);
    if (b) b.digitalValue = v;
    return true;
  }

  /** Simulate a button press (active-low with pull-up). */
  pressButton(componentId: string, pressed: boolean): boolean {
    const b = this.bindings.get(componentId);
    if (!b || b.kind !== 'button') return false;
    const pin = b.boardPins.signal;
    if (!pin) return false;
    b.digitalValue = pressed ? 0 : 1;
    this.driveBoardInput(pin, pressed ? 0 : 1);
    this.pinValues.set(pin, pressed ? 0 : 1);
    return true;
  }

  /**
   * Apply a normalized physical-environment reading (0..1) to a generic IoT sensor.
   * Soil moisture is normalized as moisture (0 = dry, 1 = wet) while the module's AO
   * voltage is inverted (wetter soil → lower reading). Other analog sensors map 0..1
   * linearly to 0..5 V; digital-output sensors switch at 0.5 (active-low sensors inverted).
   */
  setEnvironmentValue(componentId: string, normalized: number): boolean {
    const binding = this.bindings.get(componentId);
    if (!binding) return false;
    const ft = this.faults.get(componentId)?.type;
    if (ft === 'stuck') return true;
    const n = ft === 'open' || ft === 'short_gnd' ? 0 : Math.max(0, Math.min(1, Number.isFinite(normalized) ? normalized : 0.5));
    // Protocol sensors mapped from normalized 0..1
    if (binding.bh1750) {
      binding.bh1750.setLux(n * 65535);
      return true;
    }
    if (binding.vl53l0x) {
      binding.vl53l0x.setDistanceM(n * 2.0);
      return true;
    }
    if (binding.bmp280) {
      binding.bmp280.setTemperatureC(-10 + n * 60);
      return true;
    }
    if (binding.dht) {
      const tempC = binding.dht.variant === 'dht11' ? n * 50 : -20 + n * 80;
      binding.dht.setTemperatureC(tempC);
      return true;
    }
    if (binding.kind === 'hc_sr04') {
      binding.distanceCm = Math.max(2, Math.min(400, 2 + n * 398));
      return true;
    }
    const sensor = String(binding.params?.sensor ?? '');
    let pinId: string | undefined;
    let boardPin: string | undefined;
    for (const cand of ['AO', 'OUT', 'S', 'DO', 'SIG', 'DATA', 'DQ']) {
      const bp = this.boardPinForComponentPin(componentId, cand);
      if (bp) {
        pinId = cand;
        boardPin = bp;
        break;
      }
    }
    if (!pinId || !boardPin) return false;
    if (/^A[0-5]$/.test(boardPin)) {
      if (ft === 'open' || ft === 'short_gnd') return this.setAnalogInput(componentId, pinId, 0);
      const voltageNorm = sensor === 'soil_moisture' ? 1 - n : n;
      return this.setAnalogInput(componentId, pinId, voltageNorm * 5);
    }
    if (ft === 'open' || ft === 'short_gnd') return this.setDigitalInput(componentId, pinId, 0);
    let level = n >= 0.5;
    if (sensor === 'ir_obstacle' || sensor === 'hall' || sensor === 'ir_line') level = !level;
    return this.setDigitalInput(componentId, pinId, level);
  }

  /** Drive an analog voltage (0..5 V) onto a component pin connected to an ADC channel. */
  setAnalogInput(componentId: string, pinId: string, volts: number): boolean {
    const ft = this.faults.get(componentId)?.type;
    if (ft === 'stuck') return true;
    const boardPin = this.boardPinForComponentPin(componentId, pinId) ?? this.bindings.get(componentId)?.boardPins.signal;
    if (!boardPin) return false;
    const clamped = ft === 'open' || ft === 'short_gnd' ? 0 : Math.max(0, Math.min(5, volts));
    const b = this.bindings.get(componentId);
    if (b) b.analogVolts = clamped;
    return this.setBoardAnalog(boardPin, clamped);
  }

  setBoardAnalog(boardPinId: string, volts: number): boolean {
    const m = /^A([0-5])$/.exec(boardPinId);
    if (m) {
      const channel = Number(m[1]);
      this.adc.channelValues[channel] = Math.max(0, Math.min(5, volts));
      return true;
    }
    const pm = PIN_TO_PORT[boardPinId];
    if (pm) {
      this.driveBoardInput(boardPinId, volts > 2.5 ? 1 : 0);
      this.pinValues.set(boardPinId, volts > 2.5 ? 1 : 0);
      return true;
    }
    return false;
  }

  /** Reset the MCU (CPU + peripherals + pending events) without rebuilding device bindings. */
  resetMcu(): void {
    this.cpu.reset();
    this.usart.reset();
    this.pending.length = 0;
    this.pinValues.clear();
    this.transitions.clear();
    this.servoPulseUs.clear();
    this.riseCycle.clear();
    this.toneFreqHz.clear();
  }

  /** Last driven/read logic level of a board pin (e.g. "D6", "A0"). */
  getPinValue(pinId: string): number {
    return this.pinValues.get(pinId) ?? 0;
  }

  /** PWM duty (0..1) measured over the last 20 ms window on a board pin. */
  getDuty(pinId: string): number {
    return this.dutyOf(pinId);
  }

  /** Last measured servo pulse width in microseconds on a board pin, if any. */
  getServoPulseUs(pinId: string): number | undefined {
    return this.servoPulseUs.get(pinId);
  }

  /** Return and clear buffered UART output (incremental serial monitor feed). */
  drainSerial(): string {
    const s = this.serialBuffer;
    this.serialBuffer = '';
    return s;
  }

  /** Set the distance reported by an HC-SR04 (cm). */
  setDistanceCm(componentId: string, cm: number): boolean {
    const ft = this.faults.get(componentId)?.type;
    if (ft === 'stuck') return true;
    const b = this.bindings.get(componentId);
    if (!b || b.kind !== 'hc_sr04') return false;
    b.distanceCm = ft === 'open' || ft === 'short_gnd' ? 0 : cm;
    return true;
  }

  readSerial(): string {
    return this.serialBuffer;
  }

  clearSerial(): void {
    this.serialBuffer = '';
  }

  // ── State inspection ──────────────────────────────────────────────────────

  /**
   * Hardware PWM duty read directly from the ATmega328P timer registers.
   * avr8js port listeners do not observe timer-driven OCxx pin toggles (e.g.
   * Timer1 OC1A on D9), so `analogWrite` on those pins would otherwise look
   * like 0% duty.  Returns null when the pin is not currently driven by a
   * hardware PWM channel (normal GPIO / timer in CTC mode / servo bit-banging).
   */
  private hardwarePwmDuty(pinId: string): number | null {
    const d = this.cpu.data;
    const u8 = (a: number) => d[a] & 0xff;
    const u16 = (a: number) => (d[a] & 0xff) | ((d[a + 1] & 0xff) << 8);
    const dutyFor = (ocr: number, top: number, com: number): number | null => {
      if (com !== 2 && com !== 3) return null;
      if (top <= 0) return null;
      const duty = Math.max(0, Math.min(1, ocr / top));
      return com === 3 ? 1 - duty : duty;
    };
    switch (pinId) {
      case 'D6':
      case 'D5': {
        const a = u8(0x44);
        const b = u8(0x45);
        const wgm = (a & 0x03) | ((b & 0x08) >> 1);
        if (![1, 3, 5, 7].includes(wgm)) return null;
        const top = wgm === 5 || wgm === 7 ? u8(0x47) : 0xff;
        return pinId === 'D6' ? dutyFor(u8(0x47), top, (a >> 6) & 3) : dutyFor(u8(0x48), top, (a >> 4) & 3);
      }
      case 'D9':
      case 'D10': {
        const a = u8(0x80);
        const b = u8(0x81);
        const wgm = (a & 0x03) | ((b & 0x18) >> 1);
        if (![1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 14, 15].includes(wgm)) return null;
        let top: number;
        if (wgm === 1 || wgm === 5) top = 0xff;
        else if (wgm === 2 || wgm === 6) top = 0x1ff;
        else if (wgm === 3 || wgm === 7) top = 0x3ff;
        else if (wgm === 8 || wgm === 10 || wgm === 14) top = u16(0x86);
        else top = u16(0x88); // 9, 11, 15: TOP = OCR1A
        if (pinId === 'D9') {
          if (wgm === 9 || wgm === 11 || wgm === 15) return null; // OC1A cannot PWM when TOP = OCR1A
          return dutyFor(u16(0x88), top, (a >> 6) & 3);
        }
        return dutyFor(u16(0x8a), top, (a >> 4) & 3);
      }
      case 'D11':
      case 'D3': {
        const a = u8(0xb0);
        const b = u8(0xb1);
        const wgm = (a & 0x03) | ((b & 0x08) >> 1);
        if (![1, 3, 5, 7].includes(wgm)) return null;
        const top = wgm === 5 || wgm === 7 ? u8(0xb3) : 0xff;
        return pinId === 'D11' ? dutyFor(u8(0xb3), top, (a >> 6) & 3) : dutyFor(u8(0xb4), top, (a >> 4) & 3);
      }
      default:
        return null;
    }
  }

  private dutyOf(pinId: string | undefined): number {
    if (!pinId) return 0;
    const hw = this.hardwarePwmDuty(pinId);
    if (hw !== null) return hw;
    const now = this.cpu.cycles;
    const list = this.transitions.get(pinId);
    if (!list || list.length === 0) return 0;
    const start = Math.max(0, now - DUTY_WINDOW_CYCLES);
    const span = Math.max(1, now - start);
    let lastVal = 0;
    let lastT = start;
    let high = 0;
    for (const t of list) {
      if (t.cycle <= start) {
        lastVal = t.value;
        continue;
      }
      if (t.cycle > now) break;
      if (lastVal) high += t.cycle - lastT;
      lastT = t.cycle;
      lastVal = t.value;
    }
    if (lastVal) high += now - lastT;
    return Math.max(0, Math.min(1, high / span));
  }

  private pinValue(pinId: string | undefined): number {
    if (!pinId) return 0;
    return this.pinValues.get(pinId) ?? 0;
  }

  state(): SimState {
    const leds: Record<string, number> = {};
    const rgbLeds: Record<string, { r: number; g: number; b: number }> = this.getRgbLeds();
    const buzzers: Record<string, { on: boolean; freqHz: number }> = {};
    const servos: Record<string, number> = {};
    const motors: Record<string, { speed: number; duty: number; direction: number }> = {};
    const displays: SimState['displays'] = {};
    const relays: SimState['relays'] = {};
    const sensors: SimState['sensors'] = {};
    const activity: SimState['activity'] = {};

    for (const [componentId, b] of this.bindings) {
      const ft = this.faults.get(componentId)?.type;
      const disabled = ft === 'open' || ft === 'short_gnd';
      switch (b.kind) {
        case 'led': {
          leds[componentId] = disabled ? 0 : Math.round(this.dutyOf(b.boardPins.signal) * 1000) / 1000;
          break;
        }
        case 'buzzer': {
          const duty = disabled ? 0 : this.dutyOf(b.boardPins.signal);
          const on = duty > 0.05;
          const detected = b.boardPins.signal ? this.toneFreqHz.get(b.boardPins.signal) : undefined;
          const freqHz = !on ? 0 : duty < 0.95 && detected ? detected : Number(b.params.freqHz ?? 2400);
          buzzers[componentId] = { on, freqHz };
          break;
        }
        case 'servo': {
          const pulse = disabled ? undefined : this.servoPulseUs.get(b.boardPins.signal ?? '');
          if (pulse !== undefined) {
            const min = Number(b.params.minPulseUs ?? 500);
            const max = Number(b.params.maxPulseUs ?? 2400);
            const frac = Math.max(0, Math.min(1, (pulse - min) / (max - min)));
            const range = Number(b.params.angleRangeDeg ?? 180);
            servos[componentId] = Math.round(frac * range * 10) / 10;
          } else {
            servos[componentId] = 0;
          }
          break;
        }
        case 'dc_motor': {
          if (b.motor) {
            if (disabled || ft === 'stall') {
              motors[componentId] = { speed: 0, duty: 0, direction: 0 };
            } else if (b.motor.en) {
              const in1 = this.pinValue(b.motor.in1);
              const in2 = this.pinValue(b.motor.in2);
              const duty = this.dutyOf(b.motor.en);
              const direction = (in1 ? 1 : 0) - (in2 ? 1 : 0);
              const speed = direction === 0 ? 0 : Math.sign(direction) * duty;
              motors[componentId] = {
                speed: Math.round(speed * 1000) / 1000,
                duty: Math.round(duty * 1000) / 1000,
                direction,
              };
            } else {
              // DRV8833 / L9110S: speed via PWM directly on IN1/IN2
              const d1 = this.dutyOf(b.motor.in1);
              const d2 = this.dutyOf(b.motor.in2);
              const duty = Math.abs(d1 - d2);
              const direction = d1 > d2 + 0.01 ? 1 : d2 > d1 + 0.01 ? -1 : 0;
              const speed = direction === 0 ? 0 : Math.sign(direction) * duty;
              motors[componentId] = {
                speed: Math.round(speed * 1000) / 1000,
                duty: Math.round(duty * 1000) / 1000,
                direction,
              };
            }
          }
          break;
        }
        case 'pump': {
          const on = !disabled && !!(b.relayIn ? this.pinValue(b.relayIn) : 0);
          motors[componentId] = { speed: on ? 1 : 0, duty: on ? 1 : 0, direction: on ? 1 : 0 };
          break;
        }
        case 'oled_ssd1306': {
          const s = b.oled!.summary();
          displays[componentId] = {
            kind: 'oled',
            width: s.width,
            height: s.height,
            litPixels: s.litPixels,
            displayOn: s.displayOn,
            framebufferBase64: s.framebufferBase64,
          };
          break;
        }
        case 'lcd_16x2_i2c': {
          displays[componentId] = {
            kind: 'lcd',
            width: b.lcd!.cols,
            height: b.lcd!.rows,
            text: b.lcd!.text(),
          };
          break;
        }
        case 'relay': {
          const high = this.pinValue(b.boardPins.signal) > 0.5;
          relays[componentId] = { on: disabled ? false : b.params.triggerActiveHigh === false ? !high : high };
          break;
        }
        case 'ws2812b': {
          leds[componentId] = disabled ? 0 : Math.round(Math.max(this.dutyOf(b.boardPins.signal), this.pinValue(b.boardPins.signal)) * 1000) / 1000;
          break;
        }
        case 'hc_sr04': {
          const cm = b.distanceCm ?? 0;
          sensors[componentId] = { value: cm, unit: 'cm', label: `${Math.round(cm)} cm` };
          break;
        }
        case 'analog_sensor': {
          if (b.bh1750) {
            const lux = b.bh1750.getLux();
            sensors[componentId] = { value: Math.round(lux * 10) / 10, unit: 'lux', label: `${Math.round(lux)} lx` };
          } else if (b.vl53l0x) {
            const mm = b.vl53l0x.getDistanceMm();
            sensors[componentId] = { value: mm, unit: 'mm', label: `${mm} mm` };
          } else if (b.bmp280) {
            const s = b.bmp280.getSample();
            sensors[componentId] = {
              value: Math.round(s.tempC * 10) / 10,
              unit: '°C',
              label: `${s.tempC.toFixed(1)} °C · ${s.pressureHpa.toFixed(0)} hPa${b.bmp280.variant === 'bme280' ? ` · ${s.humidityPct.toFixed(0)}%` : ''}`,
            };
          } else if (b.mpu6050) {
            const s = b.mpu6050.getSample();
            sensors[componentId] = { value: Math.round(s.az * 100) / 100, unit: 'm/s²', label: `az ${s.az.toFixed(2)} m/s²` };
          } else {
            const volts = b.analogVolts ?? (b.digitalValue !== undefined ? b.digitalValue * 5 : 0);
            sensors[componentId] = { value: Math.round(volts * 100) / 100, unit: 'V', label: `${volts.toFixed(2)} V` };
          }
          break;
        }
        case 'dht11':
        case 'dht22': {
          if (b.dht) {
            const s = b.dht.getSample();
            sensors[componentId] = {
              value: Math.round(s.tempC * 10) / 10,
              unit: '°C',
              label: `${s.tempC.toFixed(1)} °C · ${s.humidityPct.toFixed(0)}%`,
            };
          }
          break;
        }
        case 'button': {
          const pressed = b.digitalValue === 0;
          sensors[componentId] = { value: pressed ? 0 : 1, unit: '', label: pressed ? 'Pressed' : 'Released' };
          break;
        }
        default:
          break;
      }
    }

    // Generic activity map: does any board pin connected to this component sit HIGH / PWM?
    for (const componentId of Object.keys(this.netlist.doc.components)) {
      const ft = this.faults.get(componentId)?.type;
      if (ft === 'open' || ft === 'short_gnd') {
        activity[componentId] = { signal: 0, powered: false };
        continue;
      }
      let signal = 0;
      for (const rp of this.netlist.pins.values()) {
        if (rp.componentId !== componentId || !rp.netId) continue;
        const net = this.netlist.nets.find((n) => n.id === rp.netId);
        if (!net) continue;
        for (const p of net.pins) {
          if (!p.boardRules) continue;
          const v = this.pinValues.get(p.pin.id) ?? 0;
          if (v > signal) signal = v;
        }
      }
      activity[componentId] = { signal: Math.round(signal * 1000) / 1000, powered: signal > 0.05 };
    }

    const pm = this.powerModel;
    const activeFaults = this.getFaults();
    return {
      timeMs: Math.round((this.cpu.cycles / F_CPU) * 1000 * 1000) / 1000,
      pins: Object.fromEntries(this.pinValues),
      leds,
      rgbLeds,
      buzzers,
      servos,
      motors,
      displays,
      relays,
      sensors,
      activity,
      ...(Object.keys(activeFaults).length > 0 ? { faults: activeFaults } : {}),
      serial: this.serialBuffer,
      ...(pm
        ? {
            power: {
              railV: Math.round(pm.railV * 1000) / 1000,
              batteryV: Math.round(pm.batteryV * 1000) / 1000,
              currentA: Math.round(pm.currentA * 1000) / 1000,
              capV: Math.round(pm.capV * 1000) / 1000,
              brownoutCount: pm.brownoutCount,
              events: [...pm.events],
              source: pm.sourceId,
              stalled: pm.motors.filter((m) => m.stalled).map((m) => m.componentId),
            },
          }
        : {}),
    };
  }
}
