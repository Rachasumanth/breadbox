import { AvrSimulator } from '@breadbox/sim/runtime';
import type { PartLookup, ProjectDoc } from '@breadbox/schema';

/**
 * Closed-loop bridge for AVR firmware (Arduino Uno / Nano) inside the physics
 * worker.  The internal T3 power model of AvrSimulator is disabled: the
 * electromechanical solver owns rail voltage, brownout detection and MCU reset.
 */
export class AvrMcuBridge {
  readonly sim: AvrSimulator;
  readonly board: string;

  constructor(doc: ProjectDoc, catalog: PartLookup, hex: string, board: string) {
    this.sim = new AvrSimulator(doc, catalog, hex, { enablePowerModel: false });
    this.board = board;
  }

  step(dtS: number): void {
    this.sim.runMs(dtS * 1000);
  }

  reset(): void {
    this.sim.resetMcu();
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
