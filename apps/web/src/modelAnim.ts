import * as THREE from 'three';
import type { Part } from './types';

/**
 * Simulation-bound "working" 3D models.
 *
 * GLBs carry named animation nodes (ANIM_Spin_*, ANIM_Horn*, ANIM_LED*, ANIM_Vibrate*,
 * ANIM_Armature*, ANIM_Screen*, ANIM_Wave*, ANIM_Button*, ANIM_Sense*) and the original
 * ten hand-built models use legacy node names (Servo_Horn, TT_Wheel_*, OLED_Pixels_*...).
 * This module binds those nodes to live simulator state: LED brightness, servo angles,
 * motor/wheel rotation, buzzer vibration, relay clicks, button presses, sensor pulses,
 * ultrasonic waves and live OLED/LCD/7-segment/matrix/TFT canvases.
 */

export interface SimSceneState {
  timeMs?: number;
  pins?: Record<string, number>;
  leds?: Record<string, number>;
  buzzers?: Record<string, { on: boolean; freqHz: number }>;
  servos?: Record<string, number>;
  motors?: Record<string, { speed: number; duty: number; direction: number }>;
  displays?: Record<string, any>;
  relays?: Record<string, { on: boolean }>;
  sensors?: Record<string, { value: number; unit?: string; label?: string }>;
  activity?: Record<string, { signal: number; powered: boolean }>;
  serial?: string;
  power?: { railV?: number; batteryV?: number; currentA?: number; brownoutCount?: number };
}

export interface SimSnapshot {
  state: SimSceneState | null;
  inputs: Record<string, number>;
  running: boolean;
}

interface LedAnim {
  node: THREE.Object3D;
  mats: THREE.MeshStandardMaterial[];
  color: THREE.Color;
  rgbIndex: number | null;
  rgbChannel: 'r' | 'g' | 'b' | null;
}
interface SpinAnim {
  pivot: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
}
interface HornAnim {
  pivot: THREE.Object3D;
  base: number;
}
interface NodeBase {
  node: THREE.Object3D;
  base: THREE.Vector3;
}
interface ScreenAnim {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  mode: 'oled' | 'lcd' | 'sevenseg' | 'matrix' | 'tft';
  lastDraw: number;
  lastKey: string;
}

export interface AnimatedComponent {
  cid: string;
  part: Part;
  group: THREE.Group;
  ghost: boolean;
  spin: SpinAnim[];
  horns: HornAnim[];
  leds: LedAnim[];
  vibrates: NodeBase[];
  armatures: (NodeBase & { axis: 'x' | 'y' | 'z'; range: number })[];
  buttons: NodeBase[];
  waves: { node: THREE.Object3D; mat: THREE.MeshBasicMaterial; baseScale: number }[];
  senses: { mats: THREE.MeshStandardMaterial[] }[];
  screen: ScreenAnim | null;
  spinAngle: number;
  lastTime: number;
}

export type AnimRegistry = Map<string, AnimatedComponent>;

const LEGACY = {
  sg90Horn: /^(Servo_Horn|Horn_Hub_Collar|Horn_Screw_)/,
  ttWheel: /^TT_(Tyre_Rubber_Black|Wheel_White_Plastic)$/,
  oledPixels: /^OLED_Pixels_/,
  lcdPixels: /^LCD_Pixels$/,
  relayLed: /^LED_Green_mesh$/,
  l298nLed: /^Power_LED$/,
  unoLed: /^LED_(ON|TX|RX|L)_(Lens|Body)$/,
  esp32Led: /^ESP32_LED_(Red|Blue)$/,
  dhtSense: /^(HousingBody|GrillePlate)$/,
};

function matsOf(node: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out: THREE.MeshStandardMaterial[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) out.push(std);
    }
  });
  return out;
}

