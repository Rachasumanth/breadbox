import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

/** Decoded + normalized STL mesh ready for Three.js rendering. */
export interface DecodedStlMesh {
  /** Geometry centered at the origin, oriented Y-up (CAD Z-up rotated -90° about X). */
  geometry: THREE.BufferGeometry;
  /** Bounding sphere radius of the centered geometry. */
  radius: number;
  /** Bounding box size (after orientation normalization). */
  size: THREE.Vector3;
  /** Number of triangles in the mesh. */
  triangles: number;
}

const STL_HEADER_BYTES = 80;
const STL_COUNT_BYTES = 4;
const STL_TRIANGLE_BYTES = 50;

/** Stable cache key for a base64 STL payload (length + sampled FNV-1a hash). */
export function stlCacheKey(stlBase64: string): string {
  const len = stlBase64.length;
  let hash = 0x811c9dc5;
  const mix = (start: number, end: number, step = 1) => {
    for (let i = start; i < end; i += step) {
      hash ^= stlBase64.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  };
  if (len <= 16384) {
    mix(0, len);
  } else {
    mix(0, 4096);
    const mid = (len >> 1) - 2048;
    mix(mid, mid + 4096);
    mix(len - 4096, len);
    mix(0, len, Math.max(1, Math.floor(len / 1024)));
  }
  return `${len.toString(36)}_${(hash >>> 0).toString(36)}`;
}

function base64ToBytes(input: string): Uint8Array | null {
  const cleaned = input.trim().replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  try {
    const bin = atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** True when the byte buffer looks like a binary STL (header + count + 50 bytes/triangle). */
export function looksLikeBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength < STL_HEADER_BYTES + STL_COUNT_BYTES) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(STL_HEADER_BYTES, true);
  if (count === 0 || count > 10_000_000) return false;
  const expected = STL_HEADER_BYTES + STL_COUNT_BYTES + count * STL_TRIANGLE_BYTES;
  // Exact match is the spec; allow a few trailing bytes emitted by some exporters.
  return expected === bytes.byteLength || (bytes.byteLength > expected && bytes.byteLength - expected <= 16);
}

/** Minimal ASCII STL parser (fallback for files without `solid`/`endsolid` wrappers). */
function parseAsciiStlFallback(text: string): THREE.BufferGeometry | null {
  const vertexRe =
    /vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  const verts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = vertexRe.exec(text)) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const z = Number(m[3]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) verts.push(x, y, z);
  }
  const triangles = Math.floor(verts.length / 9);
  if (triangles <= 0) return null;
  const positions = new Float32Array(triangles * 9);
  positions.set(verts.slice(0, triangles * 9));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function parseStlBytes(bytes: Uint8Array): THREE.BufferGeometry | null {
  const loader = new STLLoader();
  if (looksLikeBinaryStl(bytes)) {
    // Slice to the exact binary length so exporters that append trailing bytes still parse.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(STL_HEADER_BYTES, true);
    const exactLen = STL_HEADER_BYTES + STL_COUNT_BYTES + count * STL_TRIANGLE_BYTES;
    const slice = bytes.subarray(0, Math.min(exactLen, bytes.byteLength));
    try {
      const buf = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
      const g = loader.parse(buf);
      if (g && g.getAttribute('position') && g.getAttribute('position').count >= 3) return g;
      g?.dispose();
    } catch {
      /* fall through to generic parsing */
    }
  }
  // STLLoader auto-detects binary vs ASCII from an ArrayBuffer.
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const g = loader.parse(buf);
    if (g && g.getAttribute('position') && g.getAttribute('position').count >= 3) return g;
    g?.dispose();
  } catch {
    /* fall through to ASCII text parsing */
  }
  // ASCII fallback: STLLoader's ASCII parser needs `solid ... endsolid`; some exports omit it.
  try {
    const text = new TextDecoder().decode(bytes);
    const g = loader.parse(text);
    if (g && g.getAttribute('position') && g.getAttribute('position').count >= 3) return g;
    g?.dispose();
  } catch {
    /* ignore */
  }
  try {
    const text = new TextDecoder().decode(bytes);
    return parseAsciiStlFallback(text);
  } catch {
    return null;
  }
}

/**
 * Decodes a base64 STL payload (binary preferred, ASCII fallback) into a normalized
 * Three.js BufferGeometry centered at the origin and rotated to Y-up.
 */
export function decodeStlBase64(stlBase64: string): DecodedStlMesh | null {
  if (!stlBase64 || typeof stlBase64 !== 'string') return null;
  const bytes = base64ToBytes(stlBase64);
  if (!bytes || bytes.byteLength < 15) return null;

  const geometry = parseStlBytes(bytes);
  if (!geometry) return null;

  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 3) {
    geometry.dispose();
    return null;
  }
  const arr = pos.array as ArrayLike<number>;
  for (let i = 0; i < pos.count * 3; i++) {
    if (!Number.isFinite(arr[i])) {
      geometry.dispose();
      return null;
    }
  }

  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) {
    geometry.dispose();
    return null;
  }
  const rawSize = box.getSize(new THREE.Vector3());
  if (!(rawSize.x > 0) && !(rawSize.y > 0) && !(rawSize.z > 0)) {
    geometry.dispose();
    return null;
  }
  const center = box.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);
  // CAD STLs are usually Z-up; rotate so the viewer/camera can use standard Y-up.
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const radius = geometry.boundingSphere?.radius ?? rawSize.length() / 2;
  if (!Number.isFinite(radius) || radius <= 1e-6) {
    geometry.dispose();
    return null;
  }
  const size = geometry.boundingBox ? geometry.boundingBox.getSize(new THREE.Vector3()) : rawSize;
  return {
    geometry,
    radius,
    size,
    triangles: Math.floor(pos.count / 3),
  };
}

/** Camera distance that fits a sphere of `radius` inside a perspective camera's vertical FOV. */
export function fitCameraDistance(radius: number, fovDeg: number, margin = 1.12): number {
  const vFov = THREE.MathUtils.degToRad(fovDeg);
  const dist = radius / Math.sin(vFov / 2);
  return dist * margin;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Camera distance that tightly fits a centered bounding box (`size`) for a camera
 * looking at the origin from `viewDir`, respecting both vertical FOV and aspect ratio.
 */
export function fitCameraDistanceForBox(
  size: THREE.Vector3,
  viewDir: THREE.Vector3,
  fovDeg: number,
  aspect: number,
  margin = 1.08,
): number {
  const dir = viewDir.clone().normalize();
  const forward = dir.clone().negate();
  let right = new THREE.Vector3().crossVectors(forward, WORLD_UP);
  if (right.lengthSq() < 1e-8) right = new THREE.Vector3(1, 0, 0);
  right.normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
  const tanH = tanV * Math.max(aspect, 0.01);
  const hx = Math.max(size.x, 1e-6) / 2;
  const hy = Math.max(size.y, 1e-6) / 2;
  const hz = Math.max(size.z, 1e-6) / 2;
  let dist = 0;
  const corner = new THREE.Vector3();
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        corner.set(sx * hx, sy * hy, sz * hz);
        const along = corner.dot(dir);
        const x = Math.abs(corner.dot(right));
        const y = Math.abs(corner.dot(up));
        dist = Math.max(dist, along + x / tanH, along + y / tanV);
      }
    }
  }
  // Never let the camera sit inside the mesh's bounding sphere.
  const radius = size.length() / 2;
  return Math.max(dist, radius) * margin;
}
