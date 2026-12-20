import { z } from 'zod';

/**
 * Canonical Digital Twin Manifest — the single source of truth shared by the
 * client WebGPU sandbox (MuJoCo WASM + worker) and the backend RL trainer
 * (headless MuJoCo + Gymnasium).  The manifest embeds the compiled MJCF and
 * URDF strings so no consumer ever re-derives robot geometry.
 */

export const vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
export const quatSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]); // w, x, y, z
export const rangeSchema = z.tuple([z.number(), z.number()]);

export type Vec3 = z.infer<typeof vec3Schema>;
export type Quat = z.infer<typeof quatSchema>;

// ── Arena ────────────────────────────────────────────────────────────────────

export const arenaObstacleSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['wall', 'box', 'cylinder', 'ramp']),
  /** Center of the obstacle in meters (world frame, Z up). */
  position: vec3Schema,
  /** Full extents in meters. cylinder: [diameter, diameter, height]; ramp: [length, width, thickness]. */
  size: vec3Schema,
  /** Yaw about world Z (radians). */
  yaw: z.number().default(0),
  /** Ramp pitch about local Y (radians, positive rises toward local +X). */
  tilt: z.number().default(0),
  /** Optional roll about local X (radians) for 3D obstacle orientation. */
  roll: z.number().default(0).optional(),
  friction: z.number().positive().optional(),
  reflectance: z.number().min(0).max(1).optional(),
  color: z.string().optional(),
  label: z.string().optional(),
});
export type ArenaObstacle = z.infer<typeof arenaObstacleSchema>;

export const arenaPatchSchema = z.object({
  id: z.string().min(1),
  /** Center on the ground plane (meters). */
  position: z.tuple([z.number(), z.number()]),
  /** Full extents (meters). */
  size: z.tuple([z.number(), z.number()]),
  yaw: z.number().default(0),
  friction: z.number().positive(),
  reflectance: z.number().min(0).max(1),
  color: z.string().optional(),
  label: z.string().optional(),
});
export type ArenaPatch = z.infer<typeof arenaPatchSchema>;

export const arenaSolarConfigSchema = z.object({
  /** Observer latitude in degrees (-90..90). Defaults to the India demo location. */
  latitudeDeg: z.number().min(-90).max(90).optional(),
  /** Observer longitude in degrees (-180..180). */
  longitudeDeg: z.number().min(-180).max(180).optional(),
  /** Local clock hour (0..24) used with `utcOffsetMin`. */
  timeOfDayH: z.number().min(0).max(24).optional(),
  /** Optional UTC ISO instant (overrides timeOfDayH when it includes a time). */
  date: z.string().optional(),
  /** Minutes east of UTC (e.g. +330 for IST). */
  utcOffsetMin: z.number().min(-720).max(840).optional(),
  /** Cloud/atmosphere transmission 0..1 (1 = clear sky). */
  cloudTransmission: z.number().min(0).max(1).optional(),
});
export type ArenaSolarConfig = z.infer<typeof arenaSolarConfigSchema>;

export const arenaSunStateSchema = z.object({
  altitudeDeg: z.number().min(-90).max(90),
  /** North-based clockwise azimuth in degrees (0 = N, 90 = E). */
  azimuthDeg: z.number().min(0).max(360),
  /** Horizontal clear-sky irradiance in W/m² after cloud attenuation. */
  irradianceWm2: z.number().min(0).max(1500),
  directNormalIrradianceWm2: z.number().min(0).max(1500).optional(),
  lux: z.number().min(0).max(200_000),
  light: z.number().min(0).max(1).optional(),
  ldrResistanceOhm: z.number().min(0).max(100_000_000).optional(),
  isDay: z.boolean().optional(),
  timeOfDayH: z.number().min(0).max(24).optional(),
  sunriseIso: z.string().optional(),
  sunsetIso: z.string().optional(),
});
export type ArenaSunState = z.infer<typeof arenaSunStateSchema>;

