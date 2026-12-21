import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { decodeStlBase64, fitCameraDistance, fitCameraDistanceForBox, looksLikeBinaryStl, stlCacheKey } from './stlMeshGeometry';

/** Build a minimal binary STL with the given triangle list (each triangle = 9 floats). */
function makeBinaryStl(triangles: number[][]): Buffer {
  const count = triangles.length;
  const buf = Buffer.alloc(84 + count * 50, 0);
  buf.write('breadbox test stl', 0, 'ascii');
  buf.writeUInt32LE(count, 80);
  triangles.forEach((tri, i) => {
    const base = 84 + i * 50;
    // normal (0, 0, 1) — deliberately unused by our normal recomputation
    buf.writeFloatLE(0, base);
    buf.writeFloatLE(0, base + 4);
    buf.writeFloatLE(1, base + 8);
    for (let v = 0; v < 3; v++) {
      buf.writeFloatLE(tri[v * 3], base + 12 + v * 12);
      buf.writeFloatLE(tri[v * 3 + 1], base + 16 + v * 12);
      buf.writeFloatLE(tri[v * 3 + 2], base + 20 + v * 12);
    }
  });
  return buf;
}

// A 10×20×30 box in CAD Z-up coordinates, centred at (5, 10, 15) so normalization must recenter it.
function boxTriangles(): number[][] {
  const x0 = 0,
    x1 = 10,
    y0 = 0,
    y1 = 20,
    z0 = 0,
    z1 = 30;
  const faces: number[][][] = [
    [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y1, z0],
    ],
    [
      [x0, y0, z0],
      [x1, y1, z0],
      [x0, y1, z0],
    ],
    [
      [x0, y0, z1],
      [x1, y1, z1],
      [x1, y0, z1],
    ],
    [
      [x0, y0, z1],
      [x0, y1, z1],
      [x1, y1, z1],
    ],
    [
      [x0, y0, z0],
      [x0, y1, z0],
      [x0, y1, z1],
    ],
    [
      [x0, y0, z0],
      [x0, y1, z1],
      [x0, y0, z1],
    ],
    [
      [x1, y0, z0],
      [x1, y0, z1],
      [x1, y1, z1],
    ],
    [
      [x1, y0, z0],
      [x1, y1, z1],
      [x1, y1, z0],
    ],
    [
      [x0, y0, z0],
      [x0, y0, z1],
      [x1, y0, z1],
    ],
    [
      [x0, y0, z0],
      [x1, y0, z1],
      [x1, y0, z0],
    ],
    [
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y1, z1],
    ],
    [
      [x0, y1, z0],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
  ];
  return faces.map((f) => f.flat());
}

const ASCII_STL = `solid box
facet normal 0 0 1
  outer loop
    vertex 0 0 0
    vertex 10 0 0
    vertex 0 10 0
  endloop
endfacet
facet normal 0 0 1
  outer loop
    vertex 10 0 0
    vertex 10 10 0
    vertex 0 10 0
  endloop
endfacet
endsolid box
`;

// ASCII STL missing `solid`/`endsolid` wrappers — exercises the custom fallback parser.
const ASCII_NO_WRAPPER = `facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 20 0 0
vertex 0 20 0
endloop
endfacet
`;

