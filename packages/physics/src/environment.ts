export const GRAVITY_MS2 = 9.80665;
export const SEA_LEVEL_PRESSURE_PA = 101_325;
export const SEA_LEVEL_TEMP_K = 288.15;
export const TEMP_LAPSE_RATE_K_M = 0.0065;
export const DRY_AIR_GAS_CONSTANT = 287.058;
export const WATER_VAPOR_GAS_CONSTANT = 461.495;
export const DAYLIGHT_LUX_PER_WM2 = 120;

export interface Vec3Env {
  x: number;
  y: number;
  z: number;
}

export interface EnvironmentInput {
  /** Ambient air temperature in °C (clamped [-60, 120]). */
  ambientTempC?: number;
  /** Altitude above sea level in meters (clamped [-500, 12000]). */
  altitudeM?: number;
  /** Relative humidity in [0, 1]. */
  relativeHumidity?: number;
  /** Ambient wind velocity vector in m/s (world frame). */
  windVelocityMS?: Vec3Env;
  /** Solar irradiance in W/m² (takes precedence over lux when both set). */
  solarIrradianceWM2?: number;
  /** Illuminance in lux (converted using daylight luminous efficacy if irradiance omitted). */
  lux?: number;
  /** Incidence angle between panel normal and sun vector in degrees [0, 180]. */
  incidenceAngleDeg?: number;
  /** Cloud/attenuation factor in [0, 1] where 1 = clear sky. */
  cloudTransmission?: number;
  /** Water surface height above ground datum in meters. */
  waterLevelM?: number;
  /** Water density in kg/m³ (default 998 freshwater; seawater ~1025). */
  waterDensityKgM3?: number;
  /** Splash intensity in [0, 1]. */
  splashIntensity?: number;
  /** Prior moisture accumulation state in [0, 1]. */
  moistureLevel?: number;
  /** Step duration in seconds for moisture update. */
  dtS?: number;
}

export interface DragBodyInput {
  /** Body velocity vector in m/s (world frame). */
  velocityMS?: Vec3Env;
  /** Drag coefficient (e.g. 0.47 sphere, 1.05 flat plate). */
  dragCoeff?: number;
  /** Reference frontal area in m². */
  areaM2?: number;
}

export interface WindDragResult {
  airDensityKgM3: number;
  relativeVelocityMS: Vec3Env;
  relativeSpeedMS: number;
  dragForceN: Vec3Env;
  dragMagnitudeN: number;
  dragPowerW: number;
}

export interface SolarPanelSpec {
  /** Rated area in m² (default 0.01 m², e.g. 10x10 cm hobby panel). */
  areaM2?: number;
  /** Conversion efficiency at STC 25 °C (default 0.18). */
  efficiency?: number;
  /** Open-circuit voltage at STC (default 6.0 V). */
  vocStcV?: number;
  /** Short-circuit current at STC (default 0.5 A). */
  iscStcA?: number;
  /** Fill factor (default 0.75). */
  fillFactor?: number;
  /** Power temperature coefficient per °C (default -0.004). */
  tempCoeffPerC?: number;
}

export interface LdrSpec {
  /** Resistance at 10 lux in ohms (default 10 kΩ). */
  r10LuxOhm?: number;
  /** Gamma slope exponent (default 0.7). */
  gamma?: number;
  /** Minimum saturated resistance in ohms (default 50 Ω). */
  rMinOhm?: number;
  /** Maximum dark resistance in ohms (default 10 MΩ). */
  rDarkOhm?: number;
}

export interface SolarCouplingResult {
  irradianceWM2: number;
  effectiveIrradianceWM2: number;
  lux: number;
  panel: {
    vocV: number;
    iscA: number;
    vmpV: number;
    impA: number;
    powerW: number;
    effectiveEfficiency: number;
  };
  ldrResistanceOhm: number;
}

