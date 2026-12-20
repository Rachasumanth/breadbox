import * as THREE from 'three';

/**
 * Catalog-driven part meshes shared by Design Mode and Simulate Mode.
 *
 * Every builder keeps the part's local origin at the bottom-center (y = 0),
 * so callers can drop parts onto a tray/deck/wall without guessing offsets.
 * Keep this module strictly pure `three` (no `three/webgpu` imports).
 */

export type RigPartShape = 'box' | 'cylinder';

export interface RigPartVisual {
  partId?: string;
  bboxMm?: [number, number, number];
  color?: string;
  shape?: RigPartShape;
}

const MM = 0.001;

export const DEFAULT_RIG_PART_BBOX_MM: Record<string, [number, number, number]> = {
  'arduino-uno-r3': [68.6, 53.4, 15],
  'ldr-module': [32, 14, 9.2],
  'led-5mm': [4.6, 4.6, 8],
  'led-5mm-yellow': [4.2, 4.2, 7.3],
  'led-5mm-green': [4.2, 4.2, 7.3],
  'led-5mm-blue': [4.2, 4.2, 7.3],
  'resistor-220': [9.8, 3.2, 3.2],
  'piezo-buzzer': [11.6, 11.6, 9.1],
  'hc-sr04': [45, 20, 15],
  'sg90-servo': [22.2, 11.8, 31],
  'mg90s-micro-servo': [21.4, 23.6, 28.4],
  'ssd1306-oled-i2c': [27, 27, 4],
  'battery-2s-18650': [77, 41, 21],
  'lm2596-buck-converter': [43.3, 21, 11.1],
  'capacitor-470uf': [9.9, 10.3, 11.9],
};

export const DEFAULT_RIG_PART_COLOR: Record<string, string> = {
  'arduino-uno-r3': '#0e7c86',
  'ldr-module': '#7a5c2e',
  'led-5mm': '#e23b3b',
  'led-5mm-yellow': '#e6c229',
  'led-5mm-green': '#39d353',
  'led-5mm-blue': '#4479ff',
  'resistor-220': '#c9a26b',
  'piezo-buzzer': '#222222',
  'hc-sr04': '#1c4f9c',
  'sg90-servo': '#2f6fb0',
  'mg90s-micro-servo': '#1553a0',
  'ssd1306-oled-i2c': '#101820',
  'battery-2s-18650': '#2e7d32',
  'lm2596-buck-converter': '#1553a0',
  'capacitor-470uf': '#2b4a7a',
};

function inferPartId(componentId: string): string {
  const cid = componentId.toLowerCase();
  if (cid === 'uno' || cid.includes('arduino')) return 'arduino-uno-r3';
  if (cid.includes('ultrasonic') || cid.includes('sr04')) return 'hc-sr04';
  if (cid.includes('buzzer')) return 'piezo-buzzer';
  if (cid === 'ldr' || cid.includes('light_sensor')) return 'ldr-module';
  if (cid.includes('oled')) return 'ssd1306-oled-i2c';
  if (cid.includes('battery')) return 'battery-2s-18650';
  if (cid.includes('buck')) return 'lm2596-buck-converter';
  if (cid === 'cap' || cid.includes('capacitor')) return 'capacitor-470uf';
  if (cid.includes('servo')) return 'sg90-servo';
  if (cid.includes('led')) {
    if (cid.includes('yellow') || cid.includes('amber')) return 'led-5mm-yellow';
    if (cid.includes('green')) return 'led-5mm-green';
    if (cid.includes('blue')) return 'led-5mm-blue';
    if (cid.includes('status')) return 'led-5mm-blue';
    return 'led-5mm';
  }
  if (cid.includes('res')) return 'resistor-220';
  return componentId;
}

export interface ResolvedRigPartVisual {
  partId: string;
  bboxMm: [number, number, number];
  color: string;
  shape: RigPartShape;
}