function colorFromName(name: string): THREE.Color | null {
  const m = /LED[_-]?(Red|Green|Blue|Yellow|Orange|White|Cyan|R|G|B)\b/i.exec(name);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const map: Record<string, number> = {
    red: 0xef4444, r: 0xef4444, green: 0x22c55e, g: 0x22c55e, blue: 0x3b82f6, b: 0x3b82f6,
    yellow: 0xfacc15, orange: 0xf97316, white: 0xf8fafc, cyan: 0x22d3ee,
  };
  return new THREE.Color(map[key] ?? 0x22c55e);
}

function makePivot(group: THREE.Group, nodes: THREE.Object3D[]): THREE.Group | null {
  if (nodes.length === 0) return null;
  group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const n of nodes) box.expandByObject(n);
  if (box.isEmpty()) return null;
  const centerWorld = box.getCenter(new THREE.Vector3());
  const centerLocal = group.worldToLocal(centerWorld.clone());
  const pivot = new THREE.Group();
  pivot.position.copy(centerLocal);
  group.add(pivot);
  group.updateMatrixWorld(true);
  pivot.updateMatrixWorld(true);
  for (const n of nodes) pivot.attach(n);
  pivot.updateMatrixWorld(true);
  return pivot;
}

function resolveScreenMode(part: Part): ScreenAnim['mode'] | null {
  const kind = part.behavioral?.kind;
  const params = (part.behavioral?.params ?? {}) as Record<string, any>;
  const id = (part.id ?? '').toLowerCase();

  // Never cover NeoPixel rings/matrices or MCU/power board built-in artwork with a synthetic canvas.
  if (kind === 'ws2812b' || kind === 'mcu_board' || kind === 'power_module') {
    return null;
  }

  if (kind === 'lcd_16x2_i2c') return 'lcd';
  if (kind === 'oled_ssd1306') return 'oled';

  if (kind === 'display_generic') {
    const t = String(params.displayType ?? '').toLowerCase();
    if (t === 'oled') return 'oled';
    if (t === 'lcd') return 'lcd';
    if (t === 'matrix') return 'matrix';
    if (t === 'tft') return 'tft';
    if (t === 'sevenseg') return 'sevenseg';

    // Explicit fallback matching for Wave-2/3 parts that omit params.displayType.
    if (/^(tft-|nextion-|ssd1351-|ili9341-|ili9488-|st7789|st7735|gc9a01)/.test(id)) return 'tft';
    if (/(max7219-matrix|hub75|led-matrix)/.test(id)) return 'matrix';
    if (/(7seg|8seg|tm1637)/.test(id)) return 'sevenseg';
    if (/(pcd8544|nokia|lcd-12864|st7920|lcd-)/.test(id)) return 'lcd';
    if (/oled/.test(id)) return 'oled';
    return null;
  }

  return null;
}

function setupScreen(group: THREE.Group, nodes: THREE.Object3D[], part: Part): ScreenAnim | null {
  if (nodes.length === 0) return null;
  const mode = resolveScreenMode(part);
  if (!mode) return null;
  group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const n of nodes) box.expandByObject(n);
  if (box.isEmpty()) return null;
  const centerWorld = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const localCenter = group.worldToLocal(centerWorld.clone());
  const localTop = group.worldToLocal(new THREE.Vector3(centerWorld.x, box.max.y, centerWorld.z));
  const params = (part.behavioral?.params ?? {}) as Record<string, any>;
  const canvas = document.createElement('canvas');
  if (mode === 'oled') { canvas.width = 128; canvas.height = 64; }
  else if (mode === 'lcd') { canvas.width = 512; canvas.height = params.rows === 4 ? 256 : 160; }
  else if (mode === 'matrix') { canvas.width = 128; canvas.height = 128; }
  else if (mode === 'tft') { canvas.width = 240; canvas.height = 320; }
  else { canvas.width = 256; canvas.height = 96; }
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.userData = { ...(texture.userData ?? {}), ownedByScene: true };
  const mat = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  const geo = new THREE.PlaneGeometry(Math.max(0.1, size.x * 1.04), Math.max(0.1, size.z * 1.04));
  const overlay = new THREE.Mesh(geo, mat);
  overlay.rotation.x = -Math.PI / 2;
  overlay.position.set(localCenter.x, localTop.y + 0.014, localCenter.z);
  overlay.renderOrder = 4;
  overlay.userData.componentId = group.userData.componentId;
  group.add(overlay);
  // Hide the static display artwork; the canvas overlay is now the screen.
  for (const n of nodes) n.visible = false;
  return { canvas, ctx, texture, mode, lastDraw: 0, lastKey: '' };
}