export interface WaterBodySpec {
  /** Bottom elevation of the body in meters (default 0). */
  bottomZM?: number;
  /** Vertical height of the body in meters (default 0.1). */
  heightM?: number;
  /** Total displaced volume when fully submerged in m³ (default 0.001). */
  volumeM3?: number;
  /** Mass of the body in kg (default 0.5). */
  massKg?: number;
  /** Enclosure ingress protection rating (0 = open PCB, 1 = fully sealed IP68). */
  sealFactor?: number;
}

export type MoistureShortRisk = 'none' | 'low' | 'moderate' | 'high' | 'critical';

export interface WaterStateResult {
  submergedFraction: number;
  displacedVolumeM3: number;
  buoyancyForceN: number;
  weightForceN: number;
  netVerticalForceN: number;
  isBuoyant: boolean;
  moistureLevel: number;
  shortRisk: MoistureShortRisk;
  ingressWarning: boolean;
  dragMultiplier: number;
}

export interface TempDeratingSpec {
  /** Ambient temp above which derating begins (°C, default 40). */
  ratedAmbientC?: number;
  /** Ambient temp where output must drop to zero (°C, default 85). */
  maxAmbientC?: number;
  /** Cold threshold below which cold derating starts (°C, default -10). */
  minRatedAmbientC?: number;
  /** Extreme cold cutoff (°C, default -40). */
  minAmbientC?: number;
  /** Nominal continuous current rating (A). */
  ratedCurrentA?: number;
  /** Nominal continuous power rating (W). */
  ratedPowerW?: number;
}

export interface TempDeratingResult {
  ambientTempC: number;
  deratingFactor: number;
  maxCurrentA?: number;
  maxPowerW?: number;
  thermalHeadroomC: number;
  status: 'nominal' | 'derated' | 'critical' | 'overtemp' | 'undertemp';
}