export function resolveRigPartVisual(componentId: string, visual?: RigPartVisual): ResolvedRigPartVisual {
  const partId = visual?.partId?.trim() || inferPartId(componentId);
  const suppliedBbox = visual?.bboxMm;
  const bboxMm: [number, number, number] =
    suppliedBbox && suppliedBbox.length === 3 && suppliedBbox.every((n) => Number.isFinite(n) && n > 0)
      ? [suppliedBbox[0], suppliedBbox[1], suppliedBbox[2]]
      : DEFAULT_RIG_PART_BBOX_MM[partId] ?? [20, 20, 10];
  let color = visual?.color || DEFAULT_RIG_PART_COLOR[partId] || '#64748b';
  if (!visual?.color) {
    const cid = componentId.toLowerCase();
    if (cid.includes('yellow') || cid.includes('amber')) color = '#e6c229';
    else if (cid.includes('green')) color = '#39d353';
    else if (cid.includes('blue')) color = '#4479ff';
    else if (cid.includes('red')) color = '#e23b3b';
  }
  const shape: RigPartShape =
    visual?.shape ??
    (partId.startsWith('led-5mm') || partId === 'piezo-buzzer' || partId === 'capacitor-470uf'
      ? 'cylinder'
      : 'box');
  return { partId, bboxMm, color, shape };
}

function material(
  hex: string,
  opts: { roughness?: number; metalness?: number; emissive?: string; emissiveIntensity?: number; toneMapped?: boolean } = {},
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    roughness: opts.roughness ?? 0.48,
    metalness: opts.metalness ?? 0.18,
  });
  if (opts.emissive) {
    m.emissive = new THREE.Color(opts.emissive);
    m.emissiveIntensity = opts.emissiveIntensity ?? 0.25;
  }
  if (opts.toneMapped !== undefined) m.toneMapped = opts.toneMapped;
  return m;
}

function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function buildUno(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const pcbH = h * 0.22;
  const pcbMat = material(color, { roughness: 0.55, metalness: 0.12 });
  const blackMat = material('#111827', { roughness: 0.72, metalness: 0.05 });
  const metalMat = material('#cbd5e1', { roughness: 0.28, metalness: 0.86 });
  addMesh(group, new THREE.BoxGeometry(w * 0.96, pcbH, d * 0.96), pcbMat, 0, pcbH / 2, 0);
  // USB-B connector
  const usbH = h * 0.62;
  addMesh(group, new THREE.BoxGeometry(w * 0.18, usbH, d * 0.36), metalMat, -w * 0.36, pcbH + usbH / 2, 0);
  // DC barrel jack
  const jackR = Math.min(h * 0.2, d * 0.13);
  const jack = addMesh(group, new THREE.CylinderGeometry(jackR, jackR, w * 0.16, 16), blackMat, w * 0.36, pcbH + jackR, 0);
  jack.rotation.z = Math.PI / 2;
  // ATmega microcontroller
  addMesh(group, new THREE.BoxGeometry(w * 0.28, h * 0.14, d * 0.22), blackMat, w * 0.05, pcbH + h * 0.07, 0);
  // Pin headers along both long edges
  for (const side of [-1, 1]) {
    addMesh(group, new THREE.BoxGeometry(w * 0.78, h * 0.12, d * 0.08), blackMat, 0, pcbH + h * 0.06, side * d * 0.44);
  }
  // Electrolytic capacitors / reset button
  const capR = Math.min(w, d) * 0.04;
  addMesh(group, new THREE.CylinderGeometry(capR, capR, h * 0.22, 12), metalMat, -w * 0.18, pcbH + h * 0.11, d * 0.28);
  addMesh(group, new THREE.CylinderGeometry(capR * 0.8, capR * 0.8, h * 0.14, 12), blackMat, w * 0.22, pcbH + h * 0.07, -d * 0.26);
}

