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
  motor?: { driverId: string; in1?: string; in2?: string; en?: string };
  relayIn?: string;
}

export interface SimState {
  timeMs: number;
  pins: Record<string, number>;
  leds: Record<string, number>;
  buzzers: Record<string, { on: boolean; freqHz: number }>;
  servos: Record<string, number>;
  motors: Record<string, { speed: number; duty: number; direction: number }>;
  displays: Record<
    string,
    | { kind: 'oled'; width: number; height: number; litPixels: number; displayOn: boolean; framebufferBase64: string }
    | { kind: 'lcd'; width: number; height: number; text: string[] }
  >;
  serial: string;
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
  Record<'A' | 'B', { in1: string; in2: string; en: string; outs: string[] }>
> = {
  l298n: {
    A: { in1: 'IN1', in2: 'IN2', en: 'ENA', outs: ['OUT1', 'OUT2'] },
    B: { in1: 'IN3', in2: 'IN4', en: 'ENB', outs: ['OUT3', 'OUT4'] },
  },
  tb6612: {
    A: { in1: 'AIN1', in2: 'AIN2', en: 'PWMA', outs: ['AO1', 'AO2'] },
    B: { in1: 'BIN1', in2: 'BIN2', en: 'PWMB', outs: ['BO1', 'BO2'] },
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
  private readonly servoPulseUs = new Map<string, number>();
  private readonly pending: Array<{ atCycle: number; fn: () => void }> = [];
  private serialBuffer = '';

  constructor(doc: ProjectDoc, catalog: PartLookup, firmwareHex: string) {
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
        case 'analog_sensor':
          binding.boardPins.signal = this.boardPinForComponentPin(componentId, 'OUT') ?? this.boardPinForComponentPin(componentId, 'AO');
          break;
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
              const channel = channels.A.outs.includes(driverPin.pin.id) ? 'A' : channels.B.outs.includes(driverPin.pin.id) ? 'B' : undefined;
              if (channel) {
                const ch = channels[channel];
                binding.motor = {
                  driverId: driverPin.componentId,
                  in1: this.boardPinForComponentPin(driverPin.componentId, ch.in1),
                  in2: this.boardPinForComponentPin(driverPin.componentId, ch.in2),
                  en: this.boardPinForComponentPin(driverPin.componentId, ch.en),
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

    // Servo pulse measurement
    if (value === 1) {
      this.riseCycle.set(pinId, cycle);
    } else if (prev === 1) {
      const rise = this.riseCycle.get(pinId);
      if (rise !== undefined) {
        const pulseUs = (cycle - rise) / (F_CPU / 1_000_000);
        this.servoPulseUs.set(pinId, pulseUs);
      }
    }

    // HC-SR04 trigger → schedule echo pulse
    if (value === 1 && prev === 0) {
      for (const b of this.bindings.values()) {
        if (b.kind !== 'hc_sr04' || b.boardPins.trig !== pinId) continue;
        const echoPin = b.boardPins.echo;
        if (!echoPin) continue;
        const dist = Math.max(2, Math.min(400, b.distanceCm ?? 100));
        const startDelay = Math.round(10 * (F_CPU / 1_000_000));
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
      this.processPending();
    }
  }

  /**
   * Set the logic level driven onto a component pin (e.g., IR sensor OUT, button A).
   * The connected board input pin is updated through the project's netlist.
   */
  setDigitalInput(componentId: string, pinId: string, value: number | boolean): boolean {
    const boardPin = this.boardPinForComponentPin(componentId, pinId) ?? this.bindings.get(componentId)?.boardPins.signal;
    if (!boardPin) return false;
    this.driveBoardInput(boardPin, value ? 1 : 0);
    this.pinValues.set(boardPin, value ? 1 : 0);
    return true;
  }

  /** Simulate a button press (active-low with pull-up). */
  pressButton(componentId: string, pressed: boolean): boolean {
    const b = this.bindings.get(componentId);
    if (!b || b.kind !== 'button') return false;
    const pin = b.boardPins.signal;
    if (!pin) return false;
    this.driveBoardInput(pin, pressed ? 0 : 1);
    this.pinValues.set(pin, pressed ? 0 : 1);
    return true;
  }

  /** Drive an analog voltage (0..5 V) onto a component pin connected to an ADC channel. */
  setAnalogInput(componentId: string, pinId: string, volts: number): boolean {
    const boardPin = this.boardPinForComponentPin(componentId, pinId) ?? this.bindings.get(componentId)?.boardPins.signal;
    if (!boardPin) return false;
    return this.setBoardAnalog(boardPin, volts);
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

  /** Set the distance reported by an HC-SR04 (cm). */
  setDistanceCm(componentId: string, cm: number): boolean {
    const b = this.bindings.get(componentId);
    if (!b || b.kind !== 'hc_sr04') return false;
    b.distanceCm = cm;
    return true;
  }

  readSerial(): string {
    return this.serialBuffer;
  }

  clearSerial(): void {
    this.serialBuffer = '';
  }

  // ── State inspection ──────────────────────────────────────────────────────

  private dutyOf(pinId: string | undefined): number {
    if (!pinId) return 0;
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
    const buzzers: Record<string, { on: boolean; freqHz: number }> = {};
    const servos: Record<string, number> = {};
    const motors: Record<string, { speed: number; duty: number; direction: number }> = {};
    const displays: SimState['displays'] = {};

    for (const [componentId, b] of this.bindings) {
      switch (b.kind) {
        case 'led': {
          leds[componentId] = Math.round(this.dutyOf(b.boardPins.signal) * 1000) / 1000;
          break;
        }
        case 'buzzer': {
          const on = this.dutyOf(b.boardPins.signal) > 0.05;
          buzzers[componentId] = { on, freqHz: on ? Number(b.params.freqHz ?? 2400) : 0 };
          break;
        }
        case 'servo': {
          const pulse = this.servoPulseUs.get(b.boardPins.signal ?? '');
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
            const in1 = this.pinValue(b.motor.in1);
            const in2 = this.pinValue(b.motor.in2);
            const duty = b.motor.en ? this.dutyOf(b.motor.en) : 1;
            const direction = (in1 ? 1 : 0) - (in2 ? 1 : 0);
            const speed = direction === 0 ? 0 : Math.sign(direction) * duty;
            motors[componentId] = {
              speed: Math.round(speed * 1000) / 1000,
              duty: Math.round(duty * 1000) / 1000,
              direction,
            };
          }
          break;
        }
        case 'pump': {
          const on = b.relayIn ? this.pinValue(b.relayIn) : 0;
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
        default:
          break;
      }
    }

    return {
      timeMs: Math.round((this.cpu.cycles / F_CPU) * 1000 * 1000) / 1000,
      pins: Object.fromEntries(this.pinValues),
      leds,
      buzzers,
      servos,
      motors,
      displays,
      serial: this.serialBuffer,
    };
  }
}