export const arenaEnvironmentSchema = z.object({
  /** Ambient/solar light level 0 (night) .. 1 (bright sunlight). Feeds LDR/light/solar sensors and scene lighting. */
  light: z.number().min(0).max(1).optional(),
  /** Computed sun position/irradiance snapshot for rendering and solar-aware sensors. */
  sun: arenaSunStateSchema.optional(),
  /** Solar observer clock configuration used to derive `sun` and `light`. */
  solar: arenaSolarConfigSchema.optional(),
  /** Ambient temperature in Celsius. Feeds temperature sensors. */
  temperatureC: z.number().min(-40).max(85).optional(),
  /** Relative humidity in percent (0..100). Feeds humidity-aware sensors. */
  humidity: z.number().min(0).max(100).optional(),
  /** Barometric pressure in hPa (300..1100). Feeds pressure sensors. */
  pressureHpa: z.number().min(300).max(1100).optional(),
  /** Global distance stimulus in metres (0..10) for range/ultrasonic sensors. */
  distanceM: z.number().min(0).max(10).optional(),
  /** Generic gas concentration 0 (clean air) .. 1 (high). Feeds MQ/MICS gas sensors. */
  gas: z.number().min(0).max(1).optional(),
  /** Smoke concentration 0..1. Feeds smoke/MQ sensors. */
  smoke: z.number().min(0).max(1).optional(),
  /** Motion/presence stimulus 0..1. Feeds PIR, mmWave and presence sensors. */
  motion: z.number().min(0).max(1).optional(),
  /** Flame intensity 0..1. Feeds flame/IR flame sensors. */
  flame: z.number().min(0).max(1).optional(),
  /** Ambient sound level 0..1. Feeds microphone/sound-level sensors. */
  sound: z.number().min(0).max(1).optional(),
  /** Tilt stimulus 0..1. Feeds tilt switches and accelerometer-based tilt sensors. */
  tilt: z.number().min(0).max(1).optional(),
  /** Vibration stimulus 0..1. Feeds vibration switches and vibration sensors. */
  vibration: z.number().min(0).max(1).optional(),
  /** Ambient/load current in amperes (0..30 A). Feeds ACS712/INA/SCT current sensors. */
  currentA: z.number().min(0).max(30).optional(),
  /** Ambient/line voltage in volts (0..24 V). Feeds ZMPT101B/voltage sensors. */
  voltageV: z.number().min(0).max(24).optional(),
  /** CO2 concentration in ppm (400..5000). Feeds SCD30/MH-Z19/SGP/CCS811 sensors. */
  co2Ppm: z.number().min(400).max(5000).optional(),
  /** Fine particulate matter PM2.5 in µg/m³ (0..500). Feeds PMS/SDS/SPS sensors. */
  pm25: z.number().min(0).max(500).optional(),
  /** Wind vector & gustiness applied to the robot body in physics and shown as airflow streaks. */
  wind: z
    .object({
      speedMps: z.number().min(0).max(40).default(0),
      /** Heading in degrees (0 = +X, 90 = +Y). */
      dirDeg: z.number().min(-360).max(360).default(0),
      /** 0..1 turbulence/gust amplitude. */
      gustiness: z.number().min(0).max(1).default(0),
    })
    .optional(),
  /** Water plane, buoyancy/drag, current flow and rain intensity. */
  water: z
    .object({
      enabled: z.boolean().default(false),
      /** Water surface elevation in meters (world Z). */
      levelM: z.number().min(0).max(5).default(0.12),
      /** Rain intensity 0..1 (visual streaks + moisture/water sensor coupling). */
      rain: z.number().min(0).max(1).default(0),
      /** Surface current flow velocity in m/s along world X/Y. */
      flowX: z.number().min(-5).max(5).default(0),
      flowY: z.number().min(-5).max(5).default(0),
    })
    .optional(),
});
export type ArenaEnvironment = z.infer<typeof arenaEnvironmentSchema>;

export const arenaSpecSchema = z.object({
  version: z.literal('0.1'),
  gravity: vec3Schema,
  ground: z.object({ friction: z.number().positive(), reflectance: z.number().min(0).max(1), color: z.string() }),
  /** 3D robot spawn pose: x/y (m), optional elevation z (m above resting height), yaw/pitch/roll (rad). */
  spawn: z.object({
    x: z.number(),
    y: z.number(),
    yaw: z.number(),
    z: z.number().min(0).max(10).optional(),
    pitch: z.number().min(-Math.PI).max(Math.PI).optional(),
    roll: z.number().min(-Math.PI).max(Math.PI).optional(),
  }),
  obstacles: z.array(arenaObstacleSchema),
  patches: z.array(arenaPatchSchema),
  /** Optional physical environment effects (light, water, wind, temperature). */
  environment: arenaEnvironmentSchema.optional(),
});
export type ArenaSpec = z.infer<typeof arenaSpecSchema>;

// ── Robot mechanical graph ───────────────────────────────────────────────────