function buildLed(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const radius = Math.min(w, d) * 0.5;
  const baseMat = material('#d1d5db', { roughness: 0.35, metalness: 0.2 });
  const ledMat = material(color, { roughness: 0.2, metalness: 0.05, emissive: color, emissiveIntensity: 0.35, toneMapped: false });
  const flangeH = h * 0.22;
  addMesh(group, new THREE.CylinderGeometry(radius * 0.9, radius * 0.9, flangeH, 16), baseMat, 0, flangeH / 2, 0);
  const domeR = radius * 0.82;
  const domeH = h * 0.72;
  const dome = addMesh(group, new THREE.SphereGeometry(domeR, 16, 12), ledMat, 0, flangeH + domeH * 0.45, 0);
  dome.scale.y = Math.max(0.6, domeH / (domeR * 2));
  group.userData.ledMaterials = [ledMat];
  group.userData.ledBaseColor = color;
}

function buildResistor(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const bodyMat = material(color, { roughness: 0.5, metalness: 0.05 });
  const leadMat = material('#94a3b8', { roughness: 0.3, metalness: 0.85 });
  const r = Math.min(h, d) * 0.42;
  const bodyLen = w * 0.62;
  const leadLen = w * 0.19;
  const y = r;
  const body = addMesh(group, new THREE.CylinderGeometry(r, r, bodyLen, 14), bodyMat, 0, y, 0);
  body.rotation.z = Math.PI / 2;
  for (const sx of [-1, 1]) {
    const lead = addMesh(group, new THREE.CylinderGeometry(r * 0.12, r * 0.12, leadLen, 8), leadMat, sx * (bodyLen / 2 + leadLen / 2), y, 0);
    lead.rotation.z = Math.PI / 2;
  }
  const bandColors = ['#7c2d12', '#7c2d12', '#1f2937'];
  for (let i = 0; i < 3; i++) {
    const band = addMesh(
      group,
      new THREE.CylinderGeometry(r * 1.04, r * 1.04, w * 0.055, 14),
      material(bandColors[i], { roughness: 0.6 }),
      (i - 1) * w * 0.14,
      y,
      0,
    );
    band.rotation.z = Math.PI / 2;
  }
}

function buildBuzzer(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const r = Math.min(w, d) * 0.48;
  const bodyMat = material(color, { roughness: 0.55, metalness: 0.1 });
  const silverMat = material('#cbd5e1', { roughness: 0.28, metalness: 0.85 });
  const holeMat = material('#020617', { roughness: 0.8 });
  const bodyH = h * 0.72;
  addMesh(group, new THREE.CylinderGeometry(r, r, bodyH, 20), bodyMat, 0, bodyH / 2, 0);
  const topH = h * 0.08;
  addMesh(group, new THREE.CylinderGeometry(r * 0.82, r * 0.82, topH, 20), silverMat, 0, bodyH + topH / 2, 0);
  addMesh(group, new THREE.CylinderGeometry(r * 0.16, r * 0.16, h * 0.02, 12), holeMat, 0, bodyH + topH + h * 0.01, 0);
}

function buildLdr(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const pcbMat = material(color, { roughness: 0.6, metalness: 0.08 });
  const pcbH = h * 0.28;
  addMesh(group, new THREE.BoxGeometry(w * 0.95, pcbH, d * 0.95), pcbMat, 0, pcbH / 2, 0);
  const photoR = Math.min(w, d) * 0.28;
  const photoMat = material('#fde68a', { roughness: 0.35, metalness: 0.05, emissive: '#f59e0b', emissiveIntensity: 0.12 });
  const photoH = h * 0.28;
  addMesh(group, new THREE.CylinderGeometry(photoR, photoR, photoH, 18), photoMat, 0, pcbH + photoH / 2, 0);
  const wave = addMesh(group, new THREE.TorusGeometry(photoR * 0.55, photoR * 0.12, 8, 16), material('#b45309', { roughness: 0.5 }), 0, pcbH + photoH + 0.0001, 0);
  wave.rotation.x = Math.PI / 2;
  const trimH = h * 0.42;
  addMesh(group, new THREE.BoxGeometry(w * 0.18, trimH, d * 0.22), material('#2563eb', { roughness: 0.45, metalness: 0.2 }), w * 0.32, pcbH + trimH / 2, 0);
  addMesh(group, new THREE.BoxGeometry(w * 0.36, h * 0.22, d * 0.12), material('#111827', { roughness: 0.7 }), 0, pcbH + h * 0.11, -d * 0.38);
  group.userData.ldrMaterials = [photoMat];
}

