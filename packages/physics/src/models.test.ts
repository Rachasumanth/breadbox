import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  AWG_RESISTANCE_OHM_PER_M_20C,
  buildSpiceNetlist,
  buildSpiceNetlistFromProject,
  computeAirDensity,
  computeBatteryLoadPoint,
  computeCellOcv,
  computeInternalResistance,
  computePackOcv,
  computePeukertCurrentA,
  computeSolarCoupling,
  computeTemperatureDerating,
  computeWaterState,
  computeWindDrag,
  computeWireDrop,
  evaluateEnvironment,
  evaluateEscHeadroom,
  GRAVITY_MS2,
  sanitizeSpiceNode,
  simulateBatteryDischarge,
  solveMultiRotorHover,
  solvePropulsion,
  stepBatteryThermal,
  validateSpiceDirective,
  type BatteryChemistry,
} from './index.js';

describe('W7-1: SPICE netlist builder & security validation', () => {
  it('sanitizes arbitrary node names and maps ground aliases to 0', () => {
    expect(sanitizeSpiceNode('GND')).toBe('0');
    expect(sanitizeSpiceNode('ground')).toBe('0');
    expect(sanitizeSpiceNode('VSS')).toBe('0');
    expect(sanitizeSpiceNode('0')).toBe('0');
    expect(sanitizeSpiceNode('3V3_RAIL')).toBe('n_3V3_RAIL');
    expect(sanitizeSpiceNode('motor-left (+)')).toBe('motor_left');
    expect(sanitizeSpiceNode('   ')).toBe('n_unnamed');
  });

  it('builds a clean netlist with R/C/L/D/BJT/MOSFET/motor/sources and convergence options', () => {
    const res = buildSpiceNetlist({
      title: 'Full component smoke test',
      elements: [
        { kind: 'voltage_source', id: 'bat', nodes: ['VIN', 'GND'], voltageV: 8.4, rintOhm: 0.15 },
        { kind: 'resistor', id: 'r1', nodes: ['VIN', 'LED_A'], resistanceOhm: 330 },
        { kind: 'diode', id: 'd1', nodes: ['LED_A', 'GND'], model: 'D_LED' },
        { kind: 'capacitor', id: 'c1', nodes: ['VIN', 'GND'], capacitanceF: 470e-6, initialV: 0 },
        { kind: 'inductor', id: 'l1', nodes: ['VIN', 'SW'], inductanceH: 1e-3, initialA: 0 },
        { kind: 'bjt', id: 'q1', nodes: ['SW', 'BASE', 'GND'], polarity: 'npn' },
        { kind: 'resistor', id: 'rb', nodes: ['VIN', 'BASE'], resistanceOhm: 10_000 },
        { kind: 'mosfet', id: 'm1', nodes: ['MOT_N', 'GATE', 'GND'], polarity: 'nmos' },
        { kind: 'resistor', id: 'rg', nodes: ['VIN', 'GATE'], resistanceOhm: 1000 },
        { kind: 'dc_motor', id: 'mot1', nodes: ['VIN', 'MOT_N'], resistanceOhm: 7.5, inductanceH: 0.001, backEmfV: 2.5 },
        { kind: 'current_source', id: 'iload', nodes: ['VIN', 'GND'], currentA: 0.05 },
      ],
      directives: ['.tran 100u 50m uic', '.op'],
      convergence: { reltol: 1e-4, itl1: 300, method: 'gear' },
    });

    expect(res.ok, res.errors.join('; ')).toBe(true);
    expect(res.nodes).toContain('0');
    expect(res.netlist).toContain('.options reltol=1.0000e-4');
    expect(res.netlist).toContain('method=gear');
    expect(res.netlist).toContain('.model D_LED D');
    expect(res.netlist).toContain('.model Q_NPN NPN');
    expect(res.netlist).toContain('.model M_NMOS NMOS');
    expect(res.netlist).toContain('R_bat_rint');
    expect(res.netlist).toContain('V_mot1_bemf');
    expect(res.netlist).toContain('.tran 100u 50m uic');
    expect(res.netlist.trimEnd().endsWith('.end')).toBe(true);
  });

  it('rejects netlists without a ground node 0', () => {
    const res = buildSpiceNetlist({
      elements: [
        { kind: 'voltage_source', id: 'v1', nodes: ['A', 'B'], voltageV: 5 },
        { kind: 'resistor', id: 'r1', nodes: ['A', 'B'], resistanceOhm: 100 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('MISSING_GROUND'))).toBe(true);
  });

  it('warns on floating single-connection non-ground nodes', () => {
    const res = buildSpiceNetlist({
      elements: [
        { kind: 'voltage_source', id: 'v1', nodes: ['VCC', 'GND'], voltageV: 5 },
        { kind: 'resistor', id: 'r1', nodes: ['VCC', 'DANGLING'], resistanceOhm: 1000 },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.warnings.some((w) => w.includes('DANGLING'))).toBe(true);
  });

  it('rejects invalid / non-positive / non-finite element values', () => {
    const res = buildSpiceNetlist({
      elements: [
        { kind: 'voltage_source', id: 'v1', nodes: ['VCC', '0'], voltageV: Number.NaN },
        { kind: 'resistor', id: 'r1', nodes: ['VCC', '0'], resistanceOhm: 0 },
        { kind: 'capacitor', id: 'c1', nodes: ['VCC', '0'], capacitanceF: -1e-6 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('voltageV'))).toBe(true);
    expect(res.errors.some((e) => e.includes('resistanceOhm'))).toBe(true);
    expect(res.errors.some((e) => e.includes('capacitanceF'))).toBe(true);
  });

  it('rejects directive and shell injection attempts strictly', () => {
    const badDirectives = [
      '.shell id',
      '.system rm -rf /',
      '.exec whoami',
      '.cshell ls',
      '.include /etc/passwd',
      '.inc secret.lib',
      '.lib /tmp/evil.lib',
      '.control',
      '.wrdata /tmp/out v(1)',
      '.save /tmp/escape',
      '.op; shell id',
      '.op `whoami`',
      '.op $(id)',
      '.op | cat',
      '.op\n.shell id',
      '.op\0',
      '.unknowncmd 1 2',
      'V_inject 1 0 5',
    ];
    for (const d of badDirectives) {
      expect(validateSpiceDirective(d).ok, `expected rejection for: ${JSON.stringify(d)}`).toBe(false);
    }

    const okDirectives = ['.op', '.tran 1ms 1s', '.dc V_bat 0 9 0.1', '.ac dec 10 1 1Meg', '.temp 25', '.save v(VIN)'];
    for (const d of okDirectives) {
      expect(validateSpiceDirective(d).ok, `expected allow for: ${d}`).toBe(true);
    }

    // Injection via node name or element id must also be rejected
    const nodeInject = buildSpiceNetlist({
      elements: [{ kind: 'resistor', id: 'r1', nodes: ['A\n.shell id', 'GND'], resistanceOhm: 100 }],
    });
    expect(nodeInject.ok).toBe(false);
    const idInject = buildSpiceNetlist({
      elements: [{ kind: 'resistor', id: 'r1;id', nodes: ['VCC', 'GND'], resistanceOhm: 100 }],
    });
    expect(idInject.ok).toBe(false);
  });

  it('converts a Breadbox ProjectDoc template into a valid SPICE netlist', () => {
    const doc = getTemplate('line-follower')!;
    const res = buildSpiceNetlistFromProject(doc, catalog, { directives: ['.op'], includeBaseLoad: true });
    expect(res.ok, res.errors.join('; ')).toBe(true);
    expect(res.nodes).toContain('0');
    expect(res.elementCount).toBeGreaterThanOrEqual(2);
    expect(res.netlist).toContain('V_');
  });

  it('prevents node-name collisions after sanitization', () => {
    const res = buildSpiceNetlist({
      elements: [
        { kind: 'voltage_source', id: 'v1', nodes: ['sig-a', 'GND'], voltageV: 5 },
        { kind: 'resistor', id: 'r1', nodes: ['sig-a', 'sig_a'], resistanceOhm: 100 },
        { kind: 'resistor', id: 'r2', nodes: ['sig_a', 'GND'], resistanceOhm: 100 },
      ],
    });
    expect(res.ok, res.errors.join('; ')).toBe(true);
    expect(res.nodeMap['sig-a']).not.toBe(res.nodeMap['sig_a']);
  });
});

describe('W7-2: coupled environmental physics', () => {
  it('computes ISA air density accurately and monotonically decreases with altitude and temperature', () => {
    const sea = computeAirDensity(15, 0, 0);
    expect(sea).toBeCloseTo(1.225, 2);

    const highAlt = computeAirDensity(15, 3000, 0);
    const hot = computeAirDensity(50, 0, 0);
    const humid = computeAirDensity(35, 0, 1.0);
    const dryHot = computeAirDensity(35, 0, 0);

    expect(highAlt).toBeLessThan(sea);
    expect(hot).toBeLessThan(sea);
    // Humid air is slightly less dense than dry air at same T and P
    expect(humid).toBeLessThan(dryHot);
  });

  it('computes quadratic aerodynamic wind drag with correct sign and scaling', () => {
    const d1 = computeWindDrag(
      { ambientTempC: 20, altitudeM: 0, windVelocityMS: { x: 5, y: 0, z: 0 } },
      { velocityMS: { x: 0, y: 0, z: 0 }, dragCoeff: 1.0, areaM2: 0.1 },
    );
    const d2 = computeWindDrag(
      { ambientTempC: 20, altitudeM: 0, windVelocityMS: { x: 10, y: 0, z: 0 } },
      { velocityMS: { x: 0, y: 0, z: 0 }, dragCoeff: 1.0, areaM2: 0.1 },
    );
    expect(d1.dragForceN.x).toBeGreaterThan(0);
    expect(d1.dragForceN.y).toBe(0);
    expect(d2.dragMagnitudeN / d1.dragMagnitudeN).toBeCloseTo(4, 5);

    const headwind = computeWindDrag(
      { windVelocityMS: { x: 0, y: 0, z: 0 } },
      { velocityMS: { x: 5, y: 0, z: 0 }, dragCoeff: 1.0, areaM2: 0.1 },
    );
    expect(headwind.dragForceN.x).toBeLessThan(0);
    expect(Math.abs(headwind.dragForceN.x)).toBeCloseTo(d1.dragForceN.x, 5);

    // Zero relative speed → zero drag
    const zero = computeWindDrag(
      { windVelocityMS: { x: 4, y: -2, z: 1 } },
      { velocityMS: { x: 4, y: -2, z: 1 } },
    );
    expect(zero.dragMagnitudeN).toBe(0);
  });

  it('couples solar irradiance/lux to solar panel output and monotone LDR resistance', () => {
    const dark = computeSolarCoupling({ lux: 0 });
    const dim = computeSolarCoupling({ lux: 100 });
    const bright = computeSolarCoupling({ lux: 50_000 });
    const angled = computeSolarCoupling({ lux: 50_000, incidenceAngleDeg: 60 });
    const sideways = computeSolarCoupling({ lux: 50_000, incidenceAngleDeg: 90 });
    const hot = computeSolarCoupling({ solarIrradianceWM2: 1000, ambientTempC: 65 });
    const stc = computeSolarCoupling({ solarIrradianceWM2: 1000, ambientTempC: 25 });

    expect(dark.panel.powerW).toBe(0);
    expect(dark.ldrResistanceOhm).toBe(10_000_000);
    expect(bright.ldrResistanceOhm).toBeLessThan(dim.ldrResistanceOhm);
    expect(dim.ldrResistanceOhm).toBeLessThan(dark.ldrResistanceOhm);
    expect(bright.panel.powerW).toBeGreaterThan(dim.panel.powerW);
    expect(angled.effectiveIrradianceWM2).toBeCloseTo(bright.effectiveIrradianceWM2 * 0.5, 2);
    expect(sideways.panel.powerW).toBe(0);
    expect(hot.panel.powerW).toBeLessThan(stc.panel.powerW);
  });

  it('models water buoyancy, moisture ingress, seal protection, and drag multiplier', () => {
    const floating = computeWaterState(
      { waterLevelM: 0.2, waterDensityKgM3: 1000 },
      { bottomZM: 0, heightM: 0.1, volumeM3: 0.002, massKg: 1.0, sealFactor: 0.0 },
    );
    expect(floating.submergedFraction).toBe(1);
    expect(floating.buoyancyForceN).toBeCloseTo(1000 * GRAVITY_MS2 * 0.002, 4);
    expect(floating.isBuoyant).toBe(true);
    expect(floating.netVerticalForceN).toBeGreaterThan(0);
    expect(floating.shortRisk).toBe('critical');
    expect(floating.ingressWarning).toBe(true);
    expect(floating.dragMultiplier).toBeGreaterThan(500);

    const sealed = computeWaterState(
      { waterLevelM: 0.2, waterDensityKgM3: 1000 },
      { bottomZM: 0, heightM: 0.1, volumeM3: 0.002, massKg: 3.0, sealFactor: 1.0 },
    );
    expect(sealed.isBuoyant).toBe(false);
    expect(sealed.moistureLevel).toBeLessThan(floating.moistureLevel);
  });

  it('applies ambient temperature derating and remains finite under NaN/Infinity inputs', () => {
    expect(computeTemperatureDerating(25).deratingFactor).toBe(1);
    const mid = computeTemperatureDerating(62.5, { ratedAmbientC: 40, maxAmbientC: 85, ratedCurrentA: 10 });
    expect(mid.deratingFactor).toBeCloseTo(0.5, 5);
    expect(mid.maxCurrentA).toBeCloseTo(5, 5);
    expect(mid.status).toBe('derated');
    expect(computeTemperatureDerating(95).status).toBe('overtemp');
    expect(computeTemperatureDerating(-50).status).toBe('undertemp');

    const bad = evaluateEnvironment({
      ambientTempC: Number.NaN,
      altitudeM: Number.POSITIVE_INFINITY,
      windVelocityMS: { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: -1e9 },
      lux: Number.NEGATIVE_INFINITY,
      waterLevelM: Number.NaN,
    });
    expect(Number.isFinite(bad.airDensityKgM3)).toBe(true);
    expect(Number.isFinite(bad.drag.dragMagnitudeN)).toBe(true);
    expect(Number.isFinite(bad.solar.ldrResistanceOhm)).toBe(true);
    expect(Number.isFinite(bad.water.buoyancyForceN)).toBe(true);
    expect(Number.isFinite(bad.thermalDerating.deratingFactor)).toBe(true);
  });
});

describe('W7-3: brushless propulsion, thrust/lift & ESC headroom', () => {
  const motor = { kvRpmPerV: 920, resistanceOhm: 0.12, noLoadCurrentA: 0.6, maxCurrentA: 25, maxPowerW: 350 };
  const prop = { diameterIn: 10, pitchIn: 4.5, blades: 2 };
  const esc = { maxCurrentA: 30, rdsOnOhm: 0.008, thermalResistanceCPerW: 6, maxTempC: 95 };

  it('conserves electromechanical power (P_elec = P_copper + P_no_load + P_mech)', () => {
    const res = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0.75, esc });
    expect(res.currentA).toBeGreaterThan(motor.noLoadCurrentA);
    expect(res.electricalPowerW).toBeCloseTo(res.copperLossW + res.noLoadLossW + res.mechanicalPowerW, 4);
    expect(res.efficiency).toBeGreaterThan(0);
    expect(res.efficiency).toBeLessThanOrEqual(1);
    expect(res.thrustN).toBeGreaterThan(0);
    expect(res.rpm).toBeGreaterThan(0);
  });

  it('scales monotonically with throttle, voltage, prop diameter, and air density', () => {
    const low = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0.3 });
    const high = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0.8 });
    expect(high.rpm).toBeGreaterThan(low.rpm);
    expect(high.thrustN).toBeGreaterThan(low.thrustN);
    expect(high.currentA).toBeGreaterThan(low.currentA);

    const lowV = solvePropulsion(motor, prop, { supplyVoltageV: 7.4, throttle: 0.8 });
    expect(high.thrustN).toBeGreaterThan(lowV.thrustN);

    const smallProp = solvePropulsion(motor, { diameterIn: 8, pitchIn: 4.5 }, { supplyVoltageV: 11.1, throttle: 0.8 });
    expect(high.thrustN).toBeGreaterThan(smallProp.thrustN);

    const thinAir = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0.8, airDensityKgM3: 0.8 });
    expect(thinAir.thrustN).toBeLessThan(high.thrustN);

    const moving = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0.8, airspeedMS: 10 });
    expect(moving.thrustN).toBeLessThan(high.thrustN);
  });

  it('solves multirotor hover throttle and thrust-to-weight ratio', () => {
    const hover = solveMultiRotorHover(motor, prop, 1.2, 4, 14.8, { esc });
    expect(hover.canHover).toBe(true);
    expect(hover.maxThrustToWeight).toBeGreaterThan(1.5);
    expect(hover.hoverThrottle).toBeGreaterThan(0);
    expect(hover.hoverThrottle).toBeLessThan(1);
    expect(hover.totalThrustN).toBeCloseTo(1.2 * GRAVITY_MS2, 1);

    const tooHeavy = solveMultiRotorHover(motor, prop, 20, 4, 11.1);
    expect(tooHeavy.canHover).toBe(false);
    expect(tooHeavy.maxThrustToWeight).toBeLessThan(1);
  });

  it('evaluates ESC thermal and current headroom statuses accurately', () => {
    expect(evaluateEscHeadroom(esc, 10, 0.5, 25).status).toBe('ok');
    expect(evaluateEscHeadroom(esc, 26, 0.9, 25).status).toBe('warning');
    const overload = evaluateEscHeadroom(esc, 35, 1.0, 25);
    expect(overload.overCurrent).toBe(true);
    expect(overload.status).toBe('overload');
    const overtemp = evaluateEscHeadroom({ ...esc, thermalResistanceCPerW: 30 }, 20, 0.9, 40);
    expect(overtemp.overTemp).toBe(true);
    expect(overtemp.status).toBe('overtemp');
  });

  it('handles zero throttle cleanly', () => {
    const zero = solvePropulsion(motor, prop, { supplyVoltageV: 11.1, throttle: 0 });
    expect(zero.rpm).toBe(0);
    expect(zero.thrustN).toBe(0);
    expect(zero.currentA).toBe(0);
    expect(zero.efficiency).toBe(0);
  });
});

