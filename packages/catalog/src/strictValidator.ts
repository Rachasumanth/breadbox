// SPDX-License-Identifier: AGPL-3.0-only
import {
  componentPackageSchema,
  type ComponentPackage,
  type Pin,
} from '@breadbox/schema';

export const STRICT_VALIDATOR_VERSION = '1.0.0';

/** Little-endian ASCII "glTF" magic header (bytes 0..3 of a GLB binary). */
export const GLB_MAGIC = 0x46546c67;
export const GLB_VERSION_V2 = 2;
export const GLB_HEADER_BYTES = 12;
/** Little-endian ASCII "JSON" chunk type for GLB chunk 0. */
export const GLB_JSON_CHUNK_TYPE = 0x4e4f534a;

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticCategory =
  | 'schema'
  | 'identity'
  | 'mechanical'
  | 'electrical'
  | 'power'
  | 'motor_driver'
  | 'bus'
  | 'board_rules'
  | 'sourcing'
  | 'asset'
  | 'budget';

export interface CatalogDiagnostic {
  severity: DiagnosticSeverity;
  code: string;
  category: DiagnosticCategory;
  partId: string;
  path?: string;
  message: string;
}

export interface AssetBudgetLimits {
  maxGlbBytes: number;
  minGlbBytes: number;
  maxTriangles: number;
  maxThumbnailBytes: number;
  minThumbnailBytes: number;
  minBboxMm: number;
  maxBboxMm: number;
  maxMassGrams: number;
  maxVoltageV: number;
  maxCurrentMa: number;
}

export const DEFAULT_ASSET_BUDGETS: AssetBudgetLimits = {
  maxGlbBytes: 900 * 1024,
  minGlbBytes: 1024,
  maxTriangles: 60_000,
  maxThumbnailBytes: 250 * 1024,
  minThumbnailBytes: 128,
  minBboxMm: 0.5,
  maxBboxMm: 1000,
  maxMassGrams: 5000,
  maxVoltageV: 60,
  maxCurrentMa: 20_000,
};

export interface StrictValidationOptions {
  budgets?: Partial<AssetBudgetLimits>;
  requireModelPath?: boolean;
  requireMassGrams?: boolean;
  requireIdMatchesModel?: boolean;
}

export interface StrictValidationSummary {
  totalParts: number;
  validParts: number;
  boards: number;
  totalPins: number;
  errorCount: number;
  warningCount: number;
  byCategory: Record<string, { errors: number; warnings: number }>;
}

export interface StrictValidationReport {
  ok: boolean;
  validatorVersion: string;
  summary: StrictValidationSummary;
  diagnostics: CatalogDiagnostic[];
}

export interface AssetHeaderCheckResult {
  ok: boolean;
  format: 'glb' | 'webp';
  byteLength: number;
  version?: number;
  declaredLength?: number;
  width?: number;
  height?: number;
  errors: string[];
  warnings: string[];
}

export interface ExpectedAssetPaths {
  model: string;
  thumbnail: string;
  footprintTop: string;
  footprintBottom: string;
}

const PART_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const MODEL_PATH_RE = /^models\/([a-z0-9][a-z0-9-]*)\.glb$/;
const POSITIVE_NAME_RE = /^(plus|\+|v\+|vcc|vin|vdd|bat\+|in\+|out\+|b\+|m\+|3v3|5v|12v)$/i;
const NEGATIVE_NAME_RE = /^(minus|-|v-|gnd|ground|in-|out-|b-|m-)$/i;