function buildUltrasonic(group: THREE.Group, bboxMm: [number, number, number], color: string): void {
  // Catalog bbox is [width, depth, height] in mm. Face +X so thickness is X, width is Z.
  const width = bboxMm[0] * MM;
  const height = bboxMm[1] * MM;
  const thickness = bboxMm[2] * MM;
  const pcbMat = material(color, { roughness: 0.55, metalness: 0.15 });
  const metalMat = material('#cbd5e1', { roughness: 0.25, metalness: 0.9 });
  const eyeMat = material('#0f172a', { roughness: 0.3, metalness: 0.2, emissive: '#06b6d4', emissiveIntensity: 0.35 });
  addMesh(group, new THREE.BoxGeometry(thickness * 0.55, height * 0.95, width * 0.95), pcbMat, 0, height / 2, 0);
  const barrelR = Math.min(height, width) * 0.28;
  const barrelLen = thickness * 0.75;
  for (const sz of [-1, 1]) {
    const barrel = addMesh(group, new THREE.CylinderGeometry(barrelR, barrelR, barrelLen, 20), metalMat, 0, height * 0.5, sz * width * 0.27);
    barrel.rotation.z = -Math.PI / 2;
    const eye = addMesh(group, new THREE.CylinderGeometry(barrelR * 0.72, barrelR * 0.72, thickness * 0.12, 16), eyeMat, thickness * 0.44, height * 0.5, sz * width * 0.27);
    eye.rotation.z = -Math.PI / 2;
  }
  addMesh(group, new THREE.BoxGeometry(thickness * 0.35, height * 0.12, width * 0.32), material('#111827', { roughness: 0.7 }), -thickness * 0.12, height * 0.98, 0);
}

function buildServo(group: THREE.Group, bboxMm: [number, number, number], partId: string, color: string): void {
  const w = bboxMm[0] * MM;
  const depth = bboxMm[1] * MM;
  const h = bboxMm[2] * MM;
  const bodyMat = material(color, { roughness: 0.42, metalness: 0.25 });
  const darkMat = material('#111827', { roughness: 0.6, metalness: 0.2 });
  const metalMat = material('#cbd5e1', { roughness: 0.3, metalness: 0.85 });
  const bodyW = w * 0.78;
  const bodyH = h * 0.74;
  const bodyD = depth * 0.9;
  addMesh(group, new THREE.BoxGeometry(bodyW, bodyH, bodyD), bodyMat, 0, bodyH / 2, 0);
  for (const sx of [-1, 1]) {
    addMesh(group, new THREE.BoxGeometry(w * 0.14, h * 0.14, depth * 0.72), bodyMat, sx * w * 0.42, h * 0.55, 0);
  }
  const gearR = Math.min(bodyW, bodyD) * 0.42;
  const gearH = h * 0.12;
  const gearMat = partId.includes('mg90s') ? metalMat : darkMat;
  addMesh(group, new THREE.CylinderGeometry(gearR, gearR, gearH, 18), gearMat, 0, bodyH + gearH / 2, 0);
  const shaftR = Math.min(bodyW, bodyD) * 0.12;
  const shaftH = h * 0.07;
  addMesh(group, new THREE.CylinderGeometry(shaftR, shaftR, shaftH, 12), metalMat, 0, bodyH + gearH + shaftH / 2, 0);
  addMesh(group, new THREE.BoxGeometry(w * 0.52, h * 0.05, depth * 0.22), darkMat, w * 0.12, bodyH + gearH + shaftH + h * 0.025, 0);
}