describe('decodeStlBase64', () => {
  it('decodes a binary STL into a centered Y-up mesh', () => {
    const b64 = makeBinaryStl(boxTriangles()).toString('base64');
    const mesh = decodeStlBase64(b64);
    expect(mesh).not.toBeNull();
    expect(mesh!.triangles).toBe(12);
    expect(mesh!.radius).toBeGreaterThan(0);
    // CAD Z-up 30mm tall → viewer Y-up 30mm tall, 20mm deep, 10mm wide.
    expect(mesh!.size.x).toBeCloseTo(10, 3);
    expect(mesh!.size.y).toBeCloseTo(30, 3);
    expect(mesh!.size.z).toBeCloseTo(20, 3);
    // Geometry is recentered at the origin.
    const box = mesh!.geometry.boundingBox!;
    expect(box.min.x).toBeCloseTo(-5, 3);
    expect(box.max.x).toBeCloseTo(5, 3);
    expect(box.min.y).toBeCloseTo(-15, 3);
    expect(box.max.y).toBeCloseTo(15, 3);
    expect(box.min.z).toBeCloseTo(-10, 3);
    expect(box.max.z).toBeCloseTo(10, 3);
    mesh!.geometry.dispose();
  });

  it('accepts data-URL prefixed and whitespace-wrapped base64', () => {
    const b64 = makeBinaryStl(boxTriangles()).toString('base64');
    const wrapped = `data:model/stl;base64,${b64.slice(0, 40)}\n${b64.slice(40)}`;
    const mesh = decodeStlBase64(wrapped);
    expect(mesh).not.toBeNull();
    expect(mesh!.triangles).toBe(12);
    mesh!.geometry.dispose();
  });

  it('parses ASCII STL with solid/endsolid wrappers', () => {
    const mesh = decodeStlBase64(Buffer.from(ASCII_STL, 'ascii').toString('base64'));
    expect(mesh).not.toBeNull();
    expect(mesh!.triangles).toBe(2);
    expect(mesh!.radius).toBeGreaterThan(0);
    mesh!.geometry.dispose();
  });

  it('falls back to regex ASCII parsing when wrappers are missing', () => {
    const mesh = decodeStlBase64(Buffer.from(ASCII_NO_WRAPPER, 'ascii').toString('base64'));
    expect(mesh).not.toBeNull();
    expect(mesh!.triangles).toBe(1);
    mesh!.geometry.dispose();
  });

  it('returns null for empty, malformed, or degenerate payloads', () => {
    expect(decodeStlBase64('')).toBeNull();
    expect(decodeStlBase64('not-valid-base64!!!')).toBeNull();
    expect(decodeStlBase64(Buffer.from('hello world, not an stl').toString('base64'))).toBeNull();
    // Single degenerate triangle with zero area.
    const degenerate = makeBinaryStl([[0, 0, 0, 0, 0, 0, 0, 0, 0]]).toString('base64');
    expect(decodeStlBase64(degenerate)).toBeNull();
  });
});

describe('looksLikeBinaryStl', () => {
  it('detects binary STL buffers', () => {
    const bytes = new Uint8Array(makeBinaryStl(boxTriangles()));
    expect(looksLikeBinaryStl(bytes)).toBe(true);
  });

  it('rejects ASCII STL buffers', () => {
    expect(looksLikeBinaryStl(new TextEncoder().encode(ASCII_STL))).toBe(false);
  });
});

describe('stlCacheKey', () => {
  it('is deterministic and distinguishes payloads', () => {
    const a = makeBinaryStl(boxTriangles()).toString('base64');
    const b = makeBinaryStl(boxTriangles().slice(0, 2)).toString('base64');
    expect(stlCacheKey(a)).toBe(stlCacheKey(a));
    expect(stlCacheKey(a)).not.toBe(stlCacheKey(b));
  });
});

describe('fitCameraDistance', () => {
  it('fits the bounding sphere inside the vertical FOV', () => {
    const radius = 50;
    const dist = fitCameraDistance(radius, 34, 1.12);
    const halfFov = (34 * Math.PI) / 360;
    // Sphere projected radius at this distance must be smaller than the view half-height.
    expect(dist * Math.sin(halfFov)).toBeGreaterThan(radius);
    expect(dist).toBeCloseTo((radius / Math.sin(halfFov)) * 1.12, 6);
  });
});

describe('fitCameraDistanceForBox', () => {
  it('keeps every bounding-box corner inside the frustum for wide and narrow aspects', () => {
    const size = new THREE.Vector3(152, 22, 178);
    const dir = new THREE.Vector3(0.62, 0.55, 1).normalize();
    for (const aspect of [0.6, 1.0, 1.875, 3.15]) {
      const dist = fitCameraDistanceForBox(size, dir, 34, aspect, 1.05);
      const camera = new THREE.PerspectiveCamera(34, aspect, 0.001, dist * 10);
      camera.position.copy(dir).multiplyScalar(dist);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const p = new THREE.Vector3((sx * size.x) / 2, (sy * size.y) / 2, (sz * size.z) / 2);
            const ndc = p.clone().project(camera);
            expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
            expect(ndc.z).toBeLessThan(1);
            expect(ndc.z).toBeGreaterThan(-1);
          }
        }
      }
    }
  });
});
