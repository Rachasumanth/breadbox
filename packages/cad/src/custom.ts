// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Spec types + validation for custom parametric CAD models built from
 * primitives with boolean operations. Geometry is constructed in
 * `manifoldEngine.ts` (manifold-3d WASM).
 */

export type CadPrimitiveType = 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus';
export type CadBooleanOperation = 'add' | 'subtract' | 'intersect';

export interface CadPrimitive {
  /** Optional human-readable label for this solid/cutout (e.g. "chassis-deck", "left-wall", "axle-hole"). */
  name?: string;
  type: CadPrimitiveType;
  /** box: [x,y,z]; cylinder/cone: [radius, height]; sphere: [radius]; torus: [majorRadius, minorRadius] */
  size: number[];
  /** Primitive center in mm (model is z-up, build plate at z=0). Default [0,0,0]. */
  position?: [number, number, number];
  /** Euler rotation in degrees XYZ about the primitive center. Default [0,0,0]. */
  rotationDeg?: [number, number, number];
  /** Boolean operation against the accumulated solid. Default 'add'. First primitive must be 'add'. */
  operation?: CadBooleanOperation;
  /** Tessellation segments for curved primitives (default 32). */
  segments?: number;
}

export interface CustomCadSpec {
  name?: string;
  primitives: CadPrimitive[];
}

export interface NormalizedPrimitive {
  name?: string;
  type: CadPrimitiveType;
  size: number[];
  position: [number, number, number];
  rotationDeg: [number, number, number];
  operation: CadBooleanOperation;
  segments: number;
}

export interface NormalizedCustomSpec {
  name: string;
  primitives: NormalizedPrimitive[];
}

const TYPES: CadPrimitiveType[] = ['box', 'cylinder', 'sphere', 'cone', 'torus'];
const OPS: CadBooleanOperation[] = ['add', 'subtract', 'intersect'];

/** Keep user-supplied geometry within predictable kernel and meshing limits. */
export const MIN_CUSTOM_PRIMITIVE_DIMENSION_MM = 0.01;
export const MAX_CUSTOM_PRIMITIVE_DIMENSION_MM = 1_000;
export const MAX_CUSTOM_PRIMITIVE_POSITION_MM = 10_000;
export const MAX_CUSTOM_PRIMITIVE_ROTATION_DEG = 3_600;
export const MAX_CUSTOM_PRIMITIVE_SEGMENTS = 128;

function vec3(
  value: unknown,
  label: string,
  fallback: [number, number, number],
  maxAbs: number,
  unit: string,
): [number, number, number] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== 3 || value.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new Error(`${label} must be an array of 3 finite numbers.`);
  }
  if (value.some((n) => Math.abs(n) > maxAbs)) {
    throw new Error(`${label} values must be within ±${maxAbs}${unit}.`);
  }
  return [value[0], value[1], value[2]];
}

/**
 * Validate and normalize a CustomCadSpec. Throws an Error with a clear,
 * user-facing message when the spec is empty or malformed.
 */
export function normalizeCustomSpec(spec: CustomCadSpec | undefined): NormalizedCustomSpec {
  if (!spec || typeof spec !== 'object') throw new Error('Custom CAD spec is missing.');
  const raw = (spec as any).primitives;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Custom CAD model needs at least one primitive.');
  if (raw.length > 40) throw new Error(`Custom CAD model supports at most 40 primitives (got ${raw.length}).`);
  const name = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim() : 'custom';
  const primitives: NormalizedPrimitive[] = raw.map((p: any, i: number) => {
    const label = `Primitive ${i + 1}`;
    if (!p || typeof p !== 'object') throw new Error(`${label} must be an object.`);
    if (!TYPES.includes(p.type)) {
      throw new Error(`${label} has unknown type "${String(p.type)}". Expected one of: ${TYPES.join(', ')}.`);
    }
    if (!Array.isArray(p.size) || p.size.length === 0 || p.size.some((n: unknown) => typeof n !== 'number' || !Number.isFinite(n) || n <= 0)) {
      throw new Error(`${label} (${p.type}) size must be an array of positive finite numbers.`);
    }
    const size = p.size.map((n: number) => n) as number[];
    const expectedLen = p.type === 'box' ? 3 : p.type === 'sphere' ? 1 : 2;
    if (size.length !== expectedLen) {
      throw new Error(`${label} (${p.type}) size must have ${expectedLen} value(s), got ${size.length}.`);
    }
    if (size.some((n: number) => n < MIN_CUSTOM_PRIMITIVE_DIMENSION_MM)) {
      throw new Error(`${label} (${p.type}) dimensions must be at least ${MIN_CUSTOM_PRIMITIVE_DIMENSION_MM} mm.`);
    }
    if (size.some((n: number) => n > MAX_CUSTOM_PRIMITIVE_DIMENSION_MM)) {
      throw new Error(`${label} (${p.type}) dimensions must not exceed ${MAX_CUSTOM_PRIMITIVE_DIMENSION_MM} mm.`);
    }
    if (p.type === 'torus' && size[0] <= size[1]) {
      throw new Error(`${label} (torus) requires majorRadius > minorRadius.`);
    }
    const operation: CadBooleanOperation = p.operation === undefined ? 'add' : p.operation;
    if (!OPS.includes(operation)) {
      throw new Error(`${label} has unknown operation "${String(p.operation)}". Expected add, subtract or intersect.`);
    }
    if (i === 0 && operation !== 'add') {
      throw new Error(`${label} must use operation "add" because it is the base solid.`);
    }
    if (p.segments !== undefined && typeof p.segments !== 'number') {
      throw new Error(`${label} segments must be a number between 6 and ${MAX_CUSTOM_PRIMITIVE_SEGMENTS}.`);
    }
    const segments = p.segments === undefined ? 32 : p.segments;
    if (!Number.isFinite(segments) || segments < 6 || segments > MAX_CUSTOM_PRIMITIVE_SEGMENTS) {
      throw new Error(`${label} segments must be a number between 6 and ${MAX_CUSTOM_PRIMITIVE_SEGMENTS}.`);
    }
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : undefined;
    return {
      ...(name ? { name } : {}),
      type: p.type,
      size,
      position: vec3(p.position, `${label} position`, [0, 0, 0], MAX_CUSTOM_PRIMITIVE_POSITION_MM, ' mm'),
      rotationDeg: vec3(p.rotationDeg, `${label} rotationDeg`, [0, 0, 0], MAX_CUSTOM_PRIMITIVE_ROTATION_DEG, ' deg'),
      operation,
      segments: Math.round(segments),
    };
  });
  return { name, primitives };
}