function buildBattery(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const holderMat = material(color, { roughness: 0.55, metalness: 0.15 });
  const cellMat = material('#2563eb', { roughness: 0.35, metalness: 0.45 });
  const capMat = material('#cbd5e1', { roughness: 0.28, metalness: 0.85 });
  const holderH = h * 0.55;
  addMesh(group, new THREE.BoxGeometry(w * 0.95, holderH, d * 0.95), holderMat, 0, holderH / 2, 0);
  const cellR = Math.min(h * 0.42, d * 0.22);
  const cellLen = w * 0.82;
  const cellY = Math.max(cellR, holderH * 0.7);
  for (const sz of [-1, 1]) {
    const cell = addMesh(group, new THREE.CylinderGeometry(cellR, cellR, cellLen, 18), cellMat, 0, cellY, sz * d * 0.22);
    cell.rotation.z = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const cap = addMesh(group, new THREE.CylinderGeometry(cellR * 0.92, cellR * 0.92, w * 0.03, 18), capMat, sx * (cellLen / 2 + w * 0.015), cellY, sz * d * 0.22);
      cap.rotation.z = Math.PI / 2;
    }
  }
  const wireR = Math.min(w, d) * 0.015;
  ['#ef4444', '#111827'].forEach((hex, i) => {
    const wire = addMesh(group, new THREE.CylinderGeometry(wireR, wireR, d * 0.5, 8), material(hex), w * 0.32, holderH * 0.8, (i === 0 ? -1 : 1) * d * 0.35);
    wire.rotation.x = Math.PI / 2;
  });
}

function buildBuck(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const pcbMat = material(color, { roughness: 0.5, metalness: 0.15 });
  const pcbH = h * 0.18;
  addMesh(group, new THREE.BoxGeometry(w * 0.95, pcbH, d * 0.95), pcbMat, 0, pcbH / 2, 0);
  const indR = Math.min(w, d) * 0.26;
  const indH = h * 0.52;
  addMesh(group, new THREE.CylinderGeometry(indR, indR, indH, 18), material('#111827', { roughness: 0.6 }), -w * 0.24, pcbH + indH / 2, 0);
  const capR = Math.min(w, d) * 0.11;
  const capH = h * 0.44;
  for (const sz of [-1, 1]) {
    addMesh(group, new THREE.CylinderGeometry(capR, capR, capH, 14), material('#cbd5e1', { roughness: 0.3, metalness: 0.7 }), w * 0.04, pcbH + capH / 2, sz * d * 0.22);
  }
  addMesh(group, new THREE.BoxGeometry(w * 0.18, h * 0.22, d * 0.28), material('#111827'), w * 0.28, pcbH + h * 0.11, 0);
  for (const sx of [-1, 1]) {
    addMesh(group, new THREE.BoxGeometry(w * 0.12, h * 0.32, d * 0.48), material('#2563eb', { roughness: 0.45 }), sx * w * 0.42, pcbH + h * 0.16, 0);
  }
}

function buildCapacitor(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const r = Math.min(w, d) * 0.46;
  const bodyMat = material(color, { roughness: 0.4, metalness: 0.3 });
  const silverMat = material('#cbd5e1', { roughness: 0.28, metalness: 0.85 });
  const bodyH = h * 0.82;
  addMesh(group, new THREE.CylinderGeometry(r, r, bodyH, 20), bodyMat, 0, bodyH / 2, 0);
  addMesh(group, new THREE.CylinderGeometry(r * 0.92, r * 0.92, h * 0.06, 20), silverMat, 0, bodyH + h * 0.03, 0);
  addMesh(group, new THREE.BoxGeometry(r * 0.18, bodyH * 0.7, r * 0.12), material('#e2e8f0'), r * 0.86, bodyH * 0.45, 0);
}

function buildOled(group: THREE.Group, w: number, h: number, d: number, color: string): void {
  const pcbMat = material(color, { roughness: 0.5, metalness: 0.15 });
  const pcbH = h * 0.55;
  addMesh(group, new THREE.BoxGeometry(w * 0.96, pcbH, d * 0.96), pcbMat, 0, pcbH / 2, 0);
  const frameMat = material('#38bdf8', { roughness: 0.35, metalness: 0.2, emissive: '#0284c7', emissiveIntensity: 0.35 });
  addMesh(group, new THREE.BoxGeometry(w * 0.82, h * 0.08, d * 0.72), frameMat, 0, pcbH + h * 0.04, d * 0.02);
  const screenMat = material('#020617', { roughness: 0.2, metalness: 0.1, emissive: '#0ea5e9', emissiveIntensity: 0.18 });
  addMesh(group, new THREE.BoxGeometry(w * 0.74, h * 0.06, d * 0.62), screenMat, 0, pcbH + h * 0.09, d * 0.02);
  addMesh(group, new THREE.BoxGeometry(w * 0.36, h * 0.2, d * 0.1), material('#111827'), 0, pcbH + h * 0.1, -d * 0.42);
}