/** Expected relative public asset paths (under apps/web/public/) for a catalog part ID. */
export function expectedAssetPaths(partId: string): ExpectedAssetPaths {
  return {
    model: `models/${partId}.glb`,
    thumbnail: `parts/${partId}.webp`,
    footprintTop: `parts/top/${partId}.webp`,
    footprintBottom: `parts/bottom/${partId}.webp`,
  };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPositiveFinite(v: unknown): v is number {
  return isFiniteNumber(v) && v > 0;
}

function isNonNegativeFinite(v: unknown): v is number {
  return isFiniteNumber(v) && v >= 0;
}

function readNumParam(params: Record<string, unknown>, key: string): number | undefined {
  const v = params[key];
  return typeof v === 'number' ? v : undefined;
}

function hasVec3NonFinite(v: unknown): boolean {
  return !Array.isArray(v) || v.length !== 3 || v.some((n) => !isFiniteNumber(n));
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/**
 * Validate a binary GLB (glTF 2.0) buffer header, chunk 0 framing, and size budgets.
 */
export function validateGlbHeader(
  bytes: Uint8Array,
  budgetOverrides?: Partial<AssetBudgetLimits>,
): AssetHeaderCheckResult {
  const budgets = { ...DEFAULT_ASSET_BUDGETS, ...budgetOverrides };
  const errors: string[] = [];
  const warnings: string[] = [];
  const byteLength = bytes.byteLength;

  if (byteLength === 0) {
    errors.push('GLB file is empty (0 bytes)');
    return { ok: false, format: 'glb', byteLength, errors, warnings };
  }
  if (byteLength < GLB_HEADER_BYTES) {
    errors.push(`GLB header truncated: ${byteLength} bytes < ${GLB_HEADER_BYTES}`);
    return { ok: false, format: 'glb', byteLength, errors, warnings };
  }

  const magic = readUint32LE(bytes, 0);
  const version = readUint32LE(bytes, 4);
  const declaredLength = readUint32LE(bytes, 8);

  if (magic !== GLB_MAGIC) {
    errors.push(
      `Invalid GLB magic: 0x${magic.toString(16).padStart(8, '0')} (expected 0x${GLB_MAGIC.toString(16)})`,
    );
  }
  if (version !== GLB_VERSION_V2) {
    errors.push(`Unsupported GLB version: ${version} (expected ${GLB_VERSION_V2})`);
  }
  if (declaredLength !== byteLength) {
    errors.push(`GLB header length mismatch: declared ${declaredLength} bytes, actual ${byteLength} bytes`);
  }

  // Validate first chunk header (glTF 2.0 requires chunk 0 to be JSON)
  if (byteLength >= 20) {
    const chunk0Len = readUint32LE(bytes, 12);
    const chunk0Type = readUint32LE(bytes, 16);
    if (chunk0Type !== GLB_JSON_CHUNK_TYPE) {
      errors.push(
        `Invalid GLB chunk 0 type: 0x${chunk0Type.toString(16).padStart(8, '0')} (expected JSON chunk)`,
      );
    }
    if (chunk0Len === 0 || 20 + chunk0Len > byteLength) {
      errors.push(`GLB JSON chunk length out of bounds: ${chunk0Len} bytes in ${byteLength}-byte file`);
    }
  } else {
    errors.push(`GLB missing JSON chunk header: ${byteLength} bytes < 20`);
  }

  if (byteLength > budgets.maxGlbBytes) {
    errors.push(
      `GLB exceeds size budget: ${(byteLength / 1024).toFixed(1)} KB > ${(budgets.maxGlbBytes / 1024).toFixed(1)} KB`,
    );
  } else if (byteLength < budgets.minGlbBytes) {
    warnings.push(
      `GLB is suspiciously small: ${byteLength} bytes < ${budgets.minGlbBytes} bytes`,
    );
  }

  return {
    ok: errors.length === 0,
    format: 'glb',
    byteLength,
    version,
    declaredLength,
    errors,
    warnings,
  };
}

/**
 * Validate a binary WebP image buffer header (RIFF/WEBP container + VP8/VP8L/VP8X dimensions) and size budgets.
 */
export function validateWebpHeader(
  bytes: Uint8Array,
  budgetOverrides?: Partial<AssetBudgetLimits>,
): AssetHeaderCheckResult {
  const budgets = { ...DEFAULT_ASSET_BUDGETS, ...budgetOverrides };
  const errors: string[] = [];
  const warnings: string[] = [];
  const byteLength = bytes.byteLength;

  if (byteLength === 0) {
    errors.push('WebP file is empty (0 bytes)');
    return { ok: false, format: 'webp', byteLength, errors, warnings };
  }
  if (byteLength < 12) {
    errors.push(`WebP header truncated: ${byteLength} bytes < 12`);
    return { ok: false, format: 'webp', byteLength, errors, warnings };
  }

  const riff = readAscii(bytes, 0, 4);
  const riffSize = readUint32LE(bytes, 4);
  const webp = readAscii(bytes, 8, 12);

  if (riff !== 'RIFF') {
    errors.push(`Invalid WebP container signature: expected "RIFF", got ${JSON.stringify(riff)}`);
  }
  if (webp !== 'WEBP') {
    errors.push(`Invalid WebP format signature: expected "WEBP", got ${JSON.stringify(webp)}`);
  }
  const declaredLength = riffSize + 8;
  if (declaredLength !== byteLength) {
    errors.push(`WebP RIFF size mismatch: declared ${declaredLength} bytes, actual ${byteLength} bytes`);
  }

  let width: number | undefined;
  let height: number | undefined;
  if (byteLength >= 30) {
    const chunk = readAscii(bytes, 12, 16);
    if (chunk === 'VP8X') {
      width = readUint24LE(bytes, 24) + 1;
      height = readUint24LE(bytes, 27) + 1;
    } else if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      width = 1 + (((b1 & 0x3f) << 8) | b0);
      height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    } else if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = readUint16LE(bytes, 26) & 0x3fff;
      height = readUint16LE(bytes, 28) & 0x3fff;
    }
  }

  if (width !== undefined && height !== undefined && (width === 0 || height === 0)) {
    errors.push(`WebP image has zero dimension: ${width}x${height}`);
  }

  if (byteLength > budgets.maxThumbnailBytes) {
    warnings.push(
      `WebP exceeds thumbnail budget: ${(byteLength / 1024).toFixed(1)} KB > ${(budgets.maxThumbnailBytes / 1024).toFixed(1)} KB`,
    );
  } else if (byteLength < budgets.minThumbnailBytes) {
    warnings.push(
      `WebP is suspiciously small: ${byteLength} bytes < ${budgets.minThumbnailBytes} bytes`,
    );
  }

  return {
    ok: errors.length === 0,
    format: 'webp',
    byteLength,
    declaredLength,
    width,
    height,
    errors,
    warnings,
  };
}

/**
 * Validate 3D model stats.json metrics against catalog asset budgets.
 */
export function validateGlbStatsBudget(
  stats: {
    triangles?: number;
    glbBytes?: number;
    bboxWithinTolerance?: boolean;
    sizeMm?: number[];
    expectedBboxMm?: number[];
  },
  budgetOverrides?: Partial<AssetBudgetLimits>,
): { errors: string[]; warnings: string[] } {
  const budgets = { ...DEFAULT_ASSET_BUDGETS, ...budgetOverrides };
  const errors: string[] = [];
  const warnings: string[] = [];

  if (stats.triangles !== undefined) {
    if (!isPositiveFinite(stats.triangles)) {
      errors.push(`Invalid triangle count in stats.json: ${stats.triangles}`);
    } else if (stats.triangles > budgets.maxTriangles) {
      errors.push(`Triangle budget exceeded: ${stats.triangles} > ${budgets.maxTriangles}`);
    }
  }
  if (stats.glbBytes !== undefined) {
    if (!isPositiveFinite(stats.glbBytes)) {
      errors.push(`Invalid glbBytes in stats.json: ${stats.glbBytes}`);
    } else if (stats.glbBytes > budgets.maxGlbBytes) {
      errors.push(
        `GLB byte budget exceeded in stats.json: ${(stats.glbBytes / 1024).toFixed(1)} KB > ${(budgets.maxGlbBytes / 1024).toFixed(1)} KB`,
      );
    }
  }
  if (stats.bboxWithinTolerance === false) {
    errors.push(
      `3D model bbox outside tolerance: ${stats.sizeMm?.join(' x ') ?? '?'} vs expected ${stats.expectedBboxMm?.join(' x ') ?? '?'} mm`,
    );
  }

  return { errors, warnings };
}