export function createAnimRegistry(): AnimRegistry {
  return new Map();
}

export function registerAnimatedModel(
  registry: AnimRegistry,
  cid: string,
  group: THREE.Group,
  model: THREE.Group,
  part: Part,
  ghost: boolean,
): void {
  if (ghost) return;
  const spinGroups: Record<'x' | 'y' | 'z', THREE.Object3D[]> = { x: [], y: [], z: [] };
  const hornNodes: THREE.Object3D[] = [];
  const ledNodes: THREE.Object3D[] = [];
  const vibrateNodes: THREE.Object3D[] = [];
  const armatureNodes: (THREE.Object3D & { __axis?: 'x' | 'y' | 'z' })[] = [];
  const screenNodes: THREE.Object3D[] = [];
  const waveNodes: THREE.Object3D[] = [];
  const buttonNodes: THREE.Object3D[] = [];
  const senseNodes: THREE.Object3D[] = [];

  model.traverse((obj) => {
    const n = obj.name || '';
    if (n.startsWith('ANIM_Spin_')) {
      const ax = (n[10] || 'Y').toLowerCase();
      if (ax === 'x' || ax === 'y' || ax === 'z') spinGroups[ax].push(obj);
    } else if (n.startsWith('ANIM_Horn')) hornNodes.push(obj);
    else if (n.startsWith('ANIM_LED')) ledNodes.push(obj);
    else if (n.startsWith('ANIM_Vibrate')) vibrateNodes.push(obj);
    else if (n.startsWith('ANIM_Armature')) armatureNodes.push(obj);
    else if (n.startsWith('ANIM_Screen')) screenNodes.push(obj);
    else if (n.startsWith('ANIM_Wave')) waveNodes.push(obj);
    else if (n.startsWith('ANIM_Button')) buttonNodes.push(obj);
    else if (n.startsWith('ANIM_Sense')) senseNodes.push(obj);
    else if (part.id === 'sg90-servo' && LEGACY.sg90Horn.test(n)) hornNodes.push(obj);
    else if (part.id === 'tt-gear-motor' && LEGACY.ttWheel.test(n)) spinGroups.y.push(obj);
    else if (part.id === 'ssd1306-oled-i2c' && LEGACY.oledPixels.test(n)) screenNodes.push(obj);
    else if (part.id === 'lcd-16x2-i2c' && LEGACY.lcdPixels.test(n)) screenNodes.push(obj);
    else if (part.id === 'relay-module-5v' && LEGACY.relayLed.test(n)) ledNodes.push(obj);
    else if (part.id === 'l298n-module' && LEGACY.l298nLed.test(n)) ledNodes.push(obj);
    else if (part.id === 'arduino-uno-r3' && LEGACY.unoLed.test(n)) ledNodes.push(obj);
    else if (part.id === 'esp32-devkit-v1' && LEGACY.esp32Led.test(n)) ledNodes.push(obj);
    else if (part.id === 'dht11' && LEGACY.dhtSense.test(n)) senseNodes.push(obj);
  });

  const spin: SpinAnim[] = [];
  (['x', 'y', 'z'] as const).forEach((axis) => {
    const pivot = makePivot(group, spinGroups[axis]);
    if (pivot) spin.push({ pivot, axis });
  });
  const hornPivot = makePivot(group, hornNodes);
  const horns: HornAnim[] = hornPivot ? [{ pivot: hornPivot, base: hornPivot.rotation.y }] : [];

  const leds: LedAnim[] = [];
  for (const node of ledNodes) {
    const mats = matsOf(node);
    if (mats.length === 0) continue;
    const rgbMatch = /ANIM_LED_RGB_(\d+)/.exec(node.name);
    const channelMatch = /ANIM_LED_(R|G|B)\b/.exec(node.name);
    const color = colorFromName(node.name) ?? new THREE.Color(0x22c55e);
    leds.push({
      node, mats, color,
      rgbIndex: rgbMatch ? Number(rgbMatch[1]) : null,
      rgbChannel: channelMatch ? (channelMatch[1].toLowerCase() as 'r' | 'g' | 'b') : null,
    });
  }

  const vibrates: NodeBase[] = vibrateNodes.map((node) => ({ node, base: node.position.clone() }));
  const armatures = armatureNodes.map((node) => {
    const m = /ANIM_Armature[_-]?([XYZ])/.exec(node.name);
    const axis = (m ? m[1].toLowerCase() : 'x') as 'x' | 'y' | 'z';
    return { node, base: node.position.clone(), axis, range: axis === 'x' ? 0.28 : 0.2 };
  });
  const buttons: NodeBase[] = buttonNodes.map((node) => ({ node, base: node.position.clone() }));

  const waves: AnimatedComponent['waves'] = [];
  for (const node of waveNodes) {
    node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      if (mat && 'opacity' in mat) {
        mat.transparent = true;
        waves.push({ node: mesh, mat, baseScale: 1 });
      }
    });
  }
  // Existing HC-SR04 has no wave nodes: add three soft pulse rings in front of the transducers.
  if (part.behavioral?.kind === 'hc_sr04' && waves.length === 0) {
    const bbox = part.mechanical.bbox;
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.TorusGeometry(0.55, 0.045, 6, 32);
      const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0, depthWrite: false });
      const ring = new THREE.Mesh(geo, mat);
      ring.position.set(0, bbox[2] * 0.055, bbox[1] * 0.055 + 0.35 + i * 0.12);
      ring.rotation.x = 0;
      group.add(ring);
      waves.push({ node: ring, mat, baseScale: 1 });
    }
  }

  const senses: AnimatedComponent['senses'] = [];
  for (const node of senseNodes) {
    const mats = matsOf(node);
    if (mats.length > 0) senses.push({ mats });
  }

  const screen = setupScreen(group, screenNodes, part);

  registry.set(cid, {
    cid, part, group, ghost,
    spin, horns, leds, vibrates, armatures, buttons, waves, senses, screen,
    spinAngle: 0, lastTime: 0,
  });
}

