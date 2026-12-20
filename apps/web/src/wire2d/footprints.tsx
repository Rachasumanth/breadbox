import type { Part, Pin } from '../types';
import portLayouts from './partPortLayouts.json';

export interface FootprintSize {
  w: number;
  h: number;
}

type PortSide = 'top' | 'bottom' | 'left' | 'right';
type PortLayout = Partial<Record<PortSide, string[]>>;
const PORT_LAYOUTS = portLayouts as Record<string, PortLayout>;

/** The canonical port-side layout shared by the wiring canvas and the generated graphics. */
export function partPortLayout(partId: string): PortLayout | undefined {
  return PORT_LAYOUTS[partId];
}

/** URL of the generated top/bottom wiring graphic for a catalog part. */
export function partGraphicUrl(partId: string, side: 'top' | 'bottom'): string {
  return `/parts/${side}/${partId}.webp`;
}

export type PinSide = 'top' | 'bottom' | 'left' | 'right';

export interface PinAnchor {
  x: number;
  y: number;
  side: PinSide;
  labelX: number;
  labelY: number;
  anchor: 'start' | 'middle' | 'end';
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function footprintSize(part: Part | undefined): FootprintSize {
  const id = part?.id ?? '';
  const custom: Record<string, FootprintSize> = {
    'arduino-uno-r3': { w: 200, h: 150 },
    'arduino-uno-r4-wifi': { w: 200, h: 150 },
    'arduino-nano-v3': { w: 210, h: 96 },
    'esp32-devkit-v1': { w: 150, h: 230 },
    'esp32-s3-devkitc-1': { w: 140, h: 230 },
    'esp8266-nodemcu-v3': { w: 150, h: 230 },
    'esp32-cam': { w: 170, h: 120 },
    'raspberry-pi-pico': { w: 230, h: 100 },
    'raspberry-pi-5': { w: 260, h: 190 },
    'raspberry-pi-4-model-b': { w: 260, h: 190 },
    'arduino-mega-2560': { w: 280, h: 170 },
    'l298n-module': { w: 180, h: 180 },
    'tb6612fng-module': { w: 160, h: 130 },
    'hc-sr04': { w: 190, h: 100 },
    'sg90-servo': { w: 130, h: 130 },
    'mg996r-servo': { w: 150, h: 150 },
    'tt-gear-motor': { w: 200, h: 110 },
    'relay-module-5v': { w: 170, h: 100 },
    'battery-2s-18650': { w: 200, h: 106 },
    'battery-4xaa': { w: 150, h: 138 },
    'battery-9v-pp3': { w: 150, h: 84 },
    'lipo-battery-3v7': { w: 150, h: 84 },
    'usb-power-5v': { w: 120, h: 120 },
    'lcd-16x2-i2c': { w: 240, h: 110 },
    'lcd-20x4-i2c': { w: 270, h: 110 },
    'ili9341-tft-spi': { w: 190, h: 140 },
    'max7219-led-matrix': { w: 140, h: 140 },
    'ws2812b-led-strip': { w: 260, h: 50 },
    'mini-breadboard': { w: 200, h: 134 },
    'breadboard-830-points': { w: 320, h: 120 },
    'solar-panel-5v': { w: 240, h: 154 },
    'robot-chassis-2wd-kit': { w: 260, h: 170 },
    'level-shifter-4ch': { w: 160, h: 100 },
    'fingerprint-r503': { w: 160, h: 110 },
    'ds18b20-temperature': { w: 200, h: 76 },
    'hx711-load-cell': { w: 220, h: 96 },
    'soil-moisture-sensor': { w: 220, h: 90 },
    // Wave-3 MCU boards: give multi-header boards enough room for readable pin anchors.
    'stm32-blue-pill': { w: 204, h: 140 },
    'stm32-black-pill': { w: 204, h: 140 },
    'arduino-pro-mini': { w: 180, h: 140 },
    'arduino-leonardo': { w: 287, h: 191 },
    'arduino-nano-33-iot': { w: 180, h: 140 },
    'microbit-v2': { w: 190, h: 160 },
    'teensy-4-1': { w: 240, h: 150 },
    'wemos-d1-mini': { w: 160, h: 100 },
    'esp32-c3-supermini': { w: 160, h: 110 },
    'esp32-c6-supermini': { w: 160, h: 110 },
    'seeed-xiao-rp2040': { w: 150, h: 92 },
    'raspberry-pi-pico-w': { w: 198, h: 140 },
    'raspberry-pi-pico-2': { w: 202, h: 140 },
    'raspberry-pi-zero-2-w': { w: 237, h: 140 },
    'jetson-nano-devkit': { w: 300, h: 220 },
    'adafruit-feather-esp32': { w: 186, h: 140 },
    'm5stack-core2': { w: 210, h: 210 },
    'digispark-attiny85': { w: 150, h: 92 },
    'stm32-nucleo-f103rb': { w: 252, h: 216 },
  };
  if (custom[id]) return custom[id];
  const bbox = part?.mechanical?.bbox ?? [40, 28, 12];
  const pins = part?.electrical?.pins.length ?? 2;
  let w = clamp(Math.round(bbox[0] * 2.0), 96, 200);
  let h = clamp(Math.round(bbox[1] * 2.0), 68, 160);
  if (pins > 8) {
    w = Math.max(w, 140);
    h = Math.max(h, 92);
  }
  if (pins <= 4) {
    w = Math.max(w, 124);
    h = Math.max(h, 78);
  }
  return { w, h };
}

function distribute(ids: string[], side: PinSide, w: number, h: number, t0 = 0.12, t1 = 0.88): Record<string, PinAnchor> {
  const out: Record<string, PinAnchor> = {};
  const n = ids.length;
  ids.forEach((id, i) => {
    const t = n === 1 ? 0.5 : t0 + ((t1 - t0) * i) / (n - 1);
    if (side === 'top') {
      const x = -w / 2 + w * t;
      out[id] = { x, y: -h / 2 - 8, side, labelX: x, labelY: -h / 2 + 12, anchor: 'middle' };
    } else if (side === 'bottom') {
      const x = -w / 2 + w * t;
      out[id] = { x, y: h / 2 + 8, side, labelX: x, labelY: h / 2 - 4, anchor: 'middle' };
    } else if (side === 'left') {
      const y = -h / 2 + h * t;
      out[id] = { x: -w / 2 - 8, y, side, labelX: -w / 2 + 6, labelY: y + 2.6, anchor: 'start' };
    } else {
      const y = -h / 2 + h * t;
      out[id] = { x: w / 2 + 8, y, side, labelX: w / 2 - 6, labelY: y + 2.6, anchor: 'end' };
    }
  });
  return out;
}

function allPins(part: Part): Pin[] {
  return part.electrical?.pins ?? [];
}

/** Compute explicit local 2D pin coordinates for a component footprint. */
export function computePinAnchors(part: Part | undefined): Record<string, PinAnchor> {
  if (!part) return {};
  const { w, h } = footprintSize(part);
  const pins = allPins(part);
  const ids = pins.map((p) => p.id);
  const id = part.id;

  // Canonical per-part port layout. The same side/order map drives the generated
  // top & bottom graphics, so connection dots sit on the physical connectors.
  const layout = PORT_LAYOUTS[id];
  if (layout) {
    const placed: Record<string, PinAnchor> = {};
    for (const side of ['top', 'bottom', 'left', 'right'] as PortSide[]) {
      const wanted = (layout[side] ?? []).filter((pinId) => ids.includes(pinId));
      if (wanted.length === 0) continue;
      // Dense headers use nearly the full edge; small headers keep a margin.
      const t0 = wanted.length > 10 ? 0.04 : 0.14;
      const t1 = wanted.length > 10 ? 0.96 : 0.86;
      Object.assign(placed, distribute(wanted, side, w, h, t0, t1));
    }
    const missing = ids.filter((pinId) => !placed[pinId]);
    if (missing.length === 0) return placed;
    // Defensive fallback for catalog pins added after the layout was authored.
    const half = Math.ceil(missing.length / 2);
    return {
      ...placed,
      ...distribute(missing.slice(0, half), 'left', w, h, 0.12, 0.88),
      ...distribute(missing.slice(half), 'right', w, h, 0.12, 0.88),
    };
  }

  // Custom reference footprints
  if (id === 'l298n-module') {
    return {
      ...distribute(['12V', 'GND', '5V'].filter((x) => ids.includes(x)), 'top', w, h, 0.25, 0.75),
      ...distribute(['IN1', 'IN2', 'IN3', 'IN4', 'ENA', 'ENB'].filter((x) => ids.includes(x)), 'left', w, h, 0.14, 0.86),
      ...distribute(['OUT1', 'OUT2', 'OUT3', 'OUT4'].filter((x) => ids.includes(x)), 'right', w, h, 0.2, 0.8),
    };
  }
  if (id === 'tb6612fng-module') {
    const left = ['PWMA', 'AIN1', 'AIN2', 'STBY', 'BIN1', 'BIN2', 'PWMB'].filter((x) => ids.includes(x));
    const right = ['GND', 'VCC', 'VM', 'AO1', 'AO2', 'BO1', 'BO2'].filter((x) => ids.includes(x));
    return { ...distribute(left, 'left', w, h), ...distribute(right, 'right', w, h) };
  }
  if (id === 'hc-sr04') return distribute(ids, 'bottom', w, h, 0.16, 0.84);
  if (id === 'sg90-servo' || id === 'mg996r-servo') return distribute(ids, 'bottom', w, h, 0.2, 0.8);
  if (id === 'tt-gear-motor') return distribute(ids, 'right', w, h, 0.35, 0.65);
  if (id.startsWith('battery-') || id === 'lipo-battery-3v7') return distribute(ids, 'right', w, h, 0.3, 0.7);

  // Boards
  if (part.electrical.boardRules) {
    if (ids.length > 40) {
      // Large boards (e.g. Mega): split across all four edges.
      const q = Math.ceil(ids.length / 4);
      return {
        ...distribute(ids.slice(0, q), 'top', w, h, 0.06, 0.94),
        ...distribute(ids.slice(q, q * 2), 'bottom', w, h, 0.06, 0.94),
        ...distribute(ids.slice(q * 2, q * 3), 'left', w, h, 0.06, 0.94),
        ...distribute(ids.slice(q * 3), 'right', w, h, 0.06, 0.94),
      };
    }
    const digital = ids.filter((x) => /^D\d+$/.test(x) || /^GP\d+$/.test(x) || /^GPIO\d+$/.test(x));
    const analog = ids.filter((x) => /^A\d+$/.test(x) || /^GP2[6-9]$/.test(x));
    const rest = ids.filter((x) => !digital.includes(x) && !analog.includes(x));
    if (id.includes('uno') || id.includes('nano')) {
      return {
        ...distribute(digital, 'top', w, h, 0.12, 0.88),
        ...distribute(analog, 'bottom', w, h, 0.12, 0.88),
        ...distribute(rest, 'left', w, h, 0.2, 0.8),
      };
    }
    const half = Math.ceil(ids.length / 2);
    return {
      ...distribute(ids.slice(0, half), 'left', w, h, 0.08, 0.92),
      ...distribute(ids.slice(half), 'right', w, h, 0.08, 0.92),
    };
  }

  // Generic fallback modules: small headers along the bottom, larger modules split L/R.
  if (ids.length <= 6) return distribute(ids, 'bottom', w, h, 0.14, 0.86);
  const half = Math.ceil(ids.length / 2);
  return {
    ...distribute(ids.slice(0, half), 'left', w, h, 0.08, 0.92),
    ...distribute(ids.slice(half), 'right', w, h, 0.08, 0.92),
  };
}

export function pinAnchor(part: Part | undefined, pinId: string): PinAnchor | null {
  const anchors = computePinAnchors(part);
  return anchors[pinId] ?? null;
}

function Silkscreen({ text, y, size = 8.5, fill = '#f8fafc' }: { text: string; y: number; size?: number; fill?: string }) {
  return (
    <text x={0} y={y} textAnchor="middle" fontSize={size} fontFamily="'JetBrains Mono', monospace" fontWeight={700} fill={fill} letterSpacing={0.3}>
      {text}
    </text>
  );
}

/** Top-down 2D hardware silhouette for a part, centered on (0, 0). */
export function FootprintBody({ part }: { part: Part }) {
  const { w, h } = footprintSize(part);
  const id = part.id;

  if (id === 'arduino-uno-r3' || id === 'arduino-uno-r4-wifi') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={7} fill="#0e7490" stroke="#155e75" strokeWidth={1.4} />
        <rect x={-w / 2 + 6} y={-h / 2 + 6} width={w - 12} height={h - 12} rx={4} fill="none" stroke="#67e8f9" strokeOpacity={0.35} strokeWidth={0.8} />
        {/* USB-B + barrel jack on left edge */}
        <rect x={-w / 2 - 10} y={-h / 2 + 14} width={30} height={34} rx={2} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
        <rect x={-w / 2 - 8} y={h / 2 - 48} width={26} height={30} rx={2} fill="#1f2937" stroke="#0f172a" strokeWidth={1} />
        <circle cx={-w / 2 + 6} cy={h / 2 - 33} r={5} fill="#374151" />
        {/* ATmega DIP */}
        <rect x={-14} y={6} width={74} height={26} rx={2} fill="#111827" stroke="#374151" strokeWidth={1} />
        {Array.from({ length: 14 }).map((_, i) => (
          <rect key={i} x={-10 + i * 5} y={1} width={2} height={6} fill="#cbd5e1" />
        ))}
        {Array.from({ length: 14 }).map((_, i) => (
          <rect key={`b${i}`} x={-10 + i * 5} y={31} width={2} height={6} fill="#cbd5e1" />
        ))}
        {/* Crystal + reset */}
        <rect x={-w / 2 + 42} y={-h / 2 + 24} width={22} height={10} rx={5} fill="#cbd5e1" stroke="#64748b" strokeWidth={0.8} />
        <circle cx={-w / 2 + 22} cy={-h / 2 + 16} r={5} fill="#f87171" stroke="#991b1b" strokeWidth={0.8} />
        {/* Pin headers */}
        <rect x={-w / 2 + 14} y={-h / 2 + 2} width={w - 28} height={9} fill="#111827" opacity={0.75} />
        <rect x={-w / 2 + 14} y={h / 2 - 11} width={w - 28} height={9} fill="#111827" opacity={0.75} />
        <rect x={-w / 2 + 2} y={-h / 2 + 44} width={9} height={h - 88} fill="#111827" opacity={0.75} />
        <Silkscreen text="ARDUINO UNO R3" y={-h / 2 + 44} size={9} />
        <Silkscreen text="BREADBOX · 1:1 mm" y={h / 2 - 22} size={6.5} fill="#a5f3fc" />
      </g>
    );
  }

  if (id === 'arduino-nano-v3') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={6} fill="#1d4ed8" stroke="#1e3a8a" strokeWidth={1.4} />
        <rect x={-w / 2 - 8} y={-h / 2 + 18} width={22} height={26} rx={2} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
        <rect x={-18} y={-6} width={54} height={22} rx={2} fill="#111827" />
        {Array.from({ length: 14 }).map((_, i) => (
          <rect key={i} x={-14 + i * 4} y={-10} width={1.6} height={5} fill="#cbd5e1" />
        ))}
        <rect x={-w / 2 + 12} y={-h / 2 + 2} width={w - 24} height={8} fill="#111827" opacity={0.8} />
        <rect x={-w / 2 + 12} y={h / 2 - 10} width={w - 24} height={8} fill="#111827" opacity={0.8} />
        <rect x={-w / 2 + 2} y={-h / 2 + 30} width={8} height={h - 60} fill="#111827" opacity={0.8} />
        <Silkscreen text="NANO V3" y={-h / 2 + 28} size={8.5} />
        <circle cx={w / 2 - 22} cy={-h / 2 + 22} r={4} fill="#f87171" stroke="#991b1b" strokeWidth={0.7} />
      </g>
    );
  }

  if (id === 'esp32-devkit-v1' || id.startsWith('esp32')) {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={6} fill="#111827" stroke="#374151" strokeWidth={1.4} />
        {/* WROOM shield + antenna */}
        <rect x={-w / 2 + 16} y={-h / 2 + 12} width={w - 32} height={h - 44} rx={3} fill="#9ca3af" stroke="#4b5563" strokeWidth={1} />
        <path d={`M ${-w / 2 + 30} ${-h / 2 + 6} h ${w - 60} v 10 h ${-(w - 60)} z`} fill="#374151" />
        <path d={`M ${-w / 2 + 42} ${-h / 2 + 8} h 12 v 6 h 12 v -6 h 12 v 6 h 12 v -6 h 12`} fill="none" stroke="#d1d5db" strokeWidth={1.2} />
        <rect x={-22} y={h / 2 - 26} width={44} height={20} rx={2} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
        <rect x={-w / 2 + 2} y={-h / 2 + 10} width={8} height={h - 20} fill="#eab308" opacity={0.85} />
        <rect x={w / 2 - 10} y={-h / 2 + 10} width={8} height={h - 20} fill="#eab308" opacity={0.85} />
        <text x={0} y={-4} textAnchor="middle" fontSize={9} fontFamily="'JetBrains Mono', monospace" fontWeight={700} fill="#1f2937">ESP32</text>
        <text x={0} y={8} textAnchor="middle" fontSize={7} fontFamily="'JetBrains Mono', monospace" fill="#374151">DEVKIT V1</text>
        <circle cx={-w / 2 + 26} cy={h / 2 - 20} r={3.5} fill="#f87171" />
        <circle cx={w / 2 - 26} cy={h / 2 - 20} r={3.5} fill="#38bdf8" />
      </g>
    );
  }

  if (id === 'raspberry-pi-pico') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={5} fill="#7c3aed" stroke="#5b21b6" strokeWidth={1.4} />
        <rect x={-w / 2 - 8} y={-h / 2 + 24} width={22} height={30} rx={2} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
        <rect x={-14} y={-10} width={30} height={24} rx={2} fill="#111827" />
        <text x={1} y={6} textAnchor="middle" fontSize={6} fontFamily="'JetBrains Mono', monospace" fill="#e5e7eb">RP2040</text>
        <rect x={-w / 2 + 2} y={-h / 2 + 12} width={8} height={h - 24} fill="#facc15" opacity={0.85} />
        <rect x={w / 2 - 10} y={-h / 2 + 12} width={8} height={h - 24} fill="#facc15" opacity={0.85} />
        <circle cx={w / 2 - 24} cy={-h / 2 + 18} r={4} fill="#f87171" />
        <Silkscreen text="PICO" y={h / 2 - 20} size={9} />
      </g>
    );
  }

  if (id === 'l298n-module') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={6} fill="#1e40af" stroke="#1e3a8a" strokeWidth={1.4} />
        {/* Heatsink */}
        <rect x={-30} y={-h / 2 + 22} width={60} height={52} rx={2} fill="#111827" />
        {Array.from({ length: 8 }).map((_, i) => (
          <rect key={i} x={-28 + i * 7.5} y={-h / 2 + 26} width={4} height={44} fill="#4b5563" />
        ))}
        {/* Screw terminals */}
        <rect x={-w / 2 + 18} y={-h / 2 + 2} width={46} height={14} rx={2} fill="#2563eb" stroke="#93c5fd" strokeWidth={0.8} />
        <rect x={w / 2 - 68} y={h / 2 - 22} width={48} height={14} rx={2} fill="#2563eb" stroke="#93c5fd" strokeWidth={0.8} />
        {Array.from({ length: 3 }).map((_, i) => (
          <circle key={i} cx={-w / 2 + 27 + i * 14} cy={-h / 2 + 9} r={3.2} fill="#d1d5db" stroke="#475569" strokeWidth={0.7} />
        ))}
        <Silkscreen text="L298N" y={h / 2 - 34} size={11} />
        <Silkscreen text="DUAL H-BRIDGE" y={h / 2 - 23} size={6.5} fill="#bfdbfe" />
      </g>
    );
  }

  if (id === 'tb6612fng-module') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={5} fill="#0f766e" stroke="#115e59" strokeWidth={1.4} />
        <rect x={-22} y={-16} width={44} height={32} rx={2} fill="#111827" />
        <Silkscreen text="TB6612FNG" y={4} size={8} />
        <Silkscreen text="2× H-BRIDGE" y={22} size={6} fill="#99f6e4" />
      </g>
    );
  }

  if (id === 'hc-sr04') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={6} fill="#1d4ed8" stroke="#1e3a8a" strokeWidth={1.4} />
        <circle cx={-34} cy={-4} r={22} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.5} />
        <circle cx={-34} cy={-4} r={16} fill="#334155" />
        <circle cx={34} cy={-4} r={22} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.5} />
        <circle cx={34} cy={-4} r={16} fill="#334155" />
        <circle cx={-34} cy={-4} r={10} fill="#1f2937" stroke="#94a3b8" strokeWidth={0.8} />
        <circle cx={34} cy={-4} r={10} fill="#1f2937" stroke="#94a3b8" strokeWidth={0.8} />
        <rect x={-8} y={-14} width={16} height={20} rx={2} fill="#e2e8f0" stroke="#64748b" strokeWidth={0.8} />
        <text x={-34} y={20} textAnchor="middle" fontSize={6} fontFamily="'JetBrains Mono', monospace" fill="#bfdbfe">T</text>
        <text x={34} y={20} textAnchor="middle" fontSize={6} fontFamily="'JetBrains Mono', monospace" fill="#bfdbfe">R</text>
        <Silkscreen text="HC-SR04" y={h / 2 - 20} size={7.5} />
      </g>
    );
  }

  if (id === 'sg90-servo' || id === 'mg996r-servo') {
    const bw = id === 'mg996r-servo' ? 76 : 62;
    const bh = id === 'mg996r-servo' ? 92 : 78;
    return (
      <g>
        {/* Mounting tabs */}
        <rect x={-w / 2 + 2} y={-14} width={w - 4} height={28} rx={4} fill="#3b82f6" stroke="#1d4ed8" strokeWidth={1} />
        <circle cx={-w / 2 + 12} cy={0} r={3.5} fill="#e5e7eb" stroke="#64748b" strokeWidth={0.8} />
        <circle cx={w / 2 - 12} cy={0} r={3.5} fill="#e5e7eb" stroke="#64748b" strokeWidth={0.8} />
        <rect x={-bw / 2} y={-bh / 2} width={bw} height={bh} rx={5} fill="#2563eb" stroke="#1e40af" strokeWidth={1.4} />
        <circle cx={0} cy={-10} r={16} fill="#e5e7eb" stroke="#64748b" strokeWidth={1.2} />
        <circle cx={0} cy={-10} r={4} fill="#334155" />
        <path d="M 0 -10 L 22 -24" stroke="#f8fafc" strokeWidth={6} strokeLinecap="round" />
        <Silkscreen text={id === 'mg996r-servo' ? 'MG996R' : 'SG90'} y={bh / 2 - 12} size={8} />
      </g>
    );
  }

  if (id === 'tt-gear-motor') {
    return (
      <g>
        {/* Wheel */}
        <circle cx={-42} cy={0} r={44} fill="#1f2937" stroke="#0f172a" strokeWidth={1.5} />
        <circle cx={-42} cy={0} r={34} fill="#f8fafc" stroke="#94a3b8" strokeWidth={1} />
        <circle cx={-42} cy={0} r={10} fill="#eab308" stroke="#a16207" strokeWidth={1} />
        {/* Yellow gearbox */}
        <rect x={-8} y={-26} width={68} height={52} rx={5} fill="#eab308" stroke="#a16207" strokeWidth={1.4} />
        <circle cx={18} cy={0} r={12} fill="#fde047" stroke="#a16207" strokeWidth={0.8} />
        {/* Motor can */}
        <rect x={w / 2 - 48} y={-18} width={46} height={36} rx={8} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.2} />
        <rect x={w / 2 - 18} y={-8} width={8} height={16} rx={1} fill="#94a3b8" />
        <Silkscreen text="TT MOTOR" y={h / 2 - 10} size={8} fill="#1f2937" />
      </g>
    );
  }

  if (id.startsWith('battery-') || id === 'lipo-battery-3v7') {
    const cells = id === 'battery-4xaa' ? 4 : id === 'battery-9v-pp3' || id === 'lipo-battery-3v7' ? 1 : 2;
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={8} fill="#1f2937" stroke="#0f172a" strokeWidth={1.5} />
        {Array.from({ length: cells }).map((_, i) => {
          const cw = cells === 1 ? w - 22 : (w - 22) / cells - 6;
          const x = cells === 1 ? -w / 2 + 11 : -w / 2 + 11 + i * (cw + 6);
          return (
            <g key={i}>
              <rect x={x} y={-h / 2 + 12} width={cw} height={h - 24} rx={8} fill={i % 2 === 0 ? '#dc2626' : '#2563eb'} stroke="#0f172a" strokeWidth={1} />
              <rect x={x + cw * 0.2} y={-h / 2 + 14} width={cw * 0.6} height={8} rx={3} fill="#f8fafc" opacity={0.85} />
            </g>
          );
        })}
        <Silkscreen text={id === 'battery-2s-18650' ? '2S 18650 · 7.4V' : part.name.toUpperCase().slice(0, 14)} y={h / 2 - 12} size={7.5} />
      </g>
    );
  }

  if (id === 'relay-module-5v') {
    return (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={5} fill="#1e40af" stroke="#1e3a8a" strokeWidth={1.4} />
        <rect x={-w / 2 + 14} y={-h / 2 + 14} width={58} height={44} rx={3} fill="#2563eb" stroke="#93c5fd" strokeWidth={1} />
        <rect x={w / 2 - 46} y={-h / 2 + 16} width={30} height={24} rx={2} fill="#111827" />
        <Silkscreen text="RELAY 5V" y={h / 2 - 18} size={8} />
      </g>
    );
  }

  // Universal fallback hardware module card
  const catColors: Record<string, string> = {
    board: '#0e7490',
    driver: '#1e40af',
    sensor: '#0f766e',
    actuator: '#b45309',
    display: '#4c1d95',
    power: '#991b1b',
    connectivity: '#3730a3',
    passive: '#57534e',
    mechanical: '#334155',
  };
  const bg = catColors[part.category] ?? '#334155';
  return (
    <g>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={7} fill="#fbfbf9" stroke="#b9b9b1" strokeWidth={1.3} />
      <rect x={-w / 2} y={-h / 2} width={w} height={24} rx={7} fill={bg} />
      <rect x={-w / 2} y={-h / 2 + 12} width={w} height={12} fill={bg} />
      <text
        x={-w / 2 + 8}
        y={-h / 2 + 16}
        fontSize={w < 130 ? 6.8 : 8}
        fontFamily="'JetBrains Mono', monospace"
        fontWeight={700}
        fill="#ffffff"
      >
        {part.name.toUpperCase().slice(0, w < 130 ? 15 : 20)}
      </text>
      <text x={w / 2 - 10} y={-h / 2 + 16} textAnchor="end" fontSize={6.5} fontFamily="'JetBrains Mono', monospace" fill="#e2e8f0">
        {part.category.toUpperCase()}
      </text>
      <rect x={-w / 2 + 14} y={-h / 2 + 36} width={w - 28} height={h - 58} rx={3} fill="#eceae4" stroke="#d4d4cc" strokeWidth={0.8} />
      <text x={0} y={4} textAnchor="middle" fontSize={8} fontFamily="'JetBrains Mono', monospace" fill="#5c5c57">
        {part.electrical.pins.length} PINS · {part.mechanical.bbox[0]}×{part.mechanical.bbox[1]} mm
      </text>
    </g>
  );
}