/**
 * Perform comprehensive strict validation on an array of catalog parts beyond basic Zod schema parsing.
 * Returns a fully JSON-serializable report containing structured errors, warnings, and summary counts.
 */
export function validateCatalogStrict(
  parts: readonly ComponentPackage[],
  options: StrictValidationOptions = {},
): StrictValidationReport {
  const budgets = { ...DEFAULT_ASSET_BUDGETS, ...options.budgets };
  const requireModelPath = options.requireModelPath ?? true;
  const requireMassGrams = options.requireMassGrams ?? true;
  const requireIdMatchesModel = options.requireIdMatchesModel ?? false;

  const diagnostics: CatalogDiagnostic[] = [];
  const partsWithErrors = new Set<string>();
  const seenPartIds = new Set<string>();
  let boards = 0;
  let totalPins = 0;

  const add = (
    severity: DiagnosticSeverity,
    code: string,
    category: DiagnosticCategory,
    partId: string,
    message: string,
    path?: string,
  ): void => {
    diagnostics.push(path ? { severity, code, category, partId, path, message } : { severity, code, category, partId, message });
    if (severity === 'error') partsWithErrors.add(partId);
  };

  for (let idx = 0; idx < parts.length; idx++) {
    const raw = parts[idx];
    const partId = typeof raw?.id === 'string' && raw.id.length > 0 ? raw.id : `<index:${idx}>`;

    // 1. Schema validation
    const parsed = componentPackageSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        add(
          'error',
          'SCHEMA_INVALID',
          'schema',
          partId,
          issue.message,
          issue.path.join('.') || undefined,
        );
      }
      // Continue only if core shape exists to avoid crashing; otherwise skip deep checks.
      if (!raw || typeof raw !== 'object' || !raw.mechanical || !raw.electrical) {
        continue;
      }
    }

    const part = parsed.success ? parsed.data : raw;

    // 2. Identity & uniqueness
    if (!PART_ID_RE.test(part.id)) {
      add(
        'error',
        'PART_ID_FORMAT',
        'identity',
        partId,
        `Part id "${part.id}" must match ${PART_ID_RE}`,
        'id',
      );
    }
    if (seenPartIds.has(part.id)) {
      add('error', 'DUPLICATE_PART_ID', 'identity', partId, `Duplicate part id "${part.id}"`, 'id');
      continue;
    }
    seenPartIds.add(part.id);

    // 3. Mechanical & geometry sanity
    const bbox = part.mechanical.bbox;
    if (!Array.isArray(bbox) || bbox.length !== 3 || bbox.some((n) => !isFiniteNumber(n))) {
      add(
        'error',
        'BBOX_NON_FINITE',
        'mechanical',
        partId,
        `mechanical.bbox must be 3 finite numbers, got ${JSON.stringify(bbox)}`,
        'mechanical.bbox',
      );
    } else {
      if (bbox.some((n) => n <= 0)) {
        add(
          'error',
          'BBOX_NON_POSITIVE',
          'mechanical',
          partId,
          `mechanical.bbox dimensions must be positive, got [${bbox.join(', ')}]`,
          'mechanical.bbox',
        );
      } else if (bbox.some((n) => n < budgets.minBboxMm || n > budgets.maxBboxMm)) {
        add(
          'warning',
          'BBOX_OUT_OF_RANGE',
          'budget',
          partId,
          `mechanical.bbox [${bbox.join(', ')}] mm outside [${budgets.minBboxMm}, ${budgets.maxBboxMm}] mm`,
          'mechanical.bbox',
        );
      }
    }

    if (part.mechanical.massGrams === undefined) {
      if (requireMassGrams) {
        add('warning', 'MASS_MISSING', 'mechanical', partId, 'mechanical.massGrams is missing', 'mechanical.massGrams');
      }
    } else if (!isPositiveFinite(part.mechanical.massGrams)) {
      add(
        'error',
        'MASS_INVALID',
        'mechanical',
        partId,
        `mechanical.massGrams must be a positive finite number, got ${part.mechanical.massGrams}`,
        'mechanical.massGrams',
      );
    } else if (part.mechanical.massGrams > budgets.maxMassGrams) {
      add(
        'warning',
        'MASS_OUT_OF_RANGE',
        'budget',
        partId,
        `mechanical.massGrams (${part.mechanical.massGrams}g) exceeds budget (${budgets.maxMassGrams}g)`,
        'mechanical.massGrams',
      );
    }

    const frameIds = new Set<string>();
    for (const frame of part.mechanical.frames ?? []) {
      if (frameIds.has(frame.id)) {
        add('error', 'FRAME_DUPLICATE_ID', 'mechanical', partId, `Duplicate mechanical frame id "${frame.id}"`, 'mechanical.frames');
      }
      frameIds.add(frame.id);
      if (hasVec3NonFinite(frame.position)) {
        add('error', 'FRAME_POSITION_INVALID', 'mechanical', partId, `Frame "${frame.id}" has non-finite position`, 'mechanical.frames');
      }
    }

    for (const hole of part.mechanical.mountingHoles ?? []) {
      if (!isFiniteNumber(hole.x) || !isFiniteNumber(hole.y) || !isPositiveFinite(hole.diameterMm)) {
        add(
          'error',
          'MOUNTING_HOLE_INVALID',
          'mechanical',
          partId,
          `Invalid mounting hole ${hole.id ?? ''}: x=${hole.x}, y=${hole.y}, diameterMm=${hole.diameterMm}`,
          'mechanical.mountingHoles',
        );
      }
    }

    for (const ko of part.mechanical.keepOut ?? []) {
      if (
        !isPositiveFinite(ko.widthMm) ||
        !isPositiveFinite(ko.depthMm) ||
        (ko.heightMm !== undefined && !isPositiveFinite(ko.heightMm))
      ) {
        add(
          'error',
          'KEEPOUT_INVALID',
          'mechanical',
          partId,
          `Invalid keepOut volume "${ko.kind}": ${ko.widthMm}x${ko.depthMm}x${ko.heightMm ?? 'n/a'}`,
          'mechanical.keepOut',
        );
      }
    }

    // 4. Model path & asset naming conventions
    const model = part.mechanical.model;
    if (!model) {
      if (requireModelPath) {
        add('error', 'MODEL_PATH_MISSING', 'asset', partId, 'mechanical.model is required', 'mechanical.model');
      }
    } else {
      const m = MODEL_PATH_RE.exec(model);
      if (!m) {
        add(
          'error',
          'MODEL_PATH_INVALID',
          'asset',
          partId,
          `mechanical.model "${model}" must match "models/<part-id>.glb" (lowercase kebab-case, no leading slash or traversal)`,
          'mechanical.model',
        );
      } else if (m[1] !== part.id) {
        add(
          requireIdMatchesModel ? 'error' : 'warning',
          'MODEL_PATH_ID_MISMATCH',
          'asset',
          partId,
          `mechanical.model stem "${m[1]}" does not match part id "${part.id}"`,
          'mechanical.model',
        );
      }
    }

    // 5. Electrical & pin sanity
    if (part.electrical.typicalCurrentMa !== undefined) {
      if (!isNonNegativeFinite(part.electrical.typicalCurrentMa)) {
        add(
          'error',
          'TYPICAL_CURRENT_INVALID',
          'electrical',
          partId,
          `electrical.typicalCurrentMa must be finite and >= 0, got ${part.electrical.typicalCurrentMa}`,
          'electrical.typicalCurrentMa',
        );
      } else if (part.electrical.typicalCurrentMa > budgets.maxCurrentMa) {
        add(
          'warning',
          'TYPICAL_CURRENT_HIGH',
          'budget',
          partId,
          `electrical.typicalCurrentMa (${part.electrical.typicalCurrentMa} mA) exceeds ${budgets.maxCurrentMa} mA budget`,
          'electrical.typicalCurrentMa',
        );
      }
    }

    const pins: Pin[] = Array.isArray(part.electrical.pins) ? part.electrical.pins : [];
    totalPins += pins.length;
    const seenPinIds = new Set<string>();
    const pinAliasOwner = new Map<string, string>();
    let i2cSdaCount = 0;
    let i2cSclCount = 0;
    let spiCount = 0;
    let uartTxCount = 0;
    let uartRxCount = 0;
    let motorOutCount = 0;
    let powerPinCount = 0;
    let groundPinCount = 0;

    for (let pIdx = 0; pIdx < pins.length; pIdx++) {
      const pin = pins[pIdx];
      const pinPath = `electrical.pins[${pIdx}]`;

      if (!pin.id || pin.id.trim() !== pin.id) {
        add('error', 'PIN_ID_INVALID', 'identity', partId, `Pin id "${pin.id}" must be non-empty without surrounding whitespace`, pinPath);
      }
      if (seenPinIds.has(pin.id)) {
        add('error', 'DUPLICATE_PIN_ID', 'identity', partId, `Duplicate pin id "${pin.id}"`, pinPath);
      } else {
        seenPinIds.add(pin.id);
      }

      const normId = pin.id.toLowerCase();
      if (pinAliasOwner.has(normId) && pinAliasOwner.get(normId) !== pin.id) {
        add(
          'error',
          'PIN_ALIAS_COLLISION',
          'identity',
          partId,
          `Pin id "${pin.id}" collides (case-insensitive) with alias/id on pin "${pinAliasOwner.get(normId)}"`,
          pinPath,
        );
      } else {
        pinAliasOwner.set(normId, pin.id);
      }

      const localAliases = new Set<string>();
      for (const alias of pin.aliases ?? []) {
        const normAlias = alias.toLowerCase();
        if (normAlias === normId || localAliases.has(normAlias)) {
          add(
            'warning',
            'PIN_ALIAS_REDUNDANT',
            'identity',
            partId,
            `Pin "${pin.id}" has redundant alias "${alias}"`,
            `${pinPath}.aliases`,
          );
          continue;
        }
        localAliases.add(normAlias);
        const owner = pinAliasOwner.get(normAlias);
        if (owner && owner !== pin.id) {
          add(
            'error',
            'PIN_ALIAS_COLLISION',
            'identity',
            partId,
            `Pin alias "${alias}" on "${pin.id}" collides with pin "${owner}"`,
            `${pinPath}.aliases`,
          );
        } else {
          pinAliasOwner.set(normAlias, pin.id);
        }
      }

      if (hasVec3NonFinite(pin.position)) {
        add('error', 'PIN_POSITION_INVALID', 'electrical', partId, `Pin "${pin.id}" has non-finite position`, `${pinPath}.position`);
      }
      if (hasVec3NonFinite(pin.normal)) {
        add('error', 'PIN_NORMAL_INVALID', 'electrical', partId, `Pin "${pin.id}" has non-finite normal`, `${pinPath}.normal`);
      } else {
        const nLen = Math.hypot(pin.normal[0], pin.normal[1], pin.normal[2]);
        if (nLen === 0) {
          add('warning', 'PIN_NORMAL_ZERO', 'mechanical', partId, `Pin "${pin.id}" has zero-length normal vector`, `${pinPath}.normal`);
        }
      }

      if (!isNonNegativeFinite(pin.voltageDomain)) {
        add(
          'error',
          'PIN_VOLTAGE_INVALID',
          'electrical',
          partId,
          `Pin "${pin.id}" voltageDomain must be finite and >= 0, got ${pin.voltageDomain}`,
          `${pinPath}.voltageDomain`,
        );
      } else if (pin.voltageDomain > budgets.maxVoltageV) {
        add(
          'warning',
          'PIN_VOLTAGE_HIGH',
          'budget',
          partId,
          `Pin "${pin.id}" voltageDomain (${pin.voltageDomain}V) exceeds ${budgets.maxVoltageV}V safety budget`,
          `${pinPath}.voltageDomain`,
        );
      }

      if (pin.maxCurrentMa !== undefined) {
        if (!isNonNegativeFinite(pin.maxCurrentMa)) {
          add(
            'error',
            'PIN_CURRENT_INVALID',
            'electrical',
            partId,
            `Pin "${pin.id}" maxCurrentMa must be finite and >= 0, got ${pin.maxCurrentMa}`,
            `${pinPath}.maxCurrentMa`,
          );
        } else if (pin.maxCurrentMa > budgets.maxCurrentMa) {
          add(
            'warning',
            'PIN_CURRENT_HIGH',
            'budget',
            partId,
            `Pin "${pin.id}" maxCurrentMa (${pin.maxCurrentMa} mA) exceeds ${budgets.maxCurrentMa} mA budget`,
            `${pinPath}.maxCurrentMa`,
          );
        }
      }

      // Role sanity checks
      if (pin.role === 'ground') {
        groundPinCount++;
        if (pin.voltageDomain !== 0) {
          add(
            'error',
            'GROUND_NONZERO_VOLTAGE',
            'electrical',
            partId,
            `Ground pin "${pin.id}" must have voltageDomain 0, got ${pin.voltageDomain}`,
            `${pinPath}.voltageDomain`,
          );
        }
        if (pin.direction !== 'power') {
          add(
            'warning',
            'GROUND_PIN_DIRECTION',
            'electrical',
            partId,
            `Ground pin "${pin.id}" has unexpected direction "${pin.direction}" (expected "power")`,
            `${pinPath}.direction`,
          );
        }
      } else if (pin.role === 'power') {
        powerPinCount++;
        if (pin.direction !== 'power') {
          add(
            'error',
            'POWER_PIN_DIRECTION',
            'electrical',
            partId,
            `Power pin "${pin.id}" must have direction "power", got "${pin.direction}"`,
            `${pinPath}.direction`,
          );
        }
        if (isFiniteNumber(pin.voltageDomain) && pin.voltageDomain <= 0) {
          add(
            'error',
            'POWER_PIN_ZERO_VOLTAGE',
            'electrical',
            partId,
            `Power pin "${pin.id}" must have voltageDomain > 0, got ${pin.voltageDomain}`,
            `${pinPath}.voltageDomain`,
          );
        }
      } else if (pin.role === 'i2c_sda') {
        i2cSdaCount++;
      } else if (pin.role === 'i2c_scl') {
        i2cSclCount++;
      } else if (pin.role === 'spi') {
        spiCount++;
      } else if (pin.role === 'uart_tx') {
        uartTxCount++;
      } else if (pin.role === 'uart_rx') {
        uartRxCount++;
      } else if (pin.role === 'motor_out') {
        motorOutCount++;
      }
    }

    // 6. Bus pin-count sanity (I2C, UART, SPI)
    if (i2cSdaCount !== i2cSclCount) {
      add(
        'error',
        'I2C_PIN_PAIR_MISMATCH',
        'bus',
        partId,
        `I2C bus pin count mismatch: ${i2cSdaCount} i2c_sda vs ${i2cSclCount} i2c_scl`,
        'electrical.pins',
      );
    }
    if (uartTxCount !== uartRxCount) {
      add(
        'error',
        'UART_PIN_PAIR_MISMATCH',
        'bus',
        partId,
        `UART bus pin count mismatch: ${uartTxCount} uart_tx vs ${uartRxCount} uart_rx`,
        'electrical.pins',
      );
    }
    if (spiCount > 0 && spiCount < 3 && i2cSdaCount === 0 && i2cSclCount === 0) {
      add(
        'error',
        'SPI_PIN_COUNT_LOW',
        'bus',
        partId,
        `SPI-only part has only ${spiCount} spi pin(s); expected at least 3 (MOSI/SCK/CS)`,
        'electrical.pins',
      );
    }

    // 7. Behavioral checks: power_source polarity & bounds
    const behavioral = part.behavioral;
    const params = (behavioral?.params ?? {}) as Record<string, unknown>;

    if (behavioral?.kind === 'power_source') {
      const posPins = pins.filter((p) => p.role === 'power');
      const negPins = pins.filter((p) => p.role === 'ground');
      if (posPins.length === 0) {
        add('error', 'POWER_SOURCE_MISSING_POSITIVE', 'power', partId, 'Power source has no positive (role="power") pin', 'electrical.pins');
      }
      if (negPins.length === 0) {
        add('error', 'POWER_SOURCE_MISSING_NEGATIVE', 'power', partId, 'Power source has no negative (role="ground") pin', 'electrical.pins');
      }
      for (const p of posPins) {
        if (NEGATIVE_NAME_RE.test(p.id)) {
          add(
            'error',
            'POWER_SOURCE_POLARITY_CONFLICT',
            'power',
            partId,
            `Positive power pin "${p.id}" has negative/ground naming`,
            'electrical.pins',
          );
        }
      }
      for (const p of negPins) {
        if (POSITIVE_NAME_RE.test(p.id)) {
          add(
            'error',
            'POWER_SOURCE_POLARITY_CONFLICT',
            'power',
            partId,
            `Ground pin "${p.id}" has positive supply naming`,
            'electrical.pins',
          );
        }
      }

      const vocV = readNumParam(params, 'vocV');
      const nominalV = readNumParam(params, 'nominalV');
      const rintOhm = readNumParam(params, 'rintOhm');
      const maxDischargeA = readNumParam(params, 'maxDischargeA');
      const capacityMah = readNumParam(params, 'capacityMah');

      if (!isPositiveFinite(vocV)) {
        add('error', 'POWER_SOURCE_VOC_INVALID', 'power', partId, `Power source requires positive finite vocV, got ${vocV}`, 'behavioral.params.vocV');
      }
      if (nominalV !== undefined) {
        if (!isPositiveFinite(nominalV)) {
          add('error', 'POWER_SOURCE_NOMINAL_V_INVALID', 'power', partId, `nominalV must be positive finite, got ${nominalV}`, 'behavioral.params.nominalV');
        } else if (isPositiveFinite(vocV) && nominalV > vocV * 1.05) {
          add(
            'error',
            'POWER_SOURCE_VOLTAGE_COHERENCE',
            'power',
            partId,
            `nominalV (${nominalV}V) cannot exceed open-circuit vocV (${vocV}V)`,
            'behavioral.params',
          );
        }
      }
      if (rintOhm !== undefined) {
        if (!isNonNegativeFinite(rintOhm)) {
          add('error', 'POWER_SOURCE_RINT_INVALID', 'power', partId, `rintOhm must be finite >= 0, got ${rintOhm}`, 'behavioral.params.rintOhm');
        } else if (rintOhm > 20) {
          add('warning', 'POWER_SOURCE_RINT_HIGH', 'power', partId, `rintOhm (${rintOhm} ohm) is unusually high`, 'behavioral.params.rintOhm');
        }
      }
      if (maxDischargeA !== undefined) {
        if (!isPositiveFinite(maxDischargeA)) {
          add('error', 'POWER_SOURCE_CURRENT_INVALID', 'power', partId, `maxDischargeA must be positive finite, got ${maxDischargeA}`, 'behavioral.params.maxDischargeA');
        } else if (maxDischargeA > 50) {
          add('warning', 'POWER_SOURCE_CURRENT_HIGH', 'budget', partId, `maxDischargeA (${maxDischargeA} A) exceeds 50 A bound`, 'behavioral.params.maxDischargeA');
        }
      }
      if (capacityMah !== undefined && !isNonNegativeFinite(capacityMah)) {
        add('error', 'POWER_SOURCE_CAPACITY_INVALID', 'power', partId, `capacityMah must be finite >= 0, got ${capacityMah}`, 'behavioral.params.capacityMah');
      }

      if (isPositiveFinite(vocV)) {
        for (const p of posPins) {
          if (isPositiveFinite(p.voltageDomain)) {
            const matchesVoc = Math.abs(p.voltageDomain - vocV) / vocV <= 0.25;
            const matchesNom = isPositiveFinite(nominalV)
              ? Math.abs(p.voltageDomain - nominalV) / nominalV <= 0.25
              : false;
            if (!matchesVoc && !matchesNom) {
              add(
                'warning',
                'POWER_SOURCE_PIN_VOLTAGE_DRIFT',
                'power',
                partId,
                `Positive pin "${p.id}" voltageDomain (${p.voltageDomain}V) differs from vocV=${vocV}V / nominalV=${nominalV ?? 'n/a'}V`,
                'electrical.pins',
              );
            }
          }
        }
      }
    }

    // 8. Motor & driver parameter coherence
    if (behavioral?.kind === 'servo') {
      const minPulseUs = readNumParam(params, 'minPulseUs');
      const maxPulseUs = readNumParam(params, 'maxPulseUs');
      const angleRangeDeg = readNumParam(params, 'angleRangeDeg');
      const nominalV = readNumParam(params, 'nominalV');
      const stallCurrentA = readNumParam(params, 'stallCurrentA');
      const noLoadCurrentA = readNumParam(params, 'noLoadCurrentA');

      if (!isPositiveFinite(minPulseUs) || !isPositiveFinite(maxPulseUs) || minPulseUs >= maxPulseUs) {
        add(
          'error',
          'SERVO_PULSE_RANGE_INVALID',
          'motor_driver',
          partId,
          `Servo pulse range invalid: minPulseUs=${minPulseUs}, maxPulseUs=${maxPulseUs}`,
          'behavioral.params',
        );
      }
      if (angleRangeDeg !== undefined && (!isPositiveFinite(angleRangeDeg) || angleRangeDeg > 3600)) {
        add('error', 'SERVO_ANGLE_RANGE_INVALID', 'motor_driver', partId, `Servo angleRangeDeg invalid: ${angleRangeDeg}`, 'behavioral.params.angleRangeDeg');
      }
      if (nominalV !== undefined && !isPositiveFinite(nominalV)) {
        add('error', 'MOTOR_VOLTAGE_INVALID', 'motor_driver', partId, `Servo nominalV must be > 0, got ${nominalV}`, 'behavioral.params.nominalV');
      }
      if (stallCurrentA !== undefined && !isPositiveFinite(stallCurrentA)) {
        add('error', 'MOTOR_CURRENT_INVALID', 'motor_driver', partId, `Servo stallCurrentA must be > 0, got ${stallCurrentA}`, 'behavioral.params.stallCurrentA');
      }
      if (
        noLoadCurrentA !== undefined &&
        (!isNonNegativeFinite(noLoadCurrentA) ||
          (isPositiveFinite(stallCurrentA) && noLoadCurrentA >= stallCurrentA))
      ) {
        add(
          'error',
          'MOTOR_CURRENT_COHERENCE',
          'motor_driver',
          partId,
          `Servo noLoadCurrentA (${noLoadCurrentA}A) must be >= 0 and < stallCurrentA (${stallCurrentA}A)`,
          'behavioral.params',
        );
      }
    } else if (behavioral?.kind === 'dc_motor' || behavioral?.kind === 'pump') {
      const nominalV = readNumParam(params, 'nominalV');
      const resistanceOhm = readNumParam(params, 'resistanceOhm');
      const stallCurrentA = readNumParam(params, 'stallCurrentA');
      const noLoadCurrentA = readNumParam(params, 'noLoadCurrentA');

      if (!isPositiveFinite(nominalV)) {
        add('error', 'MOTOR_VOLTAGE_INVALID', 'motor_driver', partId, `${behavioral.kind} nominalV must be > 0, got ${nominalV}`, 'behavioral.params.nominalV');
      }
      if (resistanceOhm !== undefined && !isPositiveFinite(resistanceOhm)) {
        add('error', 'MOTOR_RESISTANCE_INVALID', 'motor_driver', partId, `${behavioral.kind} resistanceOhm must be > 0, got ${resistanceOhm}`, 'behavioral.params.resistanceOhm');
      }
      if (stallCurrentA !== undefined && !isPositiveFinite(stallCurrentA)) {
        add('error', 'MOTOR_CURRENT_INVALID', 'motor_driver', partId, `${behavioral.kind} stallCurrentA must be > 0, got ${stallCurrentA}`, 'behavioral.params.stallCurrentA');
      }
      if (
        noLoadCurrentA !== undefined &&
        (!isNonNegativeFinite(noLoadCurrentA) ||
          (isPositiveFinite(stallCurrentA) && noLoadCurrentA >= stallCurrentA))
      ) {
        add(
          'error',
          'MOTOR_CURRENT_COHERENCE',
          'motor_driver',
          partId,
          `${behavioral.kind} noLoadCurrentA (${noLoadCurrentA}A) must be >= 0 and < stallCurrentA (${stallCurrentA}A)`,
          'behavioral.params',
        );
      }
      if (isPositiveFinite(nominalV) && isPositiveFinite(resistanceOhm) && isPositiveFinite(stallCurrentA)) {
        const expectedStallA = nominalV / resistanceOhm;
        const relErr = Math.abs(expectedStallA - stallCurrentA) / stallCurrentA;
        if (relErr > 0.3) {
          add(
            'warning',
            'MOTOR_OHM_LAW_MISMATCH',
            'motor_driver',
            partId,
            `${behavioral.kind} V/R=${expectedStallA.toFixed(2)}A disagrees with stallCurrentA=${stallCurrentA}A by ${(relErr * 100).toFixed(0)}%`,
            'behavioral.params',
          );
        }
      }
    } else if (behavioral?.kind === 'stepper') {
      const stepAngleDeg = readNumParam(params, 'stepAngleDeg');
      const nominalV = readNumParam(params, 'nominalV');
      const phaseCurrentA = readNumParam(params, 'phaseCurrentA');
      const phaseCurrentMa = readNumParam(params, 'phaseCurrentMa');
      if (!isPositiveFinite(stepAngleDeg) || stepAngleDeg > 90) {
        add('error', 'STEPPER_ANGLE_INVALID', 'motor_driver', partId, `Stepper stepAngleDeg must be in (0, 90], got ${stepAngleDeg}`, 'behavioral.params.stepAngleDeg');
      }
      if (!isPositiveFinite(nominalV)) {
        add('error', 'MOTOR_VOLTAGE_INVALID', 'motor_driver', partId, `Stepper nominalV must be > 0, got ${nominalV}`, 'behavioral.params.nominalV');
      }
      const hasValidCurrent = isPositiveFinite(phaseCurrentA) || isPositiveFinite(phaseCurrentMa);
      if (!hasValidCurrent) {
        add('error', 'MOTOR_CURRENT_INVALID', 'motor_driver', partId, 'Stepper requires positive phaseCurrentA or phaseCurrentMa', 'behavioral.params');
      }
    } else if (behavioral?.kind === 'solenoid') {
      const nominalV = readNumParam(params, 'nominalV');
      const currentA = readNumParam(params, 'currentA');
      if (!isPositiveFinite(nominalV)) {
        add('error', 'MOTOR_VOLTAGE_INVALID', 'motor_driver', partId, `Solenoid nominalV must be > 0, got ${nominalV}`, 'behavioral.params.nominalV');
      }
      if (!isPositiveFinite(currentA)) {
        add('error', 'MOTOR_CURRENT_INVALID', 'motor_driver', partId, `Solenoid currentA must be > 0, got ${currentA}`, 'behavioral.params.currentA');
      }
    } else if (behavioral?.kind === 'motor_driver') {
      const maxCurrentA = readNumParam(params, 'maxCurrentA');
      const dropV = readNumParam(params, 'dropV');
      const logicVoltage = readNumParam(params, 'logicVoltage');
      if (!isPositiveFinite(maxCurrentA)) {
        add('error', 'DRIVER_CURRENT_INVALID', 'motor_driver', partId, `Motor driver maxCurrentA must be > 0, got ${maxCurrentA}`, 'behavioral.params.maxCurrentA');
      }
      if (dropV !== undefined && !isNonNegativeFinite(dropV)) {
        add('error', 'DRIVER_DROP_V_INVALID', 'motor_driver', partId, `Motor driver dropV must be >= 0, got ${dropV}`, 'behavioral.params.dropV');
      }
      if (logicVoltage !== undefined && !isPositiveFinite(logicVoltage)) {
        add('error', 'DRIVER_LOGIC_V_INVALID', 'motor_driver', partId, `Motor driver logicVoltage must be > 0, got ${logicVoltage}`, 'behavioral.params.logicVoltage');
      }
      const driverType = typeof params.type === 'string' ? params.type.toLowerCase() : '';
      if (driverType === 'pca9685') {
        if (i2cSdaCount === 0 || i2cSclCount === 0) {
          add('error', 'DRIVER_MISSING_I2C', 'motor_driver', partId, 'PCA9685 servo driver must expose i2c_sda and i2c_scl pins', 'electrical.pins');
        }
      } else if (motorOutCount === 0) {
        add('error', 'DRIVER_MISSING_MOTOR_OUT', 'motor_driver', partId, 'Motor driver has no role="motor_out" pins', 'electrical.pins');
      }
      if (powerPinCount === 0 || groundPinCount === 0) {
        add('error', 'DRIVER_MISSING_SUPPLY', 'motor_driver', partId, 'Motor driver must have both power and ground pins', 'electrical.pins');
      }
    }

    // 9. Board rules coherence
    const rules = part.electrical.boardRules;
    if (part.category === 'board' && !rules) {
      add('error', 'BOARD_MISSING_RULES', 'board_rules', partId, 'Board part is missing electrical.boardRules', 'electrical.boardRules');
    }
    if (rules) {
      boards++;
      if (rules.boardId !== part.id) {
        add('error', 'BOARD_ID_MISMATCH', 'board_rules', partId, `boardRules.boardId "${rules.boardId}" does not match part id "${part.id}"`, 'electrical.boardRules.boardId');
      }
      if (!isPositiveFinite(rules.logicVoltage) || !isPositiveFinite(rules.brownoutV) || rules.brownoutV >= rules.logicVoltage) {
        add(
          'error',
          'BOARD_VOLTAGE_COHERENCE',
          'board_rules',
          partId,
          `Invalid board voltages: logicVoltage=${rules.logicVoltage}V, brownoutV=${rules.brownoutV}V (expected 0 < brownoutV < logicVoltage)`,
          'electrical.boardRules',
        );
      }
      if (
        !isPositiveFinite(rules.pinCurrentRecommendedMa) ||
        !isPositiveFinite(rules.pinCurrentAbsoluteMa) ||
        !isPositiveFinite(rules.chipTotalMa) ||
        rules.pinCurrentAbsoluteMa < rules.pinCurrentRecommendedMa ||
        rules.chipTotalMa < rules.pinCurrentAbsoluteMa
      ) {
        add(
          'error',
          'BOARD_CURRENT_COHERENCE',
          'board_rules',
          partId,
          `Invalid board current limits: rec=${rules.pinCurrentRecommendedMa}, abs=${rules.pinCurrentAbsoluteMa}, total=${rules.chipTotalMa}`,
          'electrical.boardRules',
        );
      }

      const busRefs: Array<[string, string]> = [
        ['i2c.sda', rules.i2c.sda],
        ['i2c.scl', rules.i2c.scl],
        ['spi.mosi', rules.spi.mosi],
        ['spi.miso', rules.spi.miso],
        ['spi.sck', rules.spi.sck],
        ['spi.ss', rules.spi.ss],
        ['uart.tx', rules.uart.tx],
        ['uart.rx', rules.uart.rx],
      ];
      for (const [label, pinRef] of busRefs) {
        if (!pinAliasOwner.has(pinRef.toLowerCase())) {
          add(
            'error',
            'BOARD_BUS_PIN_MISSING',
            'board_rules',
            partId,
            `boardRules.${label} references unknown pin "${pinRef}"`,
            `electrical.boardRules.${label}`,
          );
        }
      }

      if (!rules.rails || rules.rails.length === 0) {
        add('error', 'BOARD_RAILS_EMPTY', 'board_rules', partId, 'boardRules.rails must not be empty', 'electrical.boardRules.rails');
      } else {
        for (const rail of rules.rails) {
          if (rail.maxMa !== undefined && !isPositiveFinite(rail.maxMa)) {
            add('error', 'BOARD_RAIL_INVALID', 'board_rules', partId, `Rail "${rail.id}" has invalid maxMa: ${rail.maxMa}`, 'electrical.boardRules.rails');
          }
          if (
            rail.minV !== undefined &&
            rail.maxV !== undefined &&
            (!isFiniteNumber(rail.minV) || !isFiniteNumber(rail.maxV) || rail.minV > rail.maxV)
          ) {
            add('error', 'BOARD_RAIL_INVALID', 'board_rules', partId, `Rail "${rail.id}" has invalid voltage range [${rail.minV}, ${rail.maxV}]`, 'electrical.boardRules.rails');
          }
        }
      }
    }

    // 10. Sourcing offers
    for (let oIdx = 0; oIdx < (part.sourcing.offers?.length ?? 0); oIdx++) {
      const offer = part.sourcing.offers[oIdx];
      if (!isNonNegativeFinite(offer.priceMinor)) {
        add(
          'error',
          'OFFER_PRICE_INVALID',
          'sourcing',
          partId,
          `Offer ${oIdx} has invalid priceMinor: ${offer.priceMinor}`,
          `sourcing.offers[${oIdx}].priceMinor`,
        );
      }
      if (!offer.sku || offer.sku.trim().length === 0) {
        add('warning', 'OFFER_SKU_EMPTY', 'sourcing', partId, `Offer ${oIdx} has empty SKU`, `sourcing.offers[${oIdx}].sku`);
      }
    }
  }

  // Aggregate summary
  const byCategory: Record<string, { errors: number; warnings: number }> = {};
  let errorCount = 0;
  let warningCount = 0;
  for (const d of diagnostics) {
    if (!byCategory[d.category]) byCategory[d.category] = { errors: 0, warnings: 0 };
    if (d.severity === 'error') {
      errorCount++;
      byCategory[d.category].errors++;
    } else {
      warningCount++;
      byCategory[d.category].warnings++;
    }
  }

  return {
    ok: errorCount === 0,
    validatorVersion: STRICT_VALIDATOR_VERSION,
    summary: {
      totalParts: parts.length,
      validParts: seenPartIds.size - [...partsWithErrors].filter((id) => seenPartIds.has(id)).length,
      boards,
      totalPins,
      errorCount,
      warningCount,
      byCategory,
    },
    diagnostics,
  };
}