export const geomDefSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['box', 'cylinder', 'sphere', 'capsule']),
  pos: vec3Schema,
  quat: quatSchema,
  /** box: half extents [hx,hy,hz]; cylinder: [radius, halfHeight, 0]; sphere: [radius, 0, 0]; capsule: [radius, halfHeight, 0] (or [radius, 0, 0] with fromto). */
  size: vec3Schema,
  /** Optional capsule endpoints [x1, y1, z1, x2, y2, z2] in body frame (MuJoCo fromto). */
  fromto: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).optional(),
  massKg: z.number().nonnegative().optional(),
  friction: z.number().positive().optional(),
  /** Optional full MuJoCo friction triplet [sliding, torsional, rolling]. */
  frictionVec: z.tuple([z.number().positive(), z.number().nonnegative(), z.number().nonnegative()]).optional(),
  /** Optional RGBA string emitted directly in MJCF. */
  rgba: z.string().optional(),
  priority: z.number().int().optional(),
  role: z.enum(['chassis', 'chassis_placeholder', 'component', 'wheel', 'caster', 'servo', 'sensor', 'leg', 'foot']),
  componentId: z.string().optional(),
  contype: z.number().int().optional(),
  conaffinity: z.number().int().optional(),
  group: z.number().int().optional(),
});
export type GeomDef = z.infer<typeof geomDefSchema>;

export const jointDefSchema = z.object({
  id: z.string().min(1),
  bodyId: z.string().min(1),
  type: z.enum(['free', 'hinge']),
  axis: vec3Schema,
  range: rangeSchema.nullable(),
  damping: z.number().nonnegative(),
  frictionloss: z.number().nonnegative(),
  /** Reflected rotor/gear inertia added to the joint (stabilises position servos). */
  armature: z.number().nonnegative().default(0),
});
export type JointDef = z.infer<typeof jointDefSchema>;

export const siteDefSchema = z.object({
  name: z.string().min(1),
  pos: vec3Schema,
  quat: quatSchema,
});
export type SiteDef = z.infer<typeof siteDefSchema>;

export const bodyDefSchema = z.object({
  id: z.string().min(1),
  parent: z.string().nullable(),
  /** Position/quaternion relative to parent body (root body: relative to world). */
  pos: vec3Schema,
  quat: quatSchema,
  massKg: z.number().nonnegative(),
  inertial: z.object({ pos: vec3Schema, massKg: z.number(), diagInertia: vec3Schema }).optional(),
  geoms: z.array(geomDefSchema),
  sites: z.array(siteDefSchema).default([]),
});
export type BodyDef = z.infer<typeof bodyDefSchema>;

export const actuatorDefSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['motor', 'position']),
  jointId: z.string().min(1),
  componentId: z.string().optional(),
  ctrlRange: rangeSchema,
  forceRange: rangeSchema,
  kp: z.number().optional(),
  kv: z.number().optional(),
  gear: z.number().default(1),
});
export type ActuatorDef = z.infer<typeof actuatorDefSchema>;

export const motorDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  actuatorId: z.string().min(1),
  jointId: z.string().min(1),
  driverId: z.string().nullable(),
  channel: z.enum(['A', 'B']).nullable(),
  side: z.enum(['left', 'right', 'center']),
  supplyNetId: z.string().nullable(),
  pins: z.object({ in1: z.string().nullable(), in2: z.string().nullable(), en: z.string().nullable() }),
  electrical: z.object({
    resistanceOhm: z.number().positive(),
    stallCurrentA: z.number().positive(),
    noLoadCurrentA: z.number().nonnegative(),
    nominalV: z.number().positive(),
    ktNmPerA: z.number().positive(),
    stallTorqueNm: z.number().positive(),
    gearRatio: z.number().positive(),
    wheelRadiusM: z.number().positive(),
  }),
});
export type MotorDef = z.infer<typeof motorDefSchema>;

export const servoDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  actuatorId: z.string().min(1),
  jointId: z.string().min(1),
  signalPin: z.string().nullable(),
  supplyNetId: z.string().nullable(),
  electrical: z.object({
    stallCurrentA: z.number().positive(),
    noLoadCurrentA: z.number().nonnegative(),
    stallTorqueNm: z.number().positive(),
    minPulseUs: z.number().positive(),
    maxPulseUs: z.number().positive(),
    angleRangeDeg: z.number().positive(),
    nominalV: z.number().positive(),
  }),
});
export type ServoDef = z.infer<typeof servoDefSchema>;

export const wheelDefSchema = z.object({
  componentId: z.string().min(1),
  side: z.enum(['left', 'right']),
  jointId: z.string().min(1),
  bodyId: z.string().min(1),
  radiusM: z.number().positive(),
  widthM: z.number().positive(),
  trackM: z.number().positive(),
});
export type WheelDef = z.infer<typeof wheelDefSchema>;

