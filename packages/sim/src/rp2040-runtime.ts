/**
 * In-browser RP2040 emulation runtime (rp2040js + vendored open-source bootrom).
 * Mirrors the AvrSimulator control surface closely enough for the tool registry and tests:
 * compile with arduino-pico → .bin → load into flash → step → inspect serial/GPIO devices.
 */
import { Simulator, USBCDC, ConsoleLogger, LogLevel, GPIOPinState } from 'rp2040js';
import { buildNetlist, pinKey, type Netlist, type ResolvedNet } from '@breadbox/verifiers';
import type { ProjectDoc, PartLookup } from '@breadbox/schema';
import { bootromB1 } from './rp2040-bootrom.js';

const NANOS_PER_MS = 1_000_000;
const DUTY_WINDOW_NS = 20 * NANOS_PER_MS; // 20 ms

const PIN_TO_GPIO: Record<string, number> = {};
for (let i = 0; i <= 22; i++) PIN_TO_GPIO[`GP${i}`] = i;
for (let i = 26; i <= 28; i++) PIN_TO_GPIO[`GP${i}`] = i;

interface RpBinding {
  componentId: string;
  kind: string;
  params: Record<string, unknown>;
  signalPin?: number; // GPIO index
  motor?: { in1?: number; in2?: number; en?: number };
  relayIn?: number;
}

export interface Rp2040SimState {
  timeMs: number;
  pins: Record<string, number>;
  leds: Record<string, number>;
  buzzers: Record<string, { on: boolean; freqHz: number }>;
  motors: Record<string, { speed: number; duty: number; direction: number }>;
  serial: string;
}

export class Rp2040Simulator {
  readonly netlist: Netlist;
  private readonly sim: Simulator;
  private readonly mcu;
  private readonly bindings = new Map<string, RpBinding>();
  private readonly transitions = new Map<number, Array<{ ns: number; state: number }>>();
  private readonly pinState = new Map<number, number>();
  private readonly injected = new Map<number, number>();
  private readonly riseNs = new Map<number, number>();
  private readonly pulseNs = new Map<number, number>();
  private usbOut = '';
  private uartOut = '';
  private totalInstructions = 0;

  constructor(doc: ProjectDoc, catalog: PartLookup, firmwareBin: Uint8Array) {
    this.netlist = buildNetlist(doc, catalog);
    this.sim = new Simulator();
    this.mcu = this.sim.rp2040;
    try {
      this.mcu.logger = new ConsoleLogger(LogLevel.Error);
    } catch {
      /* older rp2040js builds may not expose the logger constructor the same way */
    }
    this.mcu.loadBootrom(bootromB1);
    const len = Math.min(firmwareBin.length, this.mcu.flash.length);
    this.mcu.flash.set(firmwareBin.subarray(0, len), 0);

    // USB CDC serial (arduino-pico `Serial`) + UART0 (Serial1)
    const cdc = new USBCDC(this.mcu.usbCtrl);
    const decoder = new TextDecoder();
    cdc.onSerialData = (buf: Uint8Array) => {
      this.usbOut += decoder.decode(buf);
      if (this.usbOut.length > 20000) this.usbOut = this.usbOut.slice(-10000);
    };
    this.mcu.uart[0].onByte = (v: number) => {
      this.uartOut += String.fromCharCode(v);
      if (this.uartOut.length > 20000) this.uartOut = this.uartOut.slice(-10000);
    };

    // Track all GPIO output transitions
    for (let i = 0; i <= 28; i++) {
      const pin = this.mcu.gpio[i];
      if (!pin) continue;
      this.pinState.set(i, GPIOPinState.Input);
      pin.addListener((state: number) => {
        this.onGpioChange(i, state);
      });
    }

    this.setupBindings(doc, catalog);
    this.mcu.core.PC = 0x10000000; // boot2 → application entry
  }

  // ── Wiring helpers ────────────────────────────────────────────────────────

  private netOf(componentId: string, pinId: string): ResolvedNet | undefined {
    const rp = this.netlist.pins.get(pinKey({ componentId, pinId }));
    if (!rp?.netId) return undefined;
    return this.netlist.nets.find((n) => n.id === rp.netId);
  }

  private boardGpioForNet(netId: string, visited = new Set<string>()): number | undefined {
    if (visited.has(netId)) return undefined;
    visited.add(netId);
    const net = this.netlist.nets.find((n) => n.id === netId);
    if (!net) return undefined;
    for (const p of net.pins) {
      if (p.boardRules && PIN_TO_GPIO[p.pin.id] !== undefined) return PIN_TO_GPIO[p.pin.id];
    }
    for (const p of net.pins) {
      if (p.part.behavioral?.kind === 'resistor') {
        const other = p.part.electrical.pins.find((pp) => pp.id !== p.pin.id);
        if (other) {
          const otherRp = this.netlist.pins.get(pinKey({ componentId: p.componentId, pinId: other.id }));
          if (otherRp?.netId) {
            const found = this.boardGpioForNet(otherRp.netId, visited);
            if (found !== undefined) return found;
          }
        }
      }
    }
    return undefined;
  }

