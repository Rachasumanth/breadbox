import { z } from 'zod';
import { vec3Schema, quatSchema } from './project.js';

export const pinRoleSchema = z.enum([
  'power',
  'ground',
  'gpio',
  'adc',
  'pwm',
  'i2c_sda',
  'i2c_scl',
  'spi',
  'uart_tx',
  'uart_rx',
  'analog_out',
  'motor_out',
  'other',
]);
export type PinRole = z.infer<typeof pinRoleSchema>;

export const pinDirectionSchema = z.enum(['in', 'out', 'io', 'power']);
export type PinDirection = z.infer<typeof pinDirectionSchema>;

export const pinSchema = z.object({
  id: z.string().min(1),
  aliases: z.array(z.string()).optional(),
  label: z.string().optional(),
  position: vec3Schema,
  normal: vec3Schema,
  role: pinRoleSchema,
  direction: pinDirectionSchema,
  voltageDomain: z.number().nonnegative(),
  fiveVoltTolerant: z.boolean().optional(),
  maxCurrentMa: z.number().nonnegative().optional(),
  capabilities: z.array(z.string()).optional(),
  reservedReason: z.string().optional(),
  required: z.boolean().optional(),
  /** For power pins: which rail this pin draws from, e.g. "5V", "3V3", "VIN". */
  rail: z.string().optional(),
});
export type Pin = z.infer<typeof pinSchema>;

export const boardRulesSchema = z.object({
  boardId: z.string(),
  mcu: z.string(),
  logicVoltage: z.number(),
  brownoutV: z.number(),
  digitalPins: z.array(z.string()),
  pwmPins: z.array(z.string()),
  analogPins: z.array(z.string()),
  i2c: z.object({ sda: z.string(), scl: z.string() }),
  spi: z.object({ mosi: z.string(), miso: z.string(), sck: z.string(), ss: z.string() }),
  uart: z.object({ tx: z.string(), rx: z.string() }),
  interruptPins: z.array(z.string()),
  pinCurrentRecommendedMa: z.number(),
  pinCurrentAbsoluteMa: z.number(),
  chipTotalMa: z.number(),
  /** Boot-strapping pins sampled at reset (ESP32: GPIO0, 2, 4, 5, 12, 15). */
  strappingPins: z.array(z.string()).optional(),
  /** Pins that cannot drive outputs or internal pull-ups (ESP32: GPIO34–39). */
  inputOnlyPins: z.array(z.string()).optional(),
  /** Pins connected to the SPI flash bus — never use (ESP32: GPIO6–11). */
  flashPins: z.array(z.string()).optional(),
  /** ADC2 pins — unusable for analogRead while Wi-Fi is active on ESP32. */
  adc2Pins: z.array(z.string()).optional(),
  rails: z.array(
    z.object({
      id: z.string(),
      source: z.string(),
      maxMa: z.number().optional(),
      minV: z.number().optional(),
      maxV: z.number().optional(),
      note: z.string().optional(),
    }),
  ),
});
export type BoardRules = z.infer<typeof boardRulesSchema>;

export const frameSchema = z.object({
  id: z.string(),
  type: z.enum(['mount', 'shaft', 'socket']),
  position: vec3Schema,
  rotation: quatSchema,
});

export const offerSchema = z.object({
  vendor: z.enum(['robocraze', 'zbotic', 'digikey', 'other']),
  sku: z.string(),
  url: z.string().url(),
  priceMinor: z.number().int().nonnegative(),
  currency: z.enum(['INR', 'USD']),
  inStock: z.boolean().optional(),
  checkedAt: z.string(),
});

export type Offer = z.infer<typeof offerSchema>;

export const deviceKindSchema = z.enum([
  'led',
  'button',
  'buzzer',
  'oled_ssd1306',
  'lcd_16x2_i2c',
  'hc_sr04',
  'servo',
  'dc_motor',
  'pump',
  'relay',
  'dht11',
  'dht22',
  'analog_sensor',
  'ws2812b',
  'motor_driver',
  'power_source',
  'capacitor',
  'resistor',
  'mcu_board',
  'mechanical',
  'rfid_rc522',
  'stepper',
  'solenoid',
  'display_generic',
  'comm_module',
  'power_module',
  'diode',
  'transistor',
  'logic',
]);
export type DeviceKind = z.infer<typeof deviceKindSchema>;

export const componentPackageSchema = z.object({
  schemaVersion: z.literal('0.1'),
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['board', 'sensor', 'actuator', 'display', 'driver', 'power', 'passive', 'mechanical', 'connectivity']),
  shape: z
    .object({
      kind: z.enum(['box', 'cylinder']),
      size: vec3Schema,
      color: z.string().optional(),
    })
    .optional(),
  mechanical: z.object({
    model: z.string().optional(),
    bbox: vec3Schema,
    massGrams: z.number().optional(),
    frames: z.array(frameSchema).default([]),
    /** Exact mounting-hole coordinates in local mm (origin at component center). */
    mountingHoles: z
      .array(
        z.object({
          id: z.string().optional(),
          x: z.number(),
          y: z.number(),
          diameterMm: z.number(),
        }),
      )
      .optional(),
    /** Mechanical keep-out / clearance volumes (USB plug, wheel sweep, sensor FOV). */
    keepOut: z
      .array(
        z.object({
          kind: z.string(),
          widthMm: z.number(),
          depthMm: z.number(),
          heightMm: z.number().optional(),
          note: z.string().optional(),
        }),
      )
      .optional(),
  }),
  electrical: z.object({
    pins: z.array(pinSchema),
    boardRules: boardRulesSchema.optional(),
    /** Typical current draw of the whole module in mA at its nominal supply. */
    typicalCurrentMa: z.number().optional(),
  }),
  behavioral: z
    .object({
      kind: deviceKindSchema,
      params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
    })
    .optional(),
  sourcing: z.object({
    mpn: z.string().optional(),
    datasheetUrl: z.string().url().optional(),
    offers: z.array(offerSchema).default([]),
    kitTags: z.array(z.string()).optional(),
  }),
  education: z
    .object({
      summary: z.string(),
      commonMistakes: z.array(z.string()).optional(),
    })
    .optional(),
});

export type ComponentPackage = z.infer<typeof componentPackageSchema>;

/** Convenience view used by validators/verifiers. */
export interface PartLookup {
  get(partId: string): ComponentPackage | undefined;
  all(): ComponentPackage[];
  version: string;
}