// ───────────────────────────── live canvas drawing ─────────────────────────────

function drawOled(ctx: CanvasRenderingContext2D, disp: any, state: SimSceneState | null, running: boolean, timeMs: number) {
  ctx.fillStyle = '#05080f';
  ctx.fillRect(0, 0, 128, 64);
  if (disp?.kind === 'oled' && typeof disp.framebufferBase64 === 'string') {
    try {
      const bin = atob(disp.framebufferBase64);
      const fb = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) fb[i] = bin.charCodeAt(i);
      ctx.fillStyle = '#e8fbff';
      for (let page = 0; page < 8; page++) {
        for (let x = 0; x < 128; x++) {
          const byte = fb[page * 128 + x] ?? 0;
          if (!byte) continue;
          for (let bit = 0; bit < 8; bit++) {
            if (byte & (1 << bit)) ctx.fillRect(x, page * 8 + bit, 1, 1);
          }
        }
      }
      if (!disp.displayOn) {
        ctx.fillStyle = 'rgba(5,8,15,0.6)';
        ctx.fillRect(0, 0, 128, 64);
      }
      return;
    } catch { /* fall through to default screen */ }
  }
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1;
  ctx.strokeRect(1.5, 1.5, 125, 61);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 13px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BREADBOX', 64, 24);
  ctx.fillStyle = '#22d3ee';
  ctx.font = 'bold 9px "JetBrains Mono", monospace';
  ctx.fillText(running ? 'SIMULATION LIVE' : 'I2C 0x3C · READY', 64, 39);
  const secs = ((state?.timeMs ?? timeMs) / 1000).toFixed(1);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '8px "JetBrains Mono", monospace';
  ctx.fillText(`t = ${secs}s`, 64, 53);
}

