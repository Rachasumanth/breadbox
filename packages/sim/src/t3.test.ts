import { describe, expect, it } from 'vitest';
import { catalog, createCatalog, PARTS } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import type { ComponentPackage } from '@breadbox/schema';
import { compileFirmware } from './compile.js';
import { AvrSimulator } from './runtime.js';

async function bootWithCatalog(templateId: string, cat = catalog) {
  const doc = structuredClone(getTemplate(templateId)!);
  const compiled = await compileFirmware({ board: doc.firmware.board, files: doc.firmware.files, entry: doc.firmware.entry });
  expect(compiled.success).toBe(true);
  const hex = Buffer.from(compiled.hexBase64!, 'base64').toString('utf8');
  const sim = new AvrSimulator(doc, cat, hex);
  return { doc, sim };
}

describe('T3 coupled electromechanical model (back-EMF stall current → battery sag → brownout reset)', () => {
  it('2S 18650 pack handles a motor stall without sagging the logic rail', async () => {
    const { sim } = await bootWithCatalog('line-follower');
    sim.runMs(400);
    const idle = sim.state();
    expect(idle.power!.currentA).toBeLessThan(0.6); // stopped: MCU + IR sensors only
    expect(idle.power!.railV).toBeGreaterThan(4.9);
    sim.setDigitalInput('ir-left', 'OUT', 1);
    sim.setDigitalInput('ir-right', 'OUT', 1);
    sim.runMs(300);
    const driving = sim.state();
    expect(driving.power!.currentA).toBeGreaterThan(0.8); // motors running at ~70% duty
    expect(driving.power!.currentA).toBeLessThan(1.6);

    sim.setMotorStall('motor-left', true);
    sim.setMotorStall('motor-right', true);
    sim.runMs(400);
    const stalled = sim.state();
    expect(stalled.power!.currentA).toBeGreaterThan(1.5); // ~1.7 A stall current
    expect(stalled.power!.batteryV).toBeGreaterThan(7.5); // 8.4 V pack, 0.15 Ω internal resistance
    expect(stalled.power!.railV).toBeGreaterThan(4.9); // regulator still holds 5 V
    expect(stalled.power!.brownoutCount).toBe(0);
    expect(stalled.serial).toContain('FORWARD');

    const stalledA = stalled.power!.currentA;
    sim.setMotorStall('motor-left', false);
    sim.setMotorStall('motor-right', false);
    sim.runMs(200);
    const released = sim.state();
    expect(released.power!.currentA).toBeLessThan(stalledA - 0.2); // back to running current
    expect(released.power!.currentA).toBeGreaterThan(0.8);
  }, 30_000);

  it('9V PP3 sags under stall (current coupling) even though the regulator holds up', async () => {
    const { doc, sim } = await bootWithCatalog('line-follower');
    // Reboot with a 9V PP3 in place of the 2S pack
    const weak = structuredClone(doc);
    weak.components.battery.partId = 'battery-9v-pp3';
    const compiled = await compileFirmware({ board: weak.firmware.board, files: weak.firmware.files, entry: weak.firmware.entry });
    const hex = Buffer.from(compiled.hexBase64!, 'base64').toString('utf8');
    const sim2 = new AvrSimulator(weak, catalog, hex);
    sim2.runMs(400);
    sim2.setDigitalInput('ir-left', 'OUT', 1);
    sim2.setDigitalInput('ir-right', 'OUT', 1);
    sim2.runMs(300);
    sim2.setMotorStall('motor-left', true);
    sim2.setMotorStall('motor-right', true);
    sim2.runMs(300);
    const st = sim2.state();
    expect(st.power!.source).toBe('battery');
    expect(st.power!.currentA).toBeGreaterThan(1.5);
    expect(st.power!.batteryV).toBeLessThan(7); // 9 V − 1.7 A × 1.5 Ω ≈ 6.4 V
    expect(st.power!.batteryV).toBeGreaterThan(5.5);
    // drain the unused reference so the test intent is explicit
    expect(sim).toBeTruthy();
  }, 30_000);

  it('a weak supply causes a real brownout reset that restarts the firmware (banner prints twice)', async () => {
    const weakBattery: ComponentPackage = {
      schemaVersion: '0.1',
      id: 'test-weak-battery',
      name: 'Weak Test Battery',
      category: 'power',
      shape: { kind: 'box', size: [40, 25, 15], color: '#333333' },
      mechanical: { bbox: [40, 25, 15], frames: [] },
      electrical: {
        pins: [
          { id: 'PLUS', position: [-5, 10, 0], normal: [0, 0, 1], role: 'power', direction: 'power', voltageDomain: 5, rail: 'VIN' },
          { id: 'MINUS', position: [5, 10, 0], normal: [0, 0, 1], role: 'ground', direction: 'power', voltageDomain: 0 },
        ],
      },
      behavioral: { kind: 'power_source', params: { chemistry: 'weak', vocV: 5.0, rintOhm: 2.0, capacityMah: 100, maxDischargeA: 0.5, nominalV: 5 } },
      sourcing: { offers: [] },
    };
    const cat = createCatalog([...PARTS, weakBattery]);
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components.battery.partId = 'test-weak-battery';
    const compiled = await compileFirmware({ board: doc.firmware.board, files: doc.firmware.files, entry: doc.firmware.entry });
    const hex = Buffer.from(compiled.hexBase64!, 'base64').toString('utf8');
    const sim = new AvrSimulator(doc, cat, hex);
    sim.runMs(500);
    expect(sim.state().serial.match(/Line follower ready/g)?.length).toBe(1);
    expect(sim.state().power!.brownoutCount).toBe(0);

    sim.setDigitalInput('ir-left', 'OUT', 1);
    sim.setDigitalInput('ir-right', 'OUT', 1);
    sim.runMs(300);
    // Stall both motors: 1.6 A × 2 Ω = 3.2 V drop → 5 V rail collapses below 2.7 V
    sim.setMotorStall('motor-left', true);
    sim.setMotorStall('motor-right', true);
    sim.runMs(1200);
    const st = sim.state();
    expect(st.power!.brownoutCount).toBeGreaterThanOrEqual(1);
    expect(st.power!.events[0].kind).toBe('brownout_reset');
    expect(st.power!.events[0].railV).toBeLessThan(2.7);
    expect(st.serial.match(/Line follower ready/g)?.length).toBeGreaterThanOrEqual(2);
  }, 30_000);
});