function buildGeneric(group: THREE.Group, visual: ResolvedRigPartVisual, w: number, h: number, d: number): void {
  const mat = material(visual.color, { roughness: 0.5, metalness: 0.18 });
  if (visual.shape === 'cylinder') {
    const r = Math.min(w, d) * 0.5;
    addMesh(group, new THREE.CylinderGeometry(r, r, h, 20), mat, 0, h / 2, 0);
  } else {
    addMesh(group, new THREE.BoxGeometry(w, h, d), mat, 0, h / 2, 0);
  }
}

/**
 * Build a distinct, catalog-sized 3D part for a component id.
 * The returned group has its local bottom at y = 0 and is centered in X/Z.
 */
export function createCatalogPartGroup(componentId: string, visual?: RigPartVisual): THREE.Group {
  const resolved = resolveRigPartVisual(componentId, visual);
  const group = new THREE.Group();
  group.name = `part-${componentId}`;
  group.userData.componentId = componentId;
  group.userData.partId = resolved.partId;
  group.userData.bboxMm = resolved.bboxMm;
  group.userData.ledMaterials = [];
  group.userData.ldrMaterials = [];

  const w = resolved.bboxMm[0] * MM;
  const d = resolved.bboxMm[1] * MM;
  const h = resolved.bboxMm[2] * MM;
  const partId = resolved.partId;
  const cid = componentId.toLowerCase();

  if (partId === 'arduino-uno-r3' || cid === 'uno') {
    buildUno(group, w, h, d, resolved.color);
  } else if (partId.startsWith('led-5mm') || cid.includes('led')) {
    buildLed(group, w, h, d, resolved.color);
  } else if (partId === 'resistor-220' || cid.includes('res')) {
    buildResistor(group, w, h, d, resolved.color);
  } else if (partId === 'piezo-buzzer') {
    buildBuzzer(group, w, h, d, resolved.color);
  } else if (partId === 'ldr-module') {
    buildLdr(group, w, h, d, resolved.color);
  } else if (partId === 'hc-sr04') {
    buildUltrasonic(group, resolved.bboxMm, resolved.color);
  } else if (partId.includes('servo')) {
    buildServo(group, resolved.bboxMm, partId, resolved.color);
  } else if (partId === 'battery-2s-18650') {
    buildBattery(group, w, h, d, resolved.color);
  } else if (partId === 'lm2596-buck-converter') {
    buildBuck(group, w, h, d, resolved.color);
  } else if (partId === 'capacitor-470uf') {
    buildCapacitor(group, w, h, d, resolved.color);
  } else if (partId === 'ssd1306-oled-i2c') {
    buildOled(group, w, h, d, resolved.color);
  } else {
    buildGeneric(group, resolved, w, h, d);
  }

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    obj.userData.componentId = componentId;
  });
  return group;
}

export function getPartLedMaterials(group: THREE.Object3D): THREE.MeshStandardMaterial[] {
  return (group.userData.ledMaterials as THREE.MeshStandardMaterial[] | undefined) ?? [];
}

export function getPartLdrMaterials(group: THREE.Object3D): THREE.MeshStandardMaterial[] {
  return (group.userData.ldrMaterials as THREE.MeshStandardMaterial[] | undefined) ?? [];
}

export function getPartHeightM(group: THREE.Object3D): number {
  const bbox = group.userData.bboxMm as [number, number, number] | undefined;
  return bbox ? bbox[2] * MM : 0.02;
}