export interface EnvironmentEvaluation {
  airDensityKgM3: number;
  drag: WindDragResult;
  solar: SolarCouplingResult;
  water: WaterStateResult;
  thermalDerating: TempDeratingResult;
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampVec3(v: Vec3Env | undefined, maxAbs: number): Vec3Env {
  if (!v) return { x: 0, y: 0, z: 0 };
  return {
    x: clampFinite(v.x, 0, -maxAbs, maxAbs),
    y: clampFinite(v.y, 0, -maxAbs, maxAbs),
    z: clampFinite(v.z, 0, -maxAbs, maxAbs),
  };
}

/**
 * Compute moist air density (kg/m³) from ambient temperature, altitude, and humidity.
 * Uses ISA troposphere barometric pressure + Tetens vapor pressure correction.
 */
export function computeAirDensity(tempC = 20, altitudeM = 0, relativeHumidity = 0.4): number {
  const tC = clampFinite(tempC, 20, -60, 120);
  const alt = clampFinite(altitudeM, 0, -500, 12_000);
  const rh = clampFinite(relativeHumidity, 0.4, 0, 1);
  const tK = tC + 273.15;

  // ISA barometric formula (troposphere valid up to ~11 km; bounded safely to 12 km)
  const pressureFactor = Math.max(0.1, 1 - (TEMP_LAPSE_RATE_K_M * alt) / SEA_LEVEL_TEMP_K);
  const pressurePa = SEA_LEVEL_PRESSURE_PA * Math.pow(pressureFactor, 5.255877);

  // Tetens saturation vapor pressure (Pa)
  const pSatPa = 610.78 * Math.exp((17.27 * tC) / (tC + 237.3));
  const pVaporPa = Math.min(pressurePa * 0.5, rh * pSatPa);
  const pDryPa = Math.max(0, pressurePa - pVaporPa);

  const rho = pDryPa / (DRY_AIR_GAS_CONSTANT * tK) + pVaporPa / (WATER_VAPOR_GAS_CONSTANT * tK);
  return clampFinite(rho, 1.225, 0.05, 2.5);
}

/**
 * Quadratic aerodynamic drag force exerted by wind relative to a moving body.
 * `F = 0.5 * rho * Cd * A * |v_rel| * v_rel`, where `v_rel = v_wind - v_body`.
 */
export function computeWindDrag(env: EnvironmentInput = {}, body: DragBodyInput = {}): WindDragResult {
  const rho = computeAirDensity(env.ambientTempC, env.altitudeM, env.relativeHumidity);
  const wind = clampVec3(env.windVelocityMS, 150);
  const vel = clampVec3(body.velocityMS, 300);
  const cd = clampFinite(body.dragCoeff, 1.0, 0, 5.0);
  const area = clampFinite(body.areaM2, 0.01, 0, 100);

  const rel: Vec3Env = {
    x: wind.x - vel.x,
    y: wind.y - vel.y,
    z: wind.z - vel.z,
  };
  const speed = Math.hypot(rel.x, rel.y, rel.z);
  const coeff = 0.5 * rho * cd * area * speed;
  const dragForceN: Vec3Env = {
    x: coeff * rel.x,
    y: coeff * rel.y,
    z: coeff * rel.z,
  };
  const dragMagnitudeN = Math.hypot(dragForceN.x, dragForceN.y, dragForceN.z);
  const dragPowerW = dragMagnitudeN * speed;

  return {
    airDensityKgM3: rho,
    relativeVelocityMS: rel,
    relativeSpeedMS: speed,
    dragForceN,
    dragMagnitudeN,
    dragPowerW,
  };
}

/**
 * Couple solar irradiance / lux with photovoltaic panel output and LDR resistance.
 */
export function computeSolarCoupling(
  env: EnvironmentInput = {},
  panelSpec: SolarPanelSpec = {},
  ldrSpec: LdrSpec = {},
): SolarCouplingResult {
  const tempC = clampFinite(env.ambientTempC, 25, -60, 120);
  const cloud = clampFinite(env.cloudTransmission, 1, 0, 1);
  const angleDeg = clampFinite(env.incidenceAngleDeg, 0, 0, 180);
  const cosIncidence = Math.max(0, Math.cos((angleDeg * Math.PI) / 180));

  let rawIrradiance: number;
  if (typeof env.solarIrradianceWM2 === 'number' && Number.isFinite(env.solarIrradianceWM2)) {
    rawIrradiance = clampFinite(env.solarIrradianceWM2, 0, 0, 1500);
  } else {
    const rawLux = clampFinite(env.lux, 0, 0, 180_000);
    rawIrradiance = clampFinite(rawLux / DAYLIGHT_LUX_PER_WM2, 0, 0, 1500);
  }

  const effectiveIrradiance = clampFinite(rawIrradiance * cloud * cosIncidence, 0, 0, 1500);
  const lux = effectiveIrradiance * DAYLIGHT_LUX_PER_WM2;

  const areaM2 = clampFinite(panelSpec.areaM2, 0.01, 1e-6, 100);
  const effStc = clampFinite(panelSpec.efficiency, 0.18, 0.01, 0.5);
  const vocStc = clampFinite(panelSpec.vocStcV, 6.0, 0.1, 200);
  const iscStc = clampFinite(panelSpec.iscStcA, 0.5, 0.001, 100);
  const fillFactor = clampFinite(panelSpec.fillFactor, 0.75, 0.2, 0.92);
  const tempCoeff = clampFinite(panelSpec.tempCoeffPerC, -0.004, -0.02, 0.0);

  const gRatio = effectiveIrradiance / 1000;
  const tempDerate = clampFinite(1 + tempCoeff * (tempC - 25), 1, 0.2, 1.3);
  const effectiveEfficiency = clampFinite(effStc * tempDerate, 0, 0, 0.6);

  const iscA = iscStc * gRatio;
  // Open-circuit voltage follows logarithmic irradiance scaling above tiny dark floor
  const vocV =
    effectiveIrradiance > 0.1
      ? clampFinite(vocStc * (0.85 + 0.15 * Math.log10(Math.max(1, effectiveIrradiance) / 10)) * tempDerate, 0, 0, vocStc * 1.3)
      : 0;
  const powerTheoreticalW = effectiveIrradiance * areaM2 * effectiveEfficiency;
  const powerIvW = vocV * iscA * fillFactor;
  // Use IV-limited realistic panel output bounded by irradiance × area × efficiency
  const powerW = effectiveIrradiance > 0 ? Math.min(powerIvW, powerTheoreticalW) : 0;
  const vmpV = vocV * Math.sqrt(fillFactor);
  const impA = vmpV > 1e-6 ? powerW / vmpV : 0;

  // LDR power-law model: monotonically decreasing with lux, strictly bounded
  const r10 = clampFinite(ldrSpec.r10LuxOhm, 10_000, 100, 1_000_000);
  const gamma = clampFinite(ldrSpec.gamma, 0.7, 0.1, 2.0);
  const rMin = clampFinite(ldrSpec.rMinOhm, 50, 1, 10_000);
  const rDark = clampFinite(ldrSpec.rDarkOhm, 10_000_000, rMin, 100_000_000);
  const ldrResistanceOhm =
    lux <= 1e-3 ? rDark : clampFinite(r10 * Math.pow(lux / 10, -gamma), rDark, rMin, rDark);

  return {
    irradianceWM2: rawIrradiance,
    effectiveIrradianceWM2: effectiveIrradiance,
    lux,
    panel: {
      vocV,
      iscA,
      vmpV,
      impA,
      powerW,
      effectiveEfficiency,
    },
    ldrResistanceOhm,
  };
}

/**
 * Evaluate water submersion, buoyancy, moisture accumulation, and electrical short risk.
 */
export function computeWaterState(env: EnvironmentInput = {}, body: WaterBodySpec = {}): WaterStateResult {
  const waterLevel = clampFinite(env.waterLevelM, 0, -100, 100);
  const waterDensity = clampFinite(env.waterDensityKgM3, 998, 700, 1400);
  const splash = clampFinite(env.splashIntensity, 0, 0, 1);
  const rh = clampFinite(env.relativeHumidity, 0.4, 0, 1);
  const prevMoisture = clampFinite(env.moistureLevel, 0, 0, 1);
  const dtS = clampFinite(env.dtS, 0, 0, 3600);

  const bottomZ = clampFinite(body.bottomZM, 0, -100, 100);
  const heightM = clampFinite(body.heightM, 0.1, 0.001, 50);
  const volumeM3 = clampFinite(body.volumeM3, 0.001, 1e-9, 1000);
  const massKg = clampFinite(body.massKg, 0.5, 1e-6, 100_000);
  const seal = clampFinite(body.sealFactor, 0.2, 0, 1);

  const submergedDepth = Math.max(0, waterLevel - bottomZ);
  const submergedFraction = clampFinite(submergedDepth / heightM, 0, 0, 1);
  const displacedVolumeM3 = volumeM3 * submergedFraction;
  const buoyancyForceN = waterDensity * GRAVITY_MS2 * displacedVolumeM3;
  const weightForceN = massKg * GRAVITY_MS2;
  const netVerticalForceN = buoyancyForceN - weightForceN;
  const maxBuoyancyN = waterDensity * GRAVITY_MS2 * volumeM3;
  const isBuoyant = maxBuoyancyN > weightForceN;

  // Target equilibrium moisture combines immersion, splash, and high-humidity condensation, attenuated by seal
  const rawExposure = clampFinite(Math.max(submergedFraction, splash * 0.85, Math.max(0, (rh - 0.75) / 0.25) * 0.35), 0, 0, 1);
  const ingressTarget = rawExposure * (1 - seal * 0.92);

  let moistureLevel: number;
  if (dtS > 0) {
    // Faster wetting than drying
    const tauS = ingressTarget > prevMoisture ? 5 : 120;
    const alpha = 1 - Math.exp(-dtS / tauS);
    moistureLevel = clampFinite(prevMoisture + (ingressTarget - prevMoisture) * alpha, prevMoisture, 0, 1);
  } else {
    moistureLevel = clampFinite(Math.max(prevMoisture, ingressTarget), 0, 0, 1);
  }

  let shortRisk: MoistureShortRisk;
  if (moistureLevel < 0.05) shortRisk = 'none';
  else if (moistureLevel < 0.2) shortRisk = 'low';
  else if (moistureLevel < 0.45) shortRisk = 'moderate';
  else if (moistureLevel < 0.7) shortRisk = 'high';
  else shortRisk = 'critical';

  // Water drag is orders of magnitude higher than air drag when submerged
  const dragMultiplier = 1 + submergedFraction * (waterDensity / 1.225 - 1);

  return {
    submergedFraction,
    displacedVolumeM3,
    buoyancyForceN,
    weightForceN,
    netVerticalForceN,
    isBuoyant,
    moistureLevel,
    shortRisk,
    ingressWarning: moistureLevel >= 0.45,
    dragMultiplier,
  };
}

/**
 * Compute ambient temperature derating factor and remaining thermal headroom.
 */
export function computeTemperatureDerating(tempC = 25, spec: TempDeratingSpec = {}): TempDeratingResult {
  const ambientTempC = clampFinite(tempC, 25, -60, 150);
  const ratedHigh = clampFinite(spec.ratedAmbientC, 40, -20, 150);
  const maxHigh = Math.max(ratedHigh + 1, clampFinite(spec.maxAmbientC, 85, -10, 200));
  const ratedLow = clampFinite(spec.minRatedAmbientC, -10, -80, ratedHigh);
  const minLow = Math.min(ratedLow - 1, clampFinite(spec.minAmbientC, -40, -100, ratedLow));

  let deratingFactor = 1;
  let status: TempDeratingResult['status'] = 'nominal';
  if (ambientTempC >= maxHigh) {
    deratingFactor = 0;
    status = 'overtemp';
  } else if (ambientTempC > ratedHigh) {
    deratingFactor = (maxHigh - ambientTempC) / (maxHigh - ratedHigh);
    status = deratingFactor < 0.3 ? 'critical' : 'derated';
  } else if (ambientTempC <= minLow) {
    deratingFactor = 0;
    status = 'undertemp';
  } else if (ambientTempC < ratedLow) {
    deratingFactor = (ambientTempC - minLow) / (ratedLow - minLow);
    status = deratingFactor < 0.3 ? 'critical' : 'derated';
  }

  deratingFactor = clampFinite(deratingFactor, 0, 0, 1);
  const ratedCurrentA =
    spec.ratedCurrentA !== undefined && Number.isFinite(spec.ratedCurrentA) ? Math.max(0, spec.ratedCurrentA) : undefined;
  const ratedPowerW =
    spec.ratedPowerW !== undefined && Number.isFinite(spec.ratedPowerW) ? Math.max(0, spec.ratedPowerW) : undefined;

  return {
    ambientTempC,
    deratingFactor,
    ...(ratedCurrentA !== undefined ? { maxCurrentA: ratedCurrentA * deratingFactor } : {}),
    ...(ratedPowerW !== undefined ? { maxPowerW: ratedPowerW * deratingFactor } : {}),
    thermalHeadroomC: maxHigh - ambientTempC,
    status,
  };
}

/**
 * Evaluate all coupled environmental physics models in one call.
 */
export function evaluateEnvironment(
  env: EnvironmentInput = {},
  opts: {
    body?: DragBodyInput;
    panel?: SolarPanelSpec;
    ldr?: LdrSpec;
    waterBody?: WaterBodySpec;
    derating?: TempDeratingSpec;
  } = {},
): EnvironmentEvaluation {
  const airDensityKgM3 = computeAirDensity(env.ambientTempC, env.altitudeM, env.relativeHumidity);
  const drag = computeWindDrag(env, opts.body);
  const solar = computeSolarCoupling(env, opts.panel, opts.ldr);
  const water = computeWaterState(env, opts.waterBody);
  const thermalDerating = computeTemperatureDerating(env.ambientTempC, opts.derating);
  return { airDensityKgM3, drag, solar, water, thermalDerating };
}