function drawLcd(ctx: CanvasRenderingContext2D, disp: any, part: Part, state: SimSceneState | null, running: boolean) {
  const params = (part.behavioral?.params ?? {}) as Record<string, any>;
  const rows = disp?.height ?? Number(params.rows ?? 2);
  const cols = disp?.width ?? Number(params.cols ?? 16);
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#0b2f8f';
  ctx.fillRect(0, 0, W, H);
  // subtle pixel grid
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  for (let x = 0; x < W; x += 4) ctx.fillRect(x, 0, 1, H);
  let lines: string[] = [];
  if (disp?.kind === 'lcd' && Array.isArray(disp.text) && disp.text.some((l: string) => l.trim().length > 0)) {
    lines = disp.text;
  } else {
    lines = rows >= 4 ? ['BREADBOX 20x4', 'SIMULATION LIVE', `UPTIME ${((state?.timeMs ?? 0) / 1000).toFixed(1)}s`, 'I2C 0x27'] : ['BREADBOX 16x2', running ? 'SIMULATION LIVE' : 'I2C 0x27 READY'];
  }
  const fontPx = Math.floor((H / rows) * 0.62);
  ctx.font = `bold ${fontPx}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#eaf4ff';
  for (let r = 0; r < rows; r++) {
    const line = (lines[r] ?? '').padEnd(cols, ' ').slice(0, cols);
    ctx.fillText(line, 8, (H / rows) * (r + 0.5) + 1);
  }
}

function drawSevenSeg(ctx: CanvasRenderingContext2D, state: SimSceneState | null, running: boolean) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#120607';
  ctx.fillRect(0, 0, W, H);
  const secs = Math.max(0, Math.floor((state?.timeMs ?? 0) / 1000));
  const mm = String(Math.floor(secs / 60) % 100).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const text = running || state?.timeMs ? `${mm}:${ss}` : '12:34';
  ctx.font = 'bold 70px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(239,68,68,0.16)';
  ctx.fillText('88:88', W / 2 + 4, H / 2 + 8);
  ctx.fillStyle = '#ff4b4b';
  ctx.fillText(text, W / 2 + 4, H / 2 + 8);
}

function drawMatrix(ctx: CanvasRenderingContext2D, state: SimSceneState | null, running: boolean, nowMs: number) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#120607';
  ctx.fillRect(0, 0, W, H);
  ctx.font = 'bold 26px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const msg = running ? 'BREADBOX · IOT · ' : 'BREADBOX READY ';
  const tw = ctx.measureText(msg).width;
  const off = running ? ((nowMs / 28) % tw) : 0;
  ctx.fillStyle = '#ff3b3b';
  ctx.fillText(msg, W - off, H / 2);
  ctx.fillText(msg, W - off - tw, H / 2);
  // dot-matrix grid overlay
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  for (let x = 0; x < W; x += 4) ctx.fillRect(x, 0, 1, H);
}

function drawTft(ctx: CanvasRenderingContext2D, state: SimSceneState | null, running: boolean) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0b1730');
  g.addColorStop(1, '#111827');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ff5500';
  ctx.fillRect(0, 0, W, 6);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('BREADBOX', 16, 40);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px "JetBrains Mono", monospace';
  ctx.fillText('ILI9341 · 240×320', 16, 60);
  const power = state?.power;
  const volts = power?.railV ?? 5.0;
  const amps = power?.currentA ?? 0;
  ctx.fillStyle = '#22d3ee';
  ctx.font = 'bold 34px "JetBrains Mono", monospace';
  ctx.fillText(`${volts.toFixed(2)} V`, 16, 112);
  ctx.fillStyle = '#facc15';
  ctx.fillText(`${amps.toFixed(2)} A`, 16, 154);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px "JetBrains Mono", monospace';
  ctx.fillText(running ? 'SIMULATION LIVE' : 'DISPLAY READY', 16, 186);
  ctx.fillText(`t = ${((state?.timeMs ?? 0) / 1000).toFixed(1)} s`, 16, 208);
  // mini bar chart
  for (let i = 0; i < 12; i++) {
    const h = 18 + ((i * 37 + Math.floor((state?.timeMs ?? 0) / 200)) % 46);
    ctx.fillStyle = i % 3 === 0 ? '#ff5500' : '#22d3ee';
    ctx.fillRect(16 + i * 17, 288 - h, 11, h);
  }
}

function drawScreen(anim: AnimatedComponent, snap: SimSnapshot, nowMs: number) {
  const scr = anim.screen;
  if (!scr) return;
  const state = snap.state;
  const disp = state?.displays?.[anim.cid];
  const key = `${scr.mode}|${snap.running ? 1 : 0}|${Math.floor((state?.timeMs ?? 0) / 200)}|${disp?.kind === 'lcd' ? disp.text?.join('/') : disp?.kind === 'oled' ? disp.litPixels : ''}|${snap.running ? Math.floor(nowMs / 150) : 0}`;
  if (key === scr.lastKey) return;
  if (nowMs - scr.lastDraw < 90 && key !== scr.lastKey) {
    // still redraw when the key changed but avoid more than ~10 fps
  }
  scr.lastKey = key;
  scr.lastDraw = nowMs;
  if (scr.mode === 'oled') drawOled(scr.ctx, disp, state, snap.running, state?.timeMs ?? nowMs);
  else if (scr.mode === 'lcd') drawLcd(scr.ctx, disp, anim.part, state, snap.running);
  else if (scr.mode === 'sevenseg') drawSevenSeg(scr.ctx, state, snap.running);
  else if (scr.mode === 'matrix') drawMatrix(scr.ctx, state, snap.running, nowMs);
  else drawTft(scr.ctx, state, snap.running);
  scr.texture.needsUpdate = true;
}

// ───────────────────────────── per-frame simulation binding ─────────────────────────────

export function applySimulationAnimations(registry: AnimRegistry, snap: SimSnapshot, nowMs: number): void {
  const state = snap.state;
  const active = !!state || snap.running;
  const time = nowMs / 1000;

  for (const anim of registry.values()) {
    const dt = anim.lastTime === 0 ? 0 : Math.min(0.05, (nowMs - anim.lastTime) / 1000);
    anim.lastTime = nowMs;
    const { cid, part } = anim;
    const kind = part.behavioral?.kind ?? 'mechanical';
    const params = (part.behavioral?.params ?? {}) as Record<string, any>;
    const activity = state?.activity?.[cid];

    // ── spinning parts (wheels, motors, fans, pump impellers, stepper shafts)
    let spinSpeed = 0;
    const motor = state?.motors?.[cid];
    if (motor) spinSpeed = motor.speed;
    else if (active && activity?.powered && ['stepper', 'pump', 'dc_motor', 'fan', 'solenoid'].includes(kind)) spinSpeed = 0.9;
    else if (snap.running && ['pump', 'stepper'].includes(kind)) spinSpeed = 0.65;
    if (spinSpeed !== 0) anim.spinAngle += spinSpeed * dt * 5.2;
    for (const s of anim.spin) s.pivot.rotation[s.axis] = anim.spinAngle;

    // ── servo horns / knobs
    for (const h of anim.horns) {
      let target = h.base;
      const servo = state?.servos?.[cid];
      if (typeof servo === 'number') {
        target = h.base + THREE.MathUtils.degToRad(servo - 90);
      } else if (snap.running && kind === 'analog_sensor' && ['potentiometer', 'joystick', 'rotary_encoder'].includes(String(params.sensor))) {
        target = h.base + Math.sin(time * 1.6) * 0.55;
      }
      h.pivot.rotation.y += (target - h.pivot.rotation.y) * Math.min(1, dt * 10);
    }

    // ── LEDs
    let brightness = 0.05;
    const ledVal = state?.leds?.[cid];
    if (typeof ledVal === 'number') brightness = Math.max(0, Math.min(1, ledVal));
    else if (state?.relays?.[cid]?.on) brightness = 1;
    else if (active && activity?.powered) brightness = 0.85;
    else if (snap.running && ['mcu_board', 'comm_module', 'sensor', 'analog_sensor', 'rfid_rc522'].includes(kind)) brightness = 0.32 + 0.18 * Math.sin(time * 6 + cid.length);
    else if (snap.running && part.id === 'relay-module-5v') brightness = 0.2;
    anim.leds.forEach((led, idx) => {
      let col = led.color;
      if (led.rgbIndex !== null) {
        if (active) col = new THREE.Color().setHSL((time * 0.22 + led.rgbIndex * 0.09) % 1, 0.9, 0.55);
        else col = new THREE.Color(0x1f2937);
      } else if (led.rgbChannel) {
        if (active) {
          const phase = time * 1.4 + (led.rgbChannel === 'r' ? 0 : led.rgbChannel === 'g' ? 2.1 : 4.2);
          col = new THREE.Color().setHSL((Math.sin(phase) * 0.5 + 0.5) * 0.12 + (led.rgbChannel === 'r' ? 0 : led.rgbChannel === 'g' ? 0.33 : 0.66), 0.95, 0.52);
        } else col = new THREE.Color(0x1f2937);
      }
      for (const mat of led.mats) {
        if (mat.userData.baseEmissive !== undefined) {
          mat.emissive.copy(col);
          mat.emissiveIntensity = 0.08 + brightness * 2.4;
        }
      }
    });

    // ── buzzer vibration
    const buzzing = !!state?.buzzers?.[cid]?.on;
    anim.vibrates.forEach((v, idx) => {
      if (buzzing) {
        v.node.position.copy(v.base);
        v.node.position.x += Math.sin(time * 95 + idx) * 0.018;
        v.node.position.z += Math.cos(time * 83 + idx) * 0.012;
      } else {
        v.node.position.copy(v.base);
      }
    });

    // ── relay / solenoid armature
    const relayOn = !!state?.relays?.[cid]?.on || (kind === 'solenoid' && !!activity?.powered);
    anim.armatures.forEach((a) => {
      const target = a.base.clone();
      if (relayOn) target[a.axis] += a.range;
      a.node.position.lerp(target, Math.min(1, dt * 16));
    });

    // ── push buttons
    const pressed = snap.inputs[cid] === 0 || (state?.sensors?.[cid] && state.sensors[cid].label === 'Pressed');
    anim.buttons.forEach((b) => {
      const target = b.base.clone();
      if (pressed) target.y -= 0.18;
      b.node.position.lerp(target, Math.min(1, dt * 18));
    });

    // ── ultrasonic waves
    anim.waves.forEach((w, idx) => {
      if (active) {
        const pulse = (time * 0.85 + idx * 0.34) % 1;
        const s = 0.65 + pulse * 1.15;
        w.node.scale.setScalar(s);
        w.mat.opacity = (1 - pulse) * 0.55;
      } else {
        w.node.scale.setScalar(0.55);
        w.mat.opacity = 0;
      }
    });

    // ── sensor bodies pulse gently when the simulation is active
    anim.senses.forEach((s, idx) => {
      for (const mat of s.mats) {
        if (active) {
          if (mat.userData.baseEmissive !== undefined) {
            mat.emissive.setHex(0x3b82f6);
            mat.emissiveIntensity = 0.06 + 0.16 * (0.5 + 0.5 * Math.sin(time * 4 + idx));
          }
        } else if (mat.userData.baseEmissive !== undefined) {
          mat.emissive.setHex(mat.userData.baseEmissive as number);
          mat.emissiveIntensity = (mat.userData.baseEmissiveIntensity as number) ?? 0;
        }
      }
    });

    // ── live display canvases
    if (anim.screen) drawScreen(anim, snap, nowMs);
  }
}
