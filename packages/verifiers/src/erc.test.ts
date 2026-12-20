import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate, TEMPLATES } from '@breadbox/projects';
import { applyPatch, JsonPatchError, runErc, verifyProject } from './index.js';

describe('ERC rule accuracy and board honesty', () => {
  it('flags a board power rail shorted to ground', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    // Move uno.5V onto the existing gnd net (avoiding duplicate MULTI_NET_PIN validation error)
    doc.nets['rail-5v'].connections = doc.nets['rail-5v'].connections.filter(
      (c) => !(c.componentId === 'uno' && c.pinId === '5V'),
    );
    doc.nets['gnd'].connections.push({ componentId: 'uno', pinId: '5V' });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_POWER_GROUND_SHORT' && d.severity === 'error')).toBe(true);
  });

  it('flags two distinct board power rails shorted together', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    doc.nets['rail-5v'].connections.push({ componentId: 'uno', pinId: '3V3' });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_RAIL_SHORT' && d.severity === 'error')).toBe(true);
  });

  it('accepts an LED with its series resistor on the cathode side and still flags missing resistor', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    // Rewire: uno.D13 -> led.A, led.K -> resistor.1, resistor.2 -> gnd
    doc.nets['led-sig'].connections = [
      { componentId: 'uno', pinId: 'D13' },
      { componentId: 'led', pinId: 'A' },
    ];
    doc.nets['led-a'].connections = [
      { componentId: 'led', pinId: 'K' },
      { componentId: 'resistor', pinId: '1' },
    ];
    doc.nets['gnd'].connections = doc.nets['gnd'].connections.filter(
      (c) => !(c.componentId === 'led' && c.pinId === 'K'),
    );
    doc.nets['gnd'].connections.push({ componentId: 'resistor', pinId: '2' });
    doc.wires = {};

    const withCathodeRes = runErc(doc, catalog);
    expect(withCathodeRes.some((d) => d.code === 'ERC_LED_NO_RESISTOR')).toBe(false);

    // Removing the resistor entirely must still trigger ERC_LED_NO_RESISTOR
    delete doc.nets['led-a'];
    delete doc.components['resistor'];
    doc.nets['gnd'].connections = doc.nets['gnd'].connections.filter(
      (c) => !(c.componentId === 'resistor' && c.pinId === '2'),
    );
    doc.nets['gnd'].connections.push({ componentId: 'led', pinId: 'K' });

    const withoutRes = runErc(doc, catalog);
    expect(withoutRes.some((d) => d.code === 'ERC_LED_NO_RESISTOR')).toBe(true);
  });

  it('flags a 5V rail load connected directly to a 9V battery', () => {
    const doc = structuredClone(getTemplate('obstacle-rover')!);
    doc.components.battery.partId = 'battery-9v-pp3';
    doc.nets['rail-5v'].connections = doc.nets['rail-5v'].connections.filter(
      (c) => !(c.componentId === 'servo' && c.pinId === 'VCC'),
    );
    doc.nets['vin'].connections.push({ componentId: 'servo', pinId: 'VCC' });
    doc.wires = {};

    const diags = runErc(doc, catalog);
    const mismatch = diags.find(
      (d) => d.code === 'ERC_VOLTAGE_MISMATCH' && d.severity === 'error' && d.anchors.some((a) => a.componentId === 'servo'),
    );
    expect(mismatch).toBeTruthy();
    expect(mismatch!.message).toContain('9 V');
  });

  it('flags INPUT_PULLUP on ESP32 input-only pin GPIO34 and uses board-specific ADC guidance', () => {
    const espTemplate = TEMPLATES.find((t) =>
      Object.values(t.components).some((c) => c.partId === 'esp32-devkit-v1'),
    );
    expect(espTemplate).toBeTruthy();
    const doc = structuredClone(espTemplate!);
    const espId = Object.entries(doc.components).find(([, c]) => c.partId === 'esp32-devkit-v1')![0];

    doc.nets['pullup-test'] = {
      id: 'pullup-test',
      kind: 'signal',
      connections: [{ componentId: espId, pinId: 'GPIO34' }],
    };
    doc.firmware.files[doc.firmware.entry] = 'void setup() { pinMode(34, INPUT_PULLUP); }\nvoid loop() {}';
    doc.components['soil-bad'] = {
      id: 'soil-bad',
      partId: 'soil-moisture-sensor',
      label: 'Soil',
      transform: { position: [80, 80, 0], rotation: [0, 0, 0, 1] },
    };
    doc.nets['soil-sig'] = {
      id: 'soil-sig',
      kind: 'signal',
      connections: [
        { componentId: 'soil-bad', pinId: 'AO' },
        { componentId: espId, pinId: 'GPIO18' },
      ],
    };
    doc.wires = {};

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_INPUT_ONLY_PIN' && d.severity === 'error')).toBe(true);
    const adcDiag = diags.find((d) => d.code === 'ERC_ANALOG_REQUIRES_ADC');
    expect(adcDiag).toBeTruthy();
    expect(adcDiag!.why).not.toContain('ATmega328P');
    expect(adcDiag!.message).not.toContain('A0–A5');
  });

  it('keeps simultaneous 5V and 3.3V PWR_REGULATOR_OVERLOAD diagnostics distinct', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    delete doc.components.battery;
    for (const [nid, net] of Object.entries(doc.nets)) {
      net.connections = net.connections.filter((c) => c.componentId !== 'battery');
      if (net.connections.length === 0) delete doc.nets[nid];
    }
    doc.nets['vin'] = {
      id: 'vin',
      kind: 'power',
      connections: [
        { componentId: 'driver', pinId: '12V' },
        { componentId: 'uno', pinId: '5V' },
        { componentId: 'ir-left', pinId: 'VCC' },
        { componentId: 'ir-right', pinId: 'VCC' },
        { componentId: 'cap', pinId: 'PLUS' },
      ],
    };
    doc.components['servo-3v3'] = {
      id: 'servo-3v3',
      partId: 'sg90-servo',
      label: '3V3 Servo',
      transform: { position: [90, 0, 0], rotation: [0, 0, 0, 1] },
    };
    doc.nets['rail-3v3-overload'] = {
      id: 'rail-3v3-overload',
      kind: 'power',
      connections: [
        { componentId: 'uno', pinId: '3V3' },
        { componentId: 'servo-3v3', pinId: 'VCC' },
      ],
    };
    const r = verifyProject(doc, catalog);
    const overloads = r.diagnostics.filter((d) => d.code === 'PWR_REGULATOR_OVERLOAD');
    expect(overloads.length).toBeGreaterThanOrEqual(2);
    expect(overloads.some((d) => d.data?.railId === '5V')).toBe(true);
    expect(overloads.some((d) => d.data?.railId === '3V3')).toBe(true);
  });

  it('rejects non-array input passed to applyPatch', () => {
    expect(() => applyPatch({ ok: true }, 'not-an-array' as any)).toThrow(JsonPatchError);
  });

  it('reports an I2C bus without external pull-ups and clears once pull-ups are added', () => {
    const doc = structuredClone(getTemplate('smart-dustbin')!);
    const before = runErc(doc, catalog);
    expect(before.some((d) => d.code === 'ERC_I2C_MISSING_PULLUP' && d.severity === 'info')).toBe(true);

    // Add 10k pull-ups from SDA and SCL to the 5V rail
    doc.components['pu-sda'] = {
      ...doc.components['res-green'],
      id: 'pu-sda',
      partId: 'resistor-10k',
      label: 'SDA Pull-up',
    } as any;
    doc.components['pu-scl'] = {
      ...doc.components['res-green'],
      id: 'pu-scl',
      partId: 'resistor-10k',
      label: 'SCL Pull-up',
    } as any;
    doc.nets['i2c-sda'].connections.push({ componentId: 'pu-sda', pinId: '1' });
    doc.nets['rail-5v'].connections.push({ componentId: 'pu-sda', pinId: '2' });
    doc.nets['i2c-scl'].connections.push({ componentId: 'pu-scl', pinId: '1' });
    doc.nets['rail-5v'].connections.push({ componentId: 'pu-scl', pinId: '2' });
    doc.wires = {};

    const after = runErc(doc, catalog);
    expect(after.some((d) => d.code === 'ERC_I2C_MISSING_PULLUP')).toBe(false);
  });

  it('flags an analog sensor whose output is not connected and an analogRead on an unconnected pin', () => {
    const doc = structuredClone(getTemplate('plant-waterer')!);
    // Disconnect the soil sensor output
    doc.nets['soil-ao'].connections = doc.nets['soil-ao'].connections.filter(
      (c) => !(c.componentId === 'soil' && c.pinId === 'AO'),
    );
    doc.wires = {};
    // Firmware reads an unconnected ADC pin A3
    doc.firmware.files[doc.firmware.entry] += '\nvoid _extra() { (void)analogRead(A3); }\n';

    const diags = runErc(doc, catalog);
    expect(diags.some((d) => d.code === 'ERC_FLOATING_ANALOG_INPUT' && d.severity === 'warning')).toBe(true);
  });
});
