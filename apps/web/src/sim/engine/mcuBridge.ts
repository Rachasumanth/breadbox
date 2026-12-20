import { AvrSimulator } from '@breadbox/sim/runtime';
import type { PartLookup, ProjectDoc } from '@breadbox/schema';
import { MAX_PIN_EDGES_PER_FRAME, type PinEdge } from '../protocol';

export const SUPPORTED_AVR_BOARDS = ['arduino-uno-r3', 'arduino-nano-v3'] as const;

/** ATmega328P MCU clock frequency used to convert AVR cycles to seconds. */
const AVR_CPU_HZ = 16_000_000;

/** ATmega328P PORT register addresses used by avr8js `cpu.gpioByPort`. */
const AVR_PORT_MAP: ReadonlyArray<{ addr: number; prefix: 'D' | 'B' | 'C'; maxBit: number; base: number; label: 'D' | 'A' }> = [
  { addr: 0x2b, prefix: 'D', maxBit: 7, base: 0, label: 'D' }, // PORTD: D0..D7
  { addr: 0x25, prefix: 'B', maxBit: 5, base: 8, label: 'D' }, // PORTB: D8..D13
  { addr: 0x28, prefix: 'C', maxBit: 5, base: 0, label: 'A' }, // PORTC: A0..A5
];

/** Default UART, I2C, SPI, and PWM pins captured for the logic analyzer. */
export const DEFAULT_CAPTURED_PINS = [
  'D0', 'D1', // UART RX/TX
  'A4', 'A5', // I2C SDA/SCL
  'D10', 'D11', 'D12', 'D13', // SPI CS/MOSI/MISO/SCK
  'D3', 'D5', 'D6', 'D9', // Hardware PWM pins
] as const;

interface PinRingBuffer {
  items: PinEdge[];
  head: number;
  count: number;
  lastLevel: 0 | 1 | -1;
}

export function isSupportedAvrBoard(board: string | undefined): boolean {
  return !!board && (SUPPORTED_AVR_BOARDS as readonly string[]).includes(board);
}

export function unsupportedBoardMessage(board: string | undefined): string {
  return `${board || 'This board'} has no in-browser firmware loop yet — load an RL policy or use an Arduino Uno/Nano.`;
}

/**
 * Closed-loop bridge for AVR firmware (Arduino Uno / Nano) inside the physics
 * worker.  The internal T3 power model of AvrSimulator is disabled: the
 * electromechanical solver owns rail voltage, brownout detection and MCU reset.
 */
export class AvrMcuBridge {
  readonly sim: AvrSimulator;
  readonly board: string;
  private readonly capturedPins = new Set<string>(DEFAULT_CAPTURED_PINS);
  private readonly edgeBuffers = new Map<string, PinRingBuffer>();

  constructor(doc: ProjectDoc, catalog: PartLookup, hex: string, board: string) {
    if (!isSupportedAvrBoard(board)) {
      throw new Error(unsupportedBoardMessage(board));
    }
    this.sim = new AvrSimulator(doc, catalog, hex, { enablePowerModel: false });
    this.board = board;
    this.attachPinEdgeListeners();
  }

  private attachPinEdgeListeners(): void {
    const cpu = this.sim.cpu as unknown as {
      cycles?: number;
      gpioByPort?: Record<number, { addListener?: (fn: (value: number, oldValue: number) => void) => void }>;
    };
    const byPort = cpu?.gpioByPort;
    if (!byPort) return;

    for (const cfg of AVR_PORT_MAP) {
      const port = byPort[cfg.addr];
      if (!port?.addListener) continue;
      port.addListener((value: number, oldValue: number) => {
        const changed = value ^ oldValue;
        if (changed === 0) return;
        const cycles = typeof cpu.cycles === 'number' ? cpu.cycles : 0;
        const t = cycles / AVR_CPU_HZ;
        for (let bit = 0; bit <= cfg.maxBit; bit++) {
          const mask = 1 << bit;
          if ((changed & mask) === 0) continue;
          const pinId = `${cfg.label}${cfg.base + bit}`;
          if (!this.capturedPins.has(pinId)) continue;
          const level: 0 | 1 = (value & mask) !== 0 ? 1 : 0;
          this.recordEdge(pinId, t, level);
        }
      });
    }
  }

  private recordEdge(pinId: string, t: number, level: 0 | 1): void {
    let buf = this.edgeBuffers.get(pinId);
    if (!buf) {
      buf = { items: new Array<PinEdge>(MAX_PIN_EDGES_PER_FRAME), head: 0, count: 0, lastLevel: -1 };
      this.edgeBuffers.set(pinId, buf);
    }
    if (buf.lastLevel === level) return;
    buf.lastLevel = level;
    buf.items[buf.head] = { t, level };
    buf.head = (buf.head + 1) % MAX_PIN_EDGES_PER_FRAME;
    if (buf.count < MAX_PIN_EDGES_PER_FRAME) buf.count++;
  }

  /** Configure which ATmega328P board pins should record real edge transitions. */
  setCapturedPins(pins: Iterable<string>): void {
    for (const p of pins) {
      if (p) this.capturedPins.add(p);
    }
  }

  /**
   * Drain bounded per-channel pin edge transitions recorded since the previous call.
   * Returns `undefined` when no transitions occurred (keeps idle frames lean).
   */
  drainPinEdges(): Record<string, PinEdge[]> | undefined {
    let out: Record<string, PinEdge[]> | undefined;
    for (const [pinId, buf] of this.edgeBuffers.entries()) {
      if (buf.count === 0) continue;
      if (!out) out = {};
      const list = new Array<PinEdge>(buf.count);
      const start = buf.count < MAX_PIN_EDGES_PER_FRAME ? 0 : buf.head;
      for (let i = 0; i < buf.count; i++) {
        list[i] = buf.items[(start + i) % MAX_PIN_EDGES_PER_FRAME];
      }
      out[pinId] = list;
      buf.head = 0;
      buf.count = 0;
    }
    return out;
  }

  step(dtS: number): void {
    this.sim.runMs(dtS * 1000);
  }

  reset(): void {
    this.sim.resetMcu();
    this.edgeBuffers.clear();
  }

  setDistanceCm(componentId: string, cm: number): boolean {
    return this.sim.setDistanceCm(componentId, cm);
  }

  setDigital(componentId: string, pinId: string, value: number): boolean {
    return this.sim.setDigitalInput(componentId, pinId, value);
  }

  setAnalog(componentId: string, pinId: string, volts: number): boolean {
    return this.sim.setAnalogInput(componentId, pinId, volts);
  }

  /** Drive a board pin directly (analog voltage for ADC pins, logic level for digital pins). */
  setBoardAnalog(boardPinId: string, volts: number): boolean {
    return this.sim.setBoardAnalog(boardPinId, volts);
  }

  pressButton(componentId: string, pressed: boolean): boolean {
    return this.sim.pressButton(componentId, pressed);
  }

  pin(pinId: string | null | undefined): number {
    if (!pinId) return 0;
    return this.sim.getPinValue(pinId);
  }

  duty(pinId: string | null | undefined): number {
    if (!pinId) return 0;
    return this.sim.getDuty(pinId);
  }

  servoPulseUs(pinId: string | null | undefined): number | undefined {
    if (!pinId) return undefined;
    return this.sim.getServoPulseUs(pinId);
  }

  drainSerial(): string {
    return this.sim.drainSerial();
  }

  snapshot() {
    return this.sim.state();
  }
}