describe('W7-4: battery discharge curves, Peukert/Rint sag, wire drop & RC thermal', () => {
  const chemistries: BatteryChemistry[] = ['lipo', 'liion', 'nimh', 'lead_acid', 'alkaline'];

  it('provides strictly monotone non-decreasing OCV curves for all 5 chemistries', () => {
    for (const chem of chemistries) {
      let prev = -1;
      for (let i = 0; i <= 20; i++) {
        const v = computeCellOcv(chem, i / 20);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
    expect(computePackOcv({ chemistry: 'lipo', seriesCells: 3, capacityAh: 2.2 }, 1.0)).toBeCloseTo(12.6, 2);
    expect(computePackOcv({ chemistry: 'lead_acid', seriesCells: 6, capacityAh: 7 }, 1.0)).toBeCloseTo(12.96, 2);
  });

  it('models Peukert current amplification and Rint dependence on SoC/temperature', () => {
    expect(computePeukertCurrentA(2, 2, 1.2, 1)).toBeCloseTo(2, 6);
    expect(computePeukertCurrentA(10, 2, 1.2, 1)).toBeGreaterThan(10);
    expect(computePeukertCurrentA(10, 2, 1.0, 1)).toBeCloseTo(10, 6);

    const spec = { chemistry: 'lipo' as const, seriesCells: 3, parallelStrings: 2, capacityAh: 2.0 };
    const rWarmFull = computeInternalResistance(spec, 1.0, 25);
    const rWarmEmpty = computeInternalResistance(spec, 0.05, 25);
    const rColdFull = computeInternalResistance(spec, 1.0, -5);
    expect(rWarmEmpty).toBeGreaterThan(rWarmFull);
    expect(rColdFull).toBeGreaterThan(rWarmFull);
  });

  it('computes AWG wire voltage drop with round-trip length and copper temp coefficient', () => {
    expect(AWG_RESISTANCE_OHM_PER_M_20C[22]).toBeGreaterThan(AWG_RESISTANCE_OHM_PER_M_20C[12]);

    const oneWay = computeWireDrop({ awg: 18, lengthM: 1.0, tempC: 20, sourceVoltageV: 12 }, 10);
    const explicitRT = computeWireDrop({ awg: 18, lengthM: 2.0, isRoundTrip: true, tempC: 20, sourceVoltageV: 12 }, 10);
    expect(oneWay.resistanceOhm).toBeCloseTo(explicitRT.resistanceOhm, 8);
    expect(oneWay.voltageDropV).toBeCloseTo(10 * 2 * AWG_RESISTANCE_OHM_PER_M_20C[18], 6);
    expect(oneWay.dropPercent).toBeCloseTo((oneWay.voltageDropV / 12) * 100, 6);

    const hot = computeWireDrop({ awg: 18, lengthM: 1.0, tempC: 80 }, 10);
    expect(hot.resistanceOhm).toBeGreaterThan(oneWay.resistanceOhm);
    expect(hot.resistanceOhm / oneWay.resistanceOhm).toBeCloseTo(1 + 0.00393 * 60, 5);

    const odd = computeWireDrop({ awg: 17, lengthM: 1.0, isRoundTrip: true }, 1);
    expect(odd.resistanceOhm).toBeGreaterThan(AWG_RESISTANCE_OHM_PER_M_20C[16]);
    expect(odd.resistanceOhm).toBeLessThan(AWG_RESISTANCE_OHM_PER_M_20C[18]);
  });

  it('integrates the lumped RC thermal network exactly and tracks shutdown margin', () => {
    const spec = { thermalResistanceCPerW: 2, thermalCapacitanceJPerC: 100, maxTempC: 60, warnTempC: 50 };
    const t0 = 25;
    const pLoss = 10; // steady state = 25 + 20 = 45 C, tau = 200 s
    const step = stepBatteryThermal(t0, pLoss, 25, 200, spec);
    const expected = 45 + (25 - 45) * Math.exp(-1);
    expect(step.tempC).toBeCloseTo(expected, 5);
    expect(step.steadyStateTempC).toBeCloseTo(45, 5);
    expect(step.timeConstantS).toBeCloseTo(200, 5);
    expect(step.shutdownMarginC).toBeCloseTo(60 - expected, 5);
    expect(step.isShutdown).toBe(false);

    const hot = stepBatteryThermal(55, 25, 25, 500, spec);
    expect(hot.isShutdown).toBe(true);
    expect(hot.status).toBe('shutdown');
    expect(hot.shutdownMarginC).toBeLessThanOrEqual(0);
  });

  it('simulates discharge with coupled sag, wire loss, and thermal shutdown/cutoff detection', () => {
    const pack = { chemistry: 'lipo' as const, seriesCells: 3, capacityAh: 1.5, cellRintOhm: 0.03 };
    const wire = { awg: 16, lengthM: 0.5, tempC: 25 };

    const point = computeBatteryLoadPoint(pack, 0.8, 10, 25, wire);
    expect(point.loadVoltageV).toBeLessThan(point.terminalVoltageV);
    expect(point.terminalVoltageV).toBeLessThan(point.ocvPackV);

    const sim = simulateBatteryDischarge(pack, 12, 600, 1, {
      initialSoc: 0.9,
      ambientTempC: 25,
      wire,
      thermal: { thermalResistanceCPerW: 3, thermalCapacitanceJPerC: 100, maxTempC: 55 },
    });
    expect(sim.samples.length).toBeGreaterThan(2);
    expect(sim.finalSoc).toBeLessThan(0.9);
    expect(sim.maxTempC).toBeGreaterThan(25);
    expect(sim.energyDeliveredWh).toBeGreaterThan(0);
    expect(sim.energyLostWh).toBeGreaterThan(0);
    // SoC strictly decreases over time
    for (let i = 1; i < sim.samples.length; i++) {
      expect(sim.samples[i].soc).toBeLessThanOrEqual(sim.samples[i - 1].soc);
    }
  });
});
