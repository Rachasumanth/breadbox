import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { compileDigitalTwin } from '@breadbox/digital-twin';
import { getTemplate } from '@breadbox/projects';
import { detectControllableDevices } from './ControllerPanel';
import type { ProjectDoc } from '../../types';

function compile(templateId: string) {
  const doc = getTemplate(templateId);
  if (!doc) throw new Error(`Missing template ${templateId}`);
  const manifest = compileDigitalTwin(doc, catalog, { generatedAt: '2026-01-01T00:00:00.000Z' });
  return { doc, manifest };
}

describe('detectControllableDevices', () => {
  it('detects drive pad, motors, servo, and ultrasonic sensor on obstacle-rover', () => {
    const { doc, manifest } = compile('obstacle-rover');
    const dev = detectControllableDevices(manifest, doc, catalog.all());

    expect(dev.hasAny).toBe(true);
    expect(dev.hasDrivePad).toBe(true);
    expect(dev.motors.length).toBe(2);
    expect(dev.motors.map((m) => m.side).sort()).toEqual(['left', 'right']);
    expect(dev.servos.length).toBe(1);
    expect(dev.servos[0].maxDeg).toBe(180);
    expect(dev.pumps.length).toBe(0);
    expect(dev.relays.length).toBe(0);
    expect(dev.inputs.some((i) => i.kind === 'slider' && i.unit === 'm')).toBe(true);
  });

  it('detects servo and ultrasonic sensor without drive pad on smart-dustbin', () => {
    const { doc, manifest } = compile('smart-dustbin');
    const dev = detectControllableDevices(manifest, doc, catalog.all());

    expect(dev.hasAny).toBe(true);
    expect(dev.hasDrivePad).toBe(false);
    expect(dev.motors.length).toBe(0);
    expect(dev.servos.length).toBe(1);
    expect(dev.inputs.some((i) => i.kind === 'slider' && i.unit === 'm')).toBe(true);
  });

  it('detects sensors only (no drive pad, motors, or servos) on weather-station', () => {
    const { doc, manifest } = compile('weather-station');
    const dev = detectControllableDevices(manifest, doc, catalog.all());

    expect(dev.hasAny).toBe(true);
    expect(dev.hasDrivePad).toBe(false);
    expect(dev.motors.length).toBe(0);
    expect(dev.servos.length).toBe(0);
    expect(dev.pumps.length).toBe(0);
    expect(dev.relays.length).toBe(0);
    expect(dev.inputs.length).toBeGreaterThan(0);
    expect(dev.inputs.every((i) => i.kind === 'slider')).toBe(true);
  });

  it('detects pump, relay, soil sensor, and push button on plant-waterer', () => {
    const { doc, manifest } = compile('plant-waterer');
    const dev = detectControllableDevices(manifest, doc, catalog.all());

    expect(dev.hasAny).toBe(true);
    expect(dev.hasDrivePad).toBe(false);
    expect(dev.pumps.length).toBe(1);
    expect(dev.relays.length).toBe(1);
    expect(dev.inputs.some((i) => i.kind === 'button' && i.isDigitalButton)).toBe(true);
    expect(dev.inputs.some((i) => i.kind === 'slider' && i.unit === '%')).toBe(true);
  });

  it('returns hasAny=false for an empty or passive-only project', () => {
    const emptyDoc: ProjectDoc = {
      id: 'empty-passive',
      schemaVersion: '0.1',
      catalogVersion: catalog.version,
      meta: { name: 'Passive Only', createdAt: '2026-01-01', updatedAt: '2026-01-01', rev: 1 },
      components: {
        r1: { id: 'r1', partId: 'resistor-220', label: 'R1', position: [0, 0, 0], rotation: [0, 0, 0] },
        c1: { id: 'c1', partId: 'capacitor-470uf', label: 'C1', position: [20, 0, 0], rotation: [0, 0, 0] },
      },
      nets: {},
      wires: {},
      firmware: { entry: 'main.ino', files: {}, libraries: [] },
      enclosure: { enabled: false },
    } as unknown as ProjectDoc;

    const dev = detectControllableDevices(null, emptyDoc, catalog.all());
    expect(dev.hasAny).toBe(false);
    expect(dev.hasDrivePad).toBe(false);
    expect(dev.motors).toEqual([]);
    expect(dev.servos).toEqual([]);
    expect(dev.pumps).toEqual([]);
    expect(dev.relays).toEqual([]);
    expect(dev.inputs).toEqual([]);
  });
});