  private boardGpioForComponentPin(componentId: string, pinId: string): number | undefined {
    const rp = this.netlist.pins.get(pinKey({ componentId, pinId }));
    if (!rp?.netId) return undefined;
    return this.boardGpioForNet(rp.netId);
  }

  private setupBindings(doc: ProjectDoc, catalog: PartLookup): void {
    const driverChannels: Record<string, Record<'A' | 'B', { in1: string; in2: string; en: string; outs: string[] }>> = {
      l298n: {
        A: { in1: 'IN1', in2: 'IN2', en: 'ENA', outs: ['OUT1', 'OUT2'] },
        B: { in1: 'IN3', in2: 'IN4', en: 'ENB', outs: ['OUT3', 'OUT4'] },
      },
      tb6612: {
        A: { in1: 'AIN1', in2: 'AIN2', en: 'PWMA', outs: ['AO1', 'AO2'] },
        B: { in1: 'BIN1', in2: 'BIN2', en: 'PWMB', outs: ['BO1', 'BO2'] },
      },
    };
    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      const behavioral = part?.behavioral;
      if (!behavioral) continue;
      const kind = behavioral.kind;
      const params = (behavioral.params ?? {}) as Record<string, unknown>;
      const b: RpBinding = { componentId, kind, params };
      switch (kind) {
        case 'led':
          b.signalPin = this.boardGpioForComponentPin(componentId, 'A');
          break;
        case 'buzzer':
          b.signalPin = this.boardGpioForComponentPin(componentId, 'PLUS');
          break;
        case 'button':
          b.signalPin = this.boardGpioForComponentPin(componentId, 'A');
          if (b.signalPin !== undefined) {
            this.mcu.gpio[b.signalPin].setInputValue(true); // active-low with pull-up
            this.injected.set(b.signalPin, 1);
          }
          break;
        case 'analog_sensor':
          b.signalPin = this.boardGpioForComponentPin(componentId, 'OUT') ?? this.boardGpioForComponentPin(componentId, 'AO');
          break;
        case 'dc_motor': {
          const plusNet = this.netOf(componentId, 'M+');
          const driverPin = plusNet?.pins.find((p) => p.pin.role === 'motor_out');
          if (driverPin) {
            const driverComp = doc.components[driverPin.componentId];
            const driverPart = driverComp ? catalog.get(driverComp.partId) : undefined;
            const type = driverPart?.behavioral?.kind === 'motor_driver' ? String(driverPart.behavioral.params.type ?? '') : '';
            const channels = driverChannels[type];
            if (channels) {
              const channel = channels.A.outs.includes(driverPin.pin.id) ? 'A' : channels.B.outs.includes(driverPin.pin.id) ? 'B' : undefined;
              if (channel) {
                const ch = channels[channel];
                b.motor = {
                  in1: this.boardGpioForComponentPin(driverPin.componentId, ch.in1),
                  in2: this.boardGpioForComponentPin(driverPin.componentId, ch.in2),
                  en: this.boardGpioForComponentPin(driverPin.componentId, ch.en),
                };
              }
            }
          }
          break;
        }
        case 'pump': {
          const plusNet = this.netOf(componentId, 'PLUS');
          const relayPin = plusNet?.pins.find((p) => p.part.behavioral?.kind === 'relay' && (p.pin.id === 'NO' || p.pin.id === 'NC'));
          if (relayPin) b.relayIn = this.boardGpioForComponentPin(relayPin.componentId, 'IN');
          break;
        }
        default:
          break;
      }
      this.bindings.set(componentId, b);
    }
  }

  // ── GPIO tracking ─────────────────────────────────────────────────────────

  private onGpioChange(gpio: number, state: number): void {
    const ns = this.sim.clock.nanos;
    let list = this.transitions.get(gpio);
    if (!list) {
      list = [];
      this.transitions.set(gpio, list);
    }
    list.push({ ns, state });
    const cutoff = ns - DUTY_WINDOW_NS * 3;
    while (list.length > 2 && list[0].ns < cutoff) list.shift();
    const prev = this.pinState.get(gpio) ?? GPIOPinState.Input;
    this.pinState.set(gpio, state);

    // Servo-style pulse measurement (High → Low edge)
    const isHigh = state === GPIOPinState.High;
    const wasHigh = prev === GPIOPinState.High;
    if (isHigh && !wasHigh) {
      this.riseNs.set(gpio, ns);
    } else if (!isHigh && wasHigh) {
      const rise = this.riseNs.get(gpio);
      if (rise !== undefined) this.pulseNs.set(gpio, ns - rise);
    }
  }

  private dutyOf(gpio: number | undefined): number {
    if (gpio === undefined) return 0;
    const now = this.sim.clock.nanos;
    const list = this.transitions.get(gpio);
    if (!list || list.length === 0) return 0;
    const start = Math.max(0, now - DUTY_WINDOW_NS);
    const span = Math.max(1, now - start);
    let lastHigh = false;
    let lastT = start;
    let high = 0;
    for (const t of list) {
      if (t.ns <= start) {
        lastHigh = t.state === GPIOPinState.High;
        continue;
      }
      if (t.ns > now) break;
      if (lastHigh) high += t.ns - lastT;
      lastT = t.ns;
      lastHigh = t.state === GPIOPinState.High;
    }
    if (lastHigh) high += now - lastT;
    return Math.max(0, Math.min(1, high / span));
  }

  private levelOf(gpio: number | undefined): number {
    if (gpio === undefined) return 0;
    return this.pinState.get(gpio) === GPIOPinState.High ? 1 : 0;
  }

  // ── Public control API ────────────────────────────────────────────────────

  runMs(ms: number): void {
    const targetNs = this.sim.clock.nanos + Math.max(0, ms) * NANOS_PER_MS;
    const maxSteps = 120_000_000;
    let steps = 0;
    while (this.sim.clock.nanos < targetNs && steps < maxSteps) {
      if ((this.mcu.core as any).waiting) {
        const next = this.sim.clock.nanosToNextAlarm;
        this.sim.clock.tick(next > 0 ? next : 1000);
      } else {
        const cycles = this.mcu.core.executeInstruction();
        this.sim.clock.tick(cycles * 8); // 125 MHz → 8 ns per cycle
        steps++;
        this.totalInstructions++;
      }
    }
  }

  private boardGpioForComponent(componentId: string, pinId?: string): number | undefined {
    const b = this.bindings.get(componentId);
    if (pinId) {
      const found = this.boardGpioForComponentPin(componentId, pinId);
      if (found !== undefined) return found;
    }
    return b?.signalPin;
  }

  setDigitalInput(componentId: string, pinId: string, value: number | boolean): boolean {
    const gpio = this.boardGpioForComponent(componentId, pinId);
    if (gpio === undefined) return false;
    const v = value ? 1 : 0;
    this.injected.set(gpio, v);
    this.mcu.gpio[gpio].setInputValue(!!v);
    return true;
  }

  pressButton(componentId: string, pressed: boolean): boolean {
    const b = this.bindings.get(componentId);
    if (!b || b.kind !== 'button' || b.signalPin === undefined) return false;
    const level = pressed ? 0 : 1;
    this.injected.set(b.signalPin, level);
    this.mcu.gpio[b.signalPin].setInputValue(!!level);
    return true;
  }

  readSerial(): string {
    return this.usbOut + this.uartOut;
  }

  clearSerial(): void {
    this.usbOut = '';
    this.uartOut = '';
  }

  state(): Rp2040SimState {
    const leds: Record<string, number> = {};
    const buzzers: Record<string, { on: boolean; freqHz: number }> = {};
    const motors: Record<string, { speed: number; duty: number; direction: number }> = {};
    const pins: Record<string, number> = {};
    for (const [gpio, v] of this.injected) pins[`GP${gpio}`] = v;
    for (const [gpio, st] of this.pinState) {
      if (st === GPIOPinState.High) pins[`GP${gpio}`] = 1;
      else if (st === GPIOPinState.Low) pins[`GP${gpio}`] = 0;
    }
    for (const [componentId, b] of this.bindings) {
      if (b.kind === 'led') {
        leds[componentId] = Math.round(this.dutyOf(b.signalPin) * 1000) / 1000;
      } else if (b.kind === 'buzzer') {
        const on = this.dutyOf(b.signalPin) > 0.05;
        buzzers[componentId] = { on, freqHz: on ? Number(b.params.freqHz ?? 2400) : 0 };
      } else if (b.kind === 'dc_motor' && b.motor) {
        const in1 = this.levelOf(b.motor.in1);
        const in2 = this.levelOf(b.motor.in2);
        const duty = b.motor.en !== undefined ? this.dutyOf(b.motor.en) : 1;
        const direction = in1 - in2;
        motors[componentId] = {
          speed: Math.round((direction === 0 ? 0 : Math.sign(direction) * duty) * 1000) / 1000,
          duty: Math.round(duty * 1000) / 1000,
          direction,
        };
      } else if (b.kind === 'pump') {
        const on = this.levelOf(b.relayIn);
        motors[componentId] = { speed: on, duty: on, direction: on };
      }
    }
    return {
      timeMs: Math.round((this.sim.clock.nanos / NANOS_PER_MS) * 1000) / 1000,
      pins,
      leds,
      buzzers,
      motors,
      serial: this.readSerial(),
    };
  }
}