export const placementSchema = z.object({
  componentId: z.string().min(1),
  partId: z.string().min(1),
  bodyId: z.string().min(1),
  /** Robot-local position (meters, relative to root body origin). */
  pos: vec3Schema,
  quat: quatSchema,
  model: z.string().optional(),
  bboxMm: vec3Schema,
  role: z.enum(['chassis', 'chassis_placeholder', 'component', 'wheel', 'caster', 'servo', 'sensor']),
  /** Optional per-component document config (e.g. rigOffset / rigYawDeg from Design). */
  config: z.record(z.string(), z.unknown()).optional(),
});
export type Placement = z.infer<typeof placementSchema>;

// ── Sensors ──────────────────────────────────────────────────────────────────

export const sensorDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  type: z.enum(['ultrasonic', 'ir_line', 'imu', 'encoder', 'analog_env', 'digital_env']),
  bodyId: z.string().min(1),
  siteName: z.string().min(1),
  /** Pose relative to the body frame. */
  pos: vec3Schema,
  quat: quatSchema,
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  pins: z.object({
    trig: z.string().nullable().optional(),
    echo: z.string().nullable().optional(),
    signal: z.string().nullable().optional(),
    analog: z.string().nullable().optional(),
  }),
  attachJointId: z.string().nullable().optional(),
});
export type SensorDef = z.infer<typeof sensorDefSchema>;

// ── Electrical graph ─────────────────────────────────────────────────────────

export const sourceDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  kind: z.enum(['battery', 'usb', 'solar']),
  chemistry: z.string(),
  plusNetId: z.string().nullable(),
  minusNetId: z.string().nullable(),
  vocV: z.number().positive(),
  nominalV: z.number().positive(),
  rintOhm: z.number().nonnegative(),
  capacityMah: z.number().nonnegative(),
  maxDischargeA: z.number().positive(),
  initialSoc: z.number().min(0).max(1),
  /** OCV curve as [soc, volts] pairs ascending in soc. */
  ocvCurve: z.array(z.tuple([z.number(), z.number()])),
});
export type SourceDef = z.infer<typeof sourceDefSchema>;

export const regulatorDefSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['linear', 'usb', 'buck']),
  boardId: z.string().nullable(),
  label: z.string(),
  inputNetId: z.string().nullable(),
  inputSourceId: z.string().nullable(),
  outputNetId: z.string().min(1),
  outputV: z.number().positive(),
  dropoutV: z.number().nonnegative(),
  maxCurrentA: z.number().positive(),
  rintOhm: z.number().nonnegative(),
  foldbackOhm: z.number().nonnegative(),
  brownoutV: z.number().positive(),
  capacitanceF: z.number().nonnegative(),
  efficiency: z.number().positive(),
});
export type RegulatorDef = z.infer<typeof regulatorDefSchema>;

export const driverChannelSchema = z.object({
  in1: z.string().nullable(),
  in2: z.string().nullable(),
  en: z.string().nullable(),
  out1: z.string(),
  out2: z.string(),
});

export const driverDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  type: z.string(),
  dropV: z.number().nonnegative(),
  maxCurrentA: z.number().positive(),
  supplyNetId: z.string().nullable(),
  logicSupplyNetId: z.string().nullable(),
  logicCurrentA: z.number().nonnegative(),
  channels: z.record(z.string(), driverChannelSchema),
});
export type DriverDef = z.infer<typeof driverDefSchema>;

export const loadDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  kind: z.string(),
  label: z.string(),
  netId: z.string().nullable(),
  currentA: z.number().nonnegative(),
  dynamic: z.enum(['static', 'servo', 'pump', 'relay', 'motor']),
});
export type LoadDef = z.infer<typeof loadDefSchema>;

export const relayDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  inputPin: z.string().nullable(),
  coilNetId: z.string().nullable(),
  coilCurrentA: z.number().nonnegative(),
  switchedSupplyNetId: z.string().nullable(),
});
export type RelayDef = z.infer<typeof relayDefSchema>;

export const pumpDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  relayId: z.string().nullable(),
  supplyNetId: z.string().nullable(),
  runningA: z.number().nonnegative(),
  stallA: z.number().nonnegative(),
});
export type PumpDef = z.infer<typeof pumpDefSchema>;

export const capacitorDefSchema = z.object({
  id: z.string().min(1),
  componentId: z.string().min(1),
  netId: z.string().nullable(),
  farads: z.number().nonnegative(),
  maxV: z.number().nonnegative(),
});
export type CapacitorDef = z.infer<typeof capacitorDefSchema>;

export const boardDefSchema = z.object({
  componentId: z.string().min(1),
  partId: z.string().min(1),
  logicVoltage: z.number().positive(),
  mainRailId: z.string(),
  mainRailNetId: z.string().nullable(),
  vinNetId: z.string().nullable(),
  brownoutV: z.number().positive(),
  pins: z.array(
    z.object({
      pinId: z.string(),
      netId: z.string().nullable(),
      role: z.string(),
      targets: z.array(z.object({ componentId: z.string(), pinId: z.string(), kind: z.string() })),
    }),
  ),
});
export type BoardDef = z.infer<typeof boardDefSchema>;

export const wiringFaultSchema = z.object({
  code: z.string(),
  severity: z.enum(['error', 'warning', 'info']),
  message: z.string(),
  componentIds: z.array(z.string()),
});
export type WiringFault = z.infer<typeof wiringFaultSchema>;

export const electricalModelSchema = z.object({
  board: boardDefSchema.nullable(),
  nets: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string().optional() })),
  sources: z.array(sourceDefSchema),
  regulators: z.array(regulatorDefSchema),
  drivers: z.array(driverDefSchema),
  loads: z.array(loadDefSchema),
  relays: z.array(relayDefSchema),
  pumps: z.array(pumpDefSchema),
  capacitors: z.array(capacitorDefSchema),
  wiringFaults: z.array(wiringFaultSchema),
  pinMap: z.record(
    z.string(),
    z.object({
      netId: z.string().nullable(),
      targets: z.array(z.object({ componentId: z.string(), pinId: z.string(), kind: z.string() })),
    }),
  ),
  initialBatterySoc: z.number().min(0).max(1),
  brownoutThresholdV: z.number().positive(),
});
export type ElectricalModel = z.infer<typeof electricalModelSchema>;

// ── Manifest ─────────────────────────────────────────────────────────────────

export const robotCapabilitiesSchema = z.object({
  firmwareLoop: z.boolean(),
  firmwareReason: z.string().optional(),
  rl: z.boolean(),
  rlReason: z.string().optional(),
  mobile: z.boolean(),
  hasServo: z.boolean(),
  hasUltrasonic: z.boolean(),
  hasImu: z.boolean(),
  sensors: z.array(z.string()),
});
export type RobotCapabilities = z.infer<typeof robotCapabilitiesSchema>;

export const rigTypeSchema = z.enum(['traffic-light', 'robot-dog', 'rl-robot-spider', 'smart-dustbin']);
export type RigType = z.infer<typeof rigTypeSchema>;

export const servoJointMetaSchema = z.object({
  componentId: z.string().min(1),
  jointName: z.string().min(1),
  actuatorName: z.string().min(1),
  pin: z.string().nullable(),
  neutralDeg: z.number(),
  minDeg: z.number(),
  maxDeg: z.number(),
});
export type ServoJointMeta = z.infer<typeof servoJointMetaSchema>;

export const digitalTwinManifestSchema = z.object({
  schemaVersion: z.literal('breadbox.digital-twin/0.1'),
  meta: z.object({
    name: z.string(),
    projectId: z.string(),
    sourceRev: z.number(),
    catalogVersion: z.string(),
    compilerVersion: z.string(),
    generatedAt: z.string(),
  }),
  rigType: rigTypeSchema.optional(),
  servoJoints: z.array(servoJointMetaSchema).optional(),
  robot: z.object({
    kind: z.enum(['mobile_rover', 'static_bench']),
    mobile: z.boolean(),
    hasCustomCad: z.boolean().optional(),
    rootBodyId: z.string(),
    bodies: z.array(bodyDefSchema),
    joints: z.array(jointDefSchema),
    actuators: z.array(actuatorDefSchema),
    motors: z.array(motorDefSchema),
    servos: z.array(servoDefSchema),
    wheels: z.array(wheelDefSchema),
    placements: z.record(z.string(), placementSchema),
    totalMassKg: z.number().positive(),
    com: vec3Schema,
    spawnZ: z.number().nonnegative(),
  }),
  sensors: z.array(sensorDefSchema),
  electrical: electricalModelSchema,
  arena: arenaSpecSchema,
  mjcf: z.string().min(1),
  urdf: z.string().min(1),
  capabilities: robotCapabilitiesSchema,
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type DigitalTwinManifest = z.infer<typeof digitalTwinManifestSchema>;
