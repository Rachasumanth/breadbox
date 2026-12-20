import { useState, type ReactNode } from 'react';

const INK = '#1A1A1A';
const INK2 = '#4B4B46';

function Shadow({ cx = 60 }: { cx?: number }) {
  return <ellipse cx={cx} cy="78" rx="38" ry="5" fill="#1A1A1A" opacity="0.09" />;
}

function PinRow({ x, y, n = 6, dx = 7, len = 7, vertical = false }: { x: number; y: number; n?: number; dx?: number; len?: number; vertical?: boolean }) {
  return (
    <g stroke="#C8C8C0" strokeWidth="2.2" strokeLinecap="round">
      {Array.from({ length: n }).map((_, i) => (
        <line key={i} x1={vertical ? x : x + i * dx} y1={vertical ? y + i * dx : y} x2={vertical ? x : x + i * dx} y2={vertical ? y + i * dx + len : y + len} />
      ))}
    </g>
  );
}

function art(id: string, color: string): ReactNode {
  switch (id) {
    case 'arduino-uno-r3':
    case 'arduino-nano-v3': {
      const nano = id === 'arduino-nano-v3';
      return (
        <>
          <Shadow />
          <path d={nano ? 'M22 40l40-18 38 12-38 20-40-14z' : 'M12 44l46-22 50 14-44 26-52-18z'} fill="#0e7c86" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <path d={nano ? 'M22 40l40-18 38 12-38 14-40-8z' : 'M12 44l46-22 50 14-44 18-52-10z'} fill="#12909c" opacity="0.75" />
          <path d={nano ? 'M30 34l30 9 26-10' : 'M22 42l38 12 38-12'} fill="none" stroke="#0a5a63" strokeWidth="1.2" />
          {!nano && (
            <>
              <rect x="64" y="32" width="30" height="18" rx="2" transform="rotate(14 64 32)" fill="#23282e" stroke={INK} strokeWidth="1.4" />
              <rect x="70" y="36" width="18" height="9" rx="1.5" transform="rotate(14 70 36)" fill="#8f98a3" />
              <rect x="14" y="38" width="17" height="14" rx="1.5" transform="rotate(-24 14 38)" fill="#c9ced4" stroke={INK} strokeWidth="1.3" />
              <circle cx="33" cy="53" r="3" fill="#f1f1ec" stroke={INK} strokeWidth="1.2" />
              <circle cx="24" cy="59" r="2" fill="#1A1A1A" />
            </>
          )}
          {nano && <rect x="46" y="30" width="20" height="12" rx="1.5" transform="rotate(14 46 30)" fill="#23282e" stroke={INK} strokeWidth="1.2" />}
          <PinRow x={nano ? 28 : 20} y={nano ? 44 : 55} n={nano ? 9 : 11} dx={nano ? 6 : 6.2} len={5} />
          <PinRow x={nano ? 34 : 30} y={nano ? 24 : 26} n={nano ? 9 : 10} dx={nano ? 6 : 6.2} len={-4} />
          <circle cx={nano ? 30 : 24} cy={nano ? 32 : 32} r="2" fill="#ffb02e" />
        </>
      );
    }
    case 'esp32-devkit-v1':
      return (
        <>
          <Shadow cx={58} />
          <path d="M28 22l44-8 26 16-42 12-28-20z" fill="#1f2937" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M28 22l44-8 26 16-42 10-28-18z" fill="#2b3644" />
          <path d="M40 20l22-4 24 13-22 6-24-15z" fill="#b9c0c8" stroke={INK} strokeWidth="1.2" />
          <path d="M46 20l16-3 18 10-16 4-18-11z" fill="#d7dce1" />
          <path d="M84 22l-6 2 6 3 6-2-6-3z" fill="#f0f0ec" stroke={INK} strokeWidth="1" />
          <rect x="48" y="46" width="26" height="12" rx="2" transform="rotate(-14 48 46)" fill="#0f141b" stroke={INK} strokeWidth="1.3" />
          <circle cx="66" cy="56" r="3" fill="#39424e" />
          <PinRow x={34} y={27} n={10} dx={5} len={5} />
          <PinRow x={30} y={31} n={10} dx={5} len={5} vertical />
          <PinRow x={96} y={28} n={8} dx={3.6} len={4} vertical />
        </>
      );
    case 'raspberry-pi-pico':
      return (
        <>
          <Shadow />
          <path d="M22 32l52-14 28 14-52 18-28-18z" fill="#7a1f3d" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M22 32l52-14 28 14-52 14-28-14z" fill="#8f2749" />
          <rect x="48" y="30" width="22" height="12" rx="2" transform="rotate(-10 48 30)" fill="#2a2f35" stroke={INK} strokeWidth="1.2" />
          <rect x="80" y="30" width="12" height="8" rx="1.5" transform="rotate(-10 80 30)" fill="#c9ced4" stroke={INK} strokeWidth="1.2" />
          <circle cx="34" cy="32" r="2.2" fill="#ffb02e" />
          <PinRow x={26} y={36} n={11} dx={4.6} len={4} />
          <PinRow x={30} y={26} n={11} dx={4.6} len={-3.5} />
        </>
      );
    case 'l298n-module':
      return (
        <>
          <Shadow />
          <path d="M14 44l40-18 50 14-42 24-48-20z" fill="#b33a3a" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M14 44l40-18 50 14-42 18-48-14z" fill="#c84848" />
          <path d="M50 22l16 10 6 22-16-10-6-22z" fill="#1b1e22" stroke={INK} strokeWidth="1.4" />
          <path d="M56 24l10 6 5 17-10-6-5-17z" fill="#2e343b" />
          <rect x="22" y="36" width="12" height="10" rx="1.5" transform="rotate(-24 22 36)" fill="#2f6fd0" stroke={INK} strokeWidth="1.2" />
          <rect x="84" y="44" width="14" height="12" rx="1.5" transform="rotate(14 84 44)" fill="#2f6fd0" stroke={INK} strokeWidth="1.2" />
          <ellipse cx="74" cy="52" rx="5" ry="7" fill="#3b3f46" stroke={INK} strokeWidth="1.2" />
          <ellipse cx="74" cy="49" rx="4" ry="2.4" fill="#c9ced4" />
          <PinRow x={28} y={34} n={5} dx={5} len={-5} />
        </>
      );
    case 'tb6612fng-module':
      return (
        <>
          <Shadow />
          <path d="M24 38l40-14 38 14-38 18-40-18z" fill="#3f8f5a" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <rect x="48" y="32" width="22" height="13" rx="2" transform="rotate(-8 48 32)" fill="#1d2228" stroke={INK} strokeWidth="1.2" />
          <PinRow x={28} y={42} n={8} dx={6} len={4} />
          <PinRow x={34} y={26} n={8} dx={6} len={-4} />
          <circle cx="36" cy="36" r="2" fill="#ffb02e" />
        </>
      );
    case 'tt-gear-motor':
      return (
        <>
          <Shadow />
          <rect x="26" y="30" width="26" height="26" rx="4" transform="rotate(-8 26 30)" fill="#f0c000" stroke={INK} strokeWidth="1.6" />
          <path d="M34 36l10-2M36 44l12-2M37 52l11-2" stroke="#b58c00" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="76" cy="48" r="24" fill="#2b2b2b" stroke={INK} strokeWidth="1.6" />
          <circle cx="76" cy="48" r="16" fill="#f0c000" stroke={INK} strokeWidth="1.4" />
          <circle cx="76" cy="48" r="6" fill="#d9a900" stroke={INK} strokeWidth="1.2" />
          <path d="M76 32v8M76 56v8M60 48h8M84 48h8M65 37l5 5M87 59l-5-5M87 37l-5 5M65 59l5-5" stroke="#2b2b2b" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M30 30v-8h14" fill="none" stroke="#b33a3a" strokeWidth="1.6" />
        </>
      );
    case 'sg90-servo':
      return (
        <>
          <Shadow />
          <rect x="36" y="26" width="34" height="38" rx="3" transform="rotate(-6 36 26)" fill="#2f6fb0" stroke={INK} strokeWidth="1.6" />
          <path d="M42 34h22v16H42z" fill="#3f85cc" opacity="0.7" />
          <circle cx="56" cy="24" r="9" fill="#e8e8e2" stroke={INK} strokeWidth="1.4" />
          <circle cx="56" cy="24" r="3.4" fill="#c9c9c2" stroke={INK} strokeWidth="1.2" />
          <path d="M56 24l22-12 3 4-20 14" fill="#f4f4f0" stroke={INK} strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M40 64c-8 8 4 14 14 10" fill="none" stroke="#5c5c57" strokeWidth="1.6" />
          <path d="M38 34h8M38 40h8" stroke="#1A1A1A" strokeWidth="1.4" />
        </>
      );
    case 'hc-sr04':
      return (
        <>
          <Shadow />
          <rect x="18" y="22" width="84" height="46" rx="4" fill="#1c4f9c" stroke={INK} strokeWidth="1.6" />
          <rect x="22" y="26" width="76" height="10" rx="2" fill="#2a63b8" opacity="0.8" />
          <circle cx="40" cy="50" r="15" fill="#c9ced4" stroke={INK} strokeWidth="1.6" />
          <circle cx="40" cy="50" r="10" fill="#8d96a1" />
          <circle cx="40" cy="50" r="5.5" fill="#4b535c" />
          <circle cx="80" cy="50" r="15" fill="#c9ced4" stroke={INK} strokeWidth="1.6" />
          <circle cx="80" cy="50" r="10" fill="#8d96a1" />
          <circle cx="80" cy="50" r="5.5" fill="#4b535c" />
          <circle cx="26" cy="30" r="1.6" fill="#e8e8e2" />
          <circle cx="94" cy="30" r="1.6" fill="#e8e8e2" />
          <PinRow x={26} y={68} n={4} dx={9} len={7} />
        </>
      );
    case 'battery-2s-18650':
      return (
        <>
          <Shadow />
          <path d="M18 34l40-14 44 12-40 18-44-16z" fill="#2e7d32" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M18 34l40-14 44 12-40 14-44-12z" fill="#38993d" />
          <path d="M30 34l30-10 12 4-30 10-12-4z" fill="#ff9d2e" stroke={INK} strokeWidth="1.3" />
          <path d="M52 42l30-10 12 4-30 10-12-4z" fill="#ffb347" stroke={INK} strokeWidth="1.3" />
          <path d="M66 22l12 4-6 2-12-4 6-2z" fill="#e8e8e2" stroke={INK} strokeWidth="1" />
          <path d="M28 50l40 14 30-10" fill="none" stroke="#1e5c22" strokeWidth="1.4" />
          <path d="M44 30l-4 2M68 40l-4 2" stroke="#1A1A1A" strokeWidth="1.4" />
          <PinRow x={58} y={54} n={2} dx={8} len={7} />
        </>
      );
    case 'battery-9v-pp3':
      return (
        <>
          <Shadow />
          <rect x="36" y="22" width="48" height="48" rx="5" fill="#3a3a3a" stroke={INK} strokeWidth="1.6" />
          <rect x="42" y="28" width="36" height="24" rx="3" fill="#4a4a4a" />
          <circle cx="48" cy="22" r="5" fill="#c9ced4" stroke={INK} strokeWidth="1.3" />
          <circle cx="72" cy="22" r="5" fill="#c9ced4" stroke={INK} strokeWidth="1.3" />
          <path d="M46 60h28M52 54h16" stroke="#ff9d2e" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case 'battery-4xaa':
      return (
        <>
          <Shadow />
          <rect x="18" y="30" width="84" height="36" rx="5" fill="#444" stroke={INK} strokeWidth="1.6" />
          <rect x="26" y="36" width="30" height="10" rx="4" fill="#e0b400" stroke={INK} strokeWidth="1.2" />
          <rect x="64" y="36" width="30" height="10" rx="4" fill="#e0b400" stroke={INK} strokeWidth="1.2" />
          <rect x="26" y="50" width="30" height="10" rx="4" fill="#ff9d2e" stroke={INK} strokeWidth="1.2" />
          <rect x="64" y="50" width="30" height="10" rx="4" fill="#ff9d2e" stroke={INK} strokeWidth="1.2" />
        </>
      );
    case 'usb-power-5v':
      return (
        <>
          <Shadow />
          <rect x="26" y="34" width="40" height="24" rx="4" fill="#6b6b66" stroke={INK} strokeWidth="1.6" />
          <rect x="66" y="38" width="16" height="16" rx="2" fill="#c9ced4" stroke={INK} strokeWidth="1.4" />
          <path d="M42 34V20h36" fill="none" stroke="#2b2b2b" strokeWidth="3" strokeLinecap="round" />
          <path d="M78 20h14v10H78z" fill="#2f6fd0" stroke={INK} strokeWidth="1.4" />
        </>
      );
    case 'ssd1306-oled-i2c':
      return (
        <>
          <Shadow />
          <rect x="18" y="24" width="84" height="42" rx="4" fill="#1d4c9a" stroke={INK} strokeWidth="1.6" />
          <rect x="26" y="30" width="66" height="26" rx="2" fill="#0b1218" stroke={INK} strokeWidth="1.2" />
          <path d="M34 38h18M34 44h28M34 50h12" stroke="#8fe3ff" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
          <circle cx="24" cy="60" r="2" fill="#e0b400" />
          <PinRow x={34} y={66} n={4} dx={9} len={8} />
        </>
      );
    case 'lcd-16x2-i2c':
      return (
        <>
          <Shadow />
          <rect x="12" y="24" width="96" height="42" rx="4" fill="#1b4d2e" stroke={INK} strokeWidth="1.6" />
          <rect x="20" y="30" width="80" height="28" rx="2" fill="#6fbf73" stroke={INK} strokeWidth="1.2" />
          <g fill="#1b4d2e">
            {Array.from({ length: 2 }).map((_, r) =>
              Array.from({ length: 12 }).map((_, c) => <rect key={`${r}-${c}`} x={25 + c * 6} y={36 + r * 11} width="3.4" height="5" rx="0.6" opacity="0.72" />),
            )}
          </g>
          <PinRow x={38} y={66} n={4} dx={9} len={7} />
        </>
      );
    case 'dht11':
    case 'dht22':
      return (
        <>
          <Shadow />
          <rect x="34" y="24" width="52" height="46" rx="5" fill={id === 'dht22' ? '#eef2f4' : '#2f86b8'} stroke={INK} strokeWidth="1.6" />
          <rect x="42" y="32" width="36" height="30" rx="3" fill={id === 'dht22' ? '#dbe3e8' : '#3f97c9'} stroke={INK} strokeWidth="1.1" />
          <g fill={id === 'dht22' ? '#b9c4cb' : '#1e5f85'}>
            {Array.from({ length: 4 }).map((_, r) =>
              Array.from({ length: 4 }).map((_, c) => <circle key={`${r}-${c}`} cx={48 + c * 8} cy={38 + r * 6.5} r="1.8" />),
            )}
          </g>
          <PinRow x={44} y={70} n={3} dx={12} len={9} />
        </>
      );
    case 'ir-line-sensor':
      return (
        <>
          <Shadow />
          <rect x="24" y="34" width="72" height="24" rx="4" fill="#2c7c3c" stroke={INK} strokeWidth="1.6" />
          <circle cx="40" cy="46" r="6" fill="#1a1a1a" />
          <circle cx="40" cy="46" r="2.4" fill="#8fe3ff" />
          <circle cx="80" cy="46" r="6" fill="#1a1a1a" />
          <circle cx="80" cy="46" r="2.4" fill="#ff8a8a" />
          <rect x="52" y="38" width="16" height="16" rx="2" fill="#1d2228" stroke={INK} strokeWidth="1.1" />
          <PinRow x={34} y={58} n={3} dx={14} len={9} />
        </>
      );
    case 'soil-moisture-sensor':
      return (
        <>
          <Shadow />
          <path d="M28 56h12v14l-6-4-6 4V56zM44 56h12v14l-6-4-6 4V56z" fill="#b08a4f" stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="22" y="28" width="52" height="28" rx="4" fill="#6b4f2a" stroke={INK} strokeWidth="1.6" />
          <rect x="30" y="34" width="22" height="16" rx="2" fill="#23282e" stroke={INK} strokeWidth="1.1" />
          <circle cx="62" cy="38" r="4" fill="#2f6fd0" stroke={INK} strokeWidth="1.1" />
          <path d="M74 42h22v-6h12" fill="none" stroke="#5c5c57" strokeWidth="1.6" />
        </>
      );
    case 'ldr-module':
      return (
        <>
          <Shadow />
          <rect x="22" y="34" width="60" height="26" rx="4" fill="#7a5c2e" stroke={INK} strokeWidth="1.6" />
          <circle cx="42" cy="47" r="9" fill="#e8e8e2" stroke={INK} strokeWidth="1.4" />
          <path d="M37 43l4 4 4-4-4 4 4 4-4-4-4 4 4-4" fill="none" stroke="#b33a3a" strokeWidth="1.6" />
          <circle cx="68" cy="42" r="3" fill="#2f6fd0" stroke={INK} strokeWidth="1.1" />
          <PinRow x={32} y={60} n={3} dx={12} len={9} />
        </>
      );
    case 'push-button':
      return (
        <>
          <Shadow />
          <rect x="34" y="30" width="52" height="38" rx="5" fill="#333" stroke={INK} strokeWidth="1.6" />
          <circle cx="60" cy="48" r="15" fill="#232323" stroke={INK} strokeWidth="1.4" />
          <circle cx="60" cy="46" r="10" fill="#4a4a4a" stroke={INK} strokeWidth="1.2" />
          <circle cx="60" cy="45" r="6" fill="#2f2f2f" />
          <PinRow x={44} y={68} n={2} dx={32} len={8} />
        </>
      );
    case 'piezo-buzzer':
      return (
        <>
          <Shadow />
          <ellipse cx="60" cy="62" rx="30" ry="12" fill="#1b1b1b" stroke={INK} strokeWidth="1.6" />
          <rect x="30" y="38" width="60" height="24" fill="#262626" stroke={INK} strokeWidth="1.6" />
          <ellipse cx="60" cy="38" rx="30" ry="12" fill="#333" stroke={INK} strokeWidth="1.6" />
          <ellipse cx="60" cy="38" rx="6" ry="3" fill="#0d0d0d" />
          <path d="M42 34a24 10 0 0 1 36 0" fill="none" stroke="#555" strokeWidth="1.4" />
          <PinRow x={44} y={70} n={2} dx={32} len={7} />
        </>
      );
    case 'relay-module-5v':
      return (
        <>
          <Shadow />
          <rect x="18" y="28" width="84" height="38" rx="4" fill="#2a5fb0" stroke={INK} strokeWidth="1.6" />
          <rect x="46" y="34" width="34" height="26" rx="2" fill="#2f6fd0" stroke={INK} strokeWidth="1.3" />
          <rect x="52" y="40" width="22" height="14" rx="1.5" fill="#1d4c9a" />
          <rect x="24" y="34" width="14" height="14" rx="1.5" fill="#2f9b62" stroke={INK} strokeWidth="1.2" />
          <circle cx="90" cy="40" r="3" fill="#e02424" />
          <PinRow x={28} y={66} n={3} dx={12} len={8} />
        </>
      );
    case 'pump-5v-mini':
      return (
        <>
          <Shadow />
          <rect x="30" y="34" width="42" height="32" rx="8" fill="#4b8bbf" stroke={INK} strokeWidth="1.6" />
          <ellipse cx="51" cy="34" rx="21" ry="8" fill="#5fa3d8" stroke={INK} strokeWidth="1.4" />
          <path d="M72 46h16v-8h14v8" fill="none" stroke="#6b6b66" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M38 58c6-8 18-8 24 0" fill="none" stroke="#2f6fa0" strokeWidth="1.4" />
          <path d="M46 66v8M56 66v8" stroke="#b33a3a" strokeWidth="1.8" />
        </>
      );
    case 'led-5mm':
      return (
        <>
          <Shadow cx={60} />
          <path d="M44 58V40a16 16 0 0 1 32 0v18H44z" fill="#e23b3b" stroke={INK} strokeWidth="1.6" />
          <path d="M50 40a10 10 0 0 1 10-9" fill="none" stroke="#ffb3b3" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M44 58h32v6H44z" fill="#c22f2f" stroke={INK} strokeWidth="1.4" />
          <path d="M52 64v14M68 64v12" stroke="#8a8a84" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M76 26l4-5M82 34l6-2" stroke="#e02424" strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case 'resistor-220':
      return (
        <>
          <Shadow cx={60} />
          <path d="M16 46h18M86 46h18" stroke="#8a8a84" strokeWidth="2.4" strokeLinecap="round" />
          <rect x="34" y="36" width="52" height="20" rx="9" fill="#d9b77a" stroke={INK} strokeWidth="1.6" />
          <path d="M46 36v20M54 36v20M64 36v20M72 36v20" stroke="#7a4b1e" strokeWidth="2.2" />
          <path d="M72 36v20" stroke="#e0b400" strokeWidth="2.2" />
        </>
      );
    case 'capacitor-470uf':
      return (
        <>
          <Shadow />
          <rect x="38" y="24" width="40" height="42" rx="7" fill="#2b4a7a" stroke={INK} strokeWidth="1.6" />
          <path d="M58 24v42" stroke="#e8e8e2" strokeWidth="6" opacity="0.85" />
          <path d="M50 34h6M50 40h6" stroke="#1A1A1A" strokeWidth="1.6" strokeLinecap="round" />
          <ellipse cx="58" cy="24" rx="20" ry="6" fill="#3d63a0" stroke={INK} strokeWidth="1.4" />
          <path d="M50 66v12M66 66v9" stroke="#8a8a84" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case 'mini-breadboard':
      return (
        <>
          <Shadow />
          <rect x="10" y="26" width="100" height="40" rx="5" fill="#f6f6f1" stroke={INK} strokeWidth="1.6" />
          <path d="M10 46h100" stroke="#d8d8d2" strokeWidth="1.4" />
          <g fill="#8a8a84">
            {Array.from({ length: 14 }).map((_, c) => (
              <g key={c}>
                <rect x={17 + c * 6.4} y="32" width="2.4" height="2.4" rx="0.5" />
                <rect x={17 + c * 6.4} y="39" width="2.4" height="2.4" rx="0.5" />
                <rect x={17 + c * 6.4} y="51" width="2.4" height="2.4" rx="0.5" />
                <rect x={17 + c * 6.4} y="58" width="2.4" height="2.4" rx="0.5" />
              </g>
            ))}
          </g>
          <path d="M14 30h92" stroke="#ff5500" strokeWidth="1.2" strokeDasharray="2 3" opacity="0.5" />
        </>
      );
    case 'caster-wheel':
      return (
        <>
          <Shadow />
          <circle cx="60" cy="50" r="22" fill="#c9ced4" stroke={INK} strokeWidth="1.6" />
          <circle cx="60" cy="50" r="14" fill="#eef0f2" stroke="#8a8a84" strokeWidth="1.2" />
          <circle cx="60" cy="50" r="5" fill="#8a8a84" />
          <path d="M38 34h44v-8H38z" fill="#6b6b66" stroke={INK} strokeWidth="1.4" />
        </>
      );
    default:
      return (
        <>
          <Shadow />
          <rect x="28" y="24" width="64" height="44" rx="6" fill={color} stroke={INK} strokeWidth="1.6" />
          <rect x="40" y="34" width="40" height="24" rx="3" fill="#ffffff" opacity="0.18" />
          <PinRow x={36} y={68} n={6} dx={9} len={7} />
        </>
      );
  }
}

export function PartGlyph({ partId, color, size = 92 }: { partId: string; color?: string; size?: number }) {
  return (
    <svg className="part-glyph" width={size} height={(size * 88) / 120} viewBox="0 0 120 88" aria-hidden="true">
      {art(partId, color ?? '#7d8fa3')}
    </svg>
  );
}

const failedThumbIds = new Set<string>();

/** Real component photo/diagram thumbnail (apps/web/public/parts/<id>.webp), with vector glyph fallback. */
export function PartThumb({ partId, color, size = 88 }: { partId: string; color?: string; size?: number }) {
  const [, setRev] = useState(0);
  if (failedThumbIds.has(partId)) return <PartGlyph partId={partId} color={color} size={size} />;
  return (
    <img
      key={partId}
      className="part-thumb"
      src={`/parts/${partId}.webp`}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        if (!failedThumbIds.has(partId)) {
          failedThumbIds.add(partId);
          setRev((n) => n + 1);
        }
      }}
    />
  );
}

export type TemplateArtKind = 'rover' | 'plant' | 'biped' | 'blank' | 'enclosure' | 'plate';

export function TemplateArt({ kind, size = 120 }: { kind: TemplateArtKind; size?: number }) {
  const stroke = INK;
  let content: ReactNode;
  if (kind === 'rover') {
    content = (
      <>
        <ellipse cx="62" cy="82" rx="42" ry="7" fill="#1A1A1A" opacity="0.08" />
        <path d="M22 54l44-22 42 14-40 26-46-18z" fill="#f3f3ef" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M22 54l44 18 42-20v8L66 80 22 62v-8z" fill="#dcdcd6" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="36" y="38" width="30" height="18" rx="3" transform="rotate(-22 36 38)" fill="#0e7c86" stroke={stroke} strokeWidth="1.4" />
        <rect x="66" y="36" width="22" height="15" rx="2" transform="rotate(16 66 36)" fill="#b33a3a" stroke={stroke} strokeWidth="1.4" />
        <rect x="50" y="28" width="16" height="10" rx="2" transform="rotate(-22 50 28)" fill="#1f2937" stroke={stroke} strokeWidth="1.1" />
        <rect x="20" y="52" width="16" height="10" rx="3" transform="rotate(-22 20 52)" fill="#1c4f9c" stroke={stroke} strokeWidth="1.2" />
        <circle cx="36" cy="66" r="15" fill="#2b2b2b" stroke={stroke} strokeWidth="1.6" />
        <circle cx="36" cy="66" r="8" fill="#e0b400" stroke={stroke} strokeWidth="1.3" />
        <circle cx="88" cy="58" r="15" fill="#2b2b2b" stroke={stroke} strokeWidth="1.6" />
        <circle cx="88" cy="58" r="8" fill="#e0b400" stroke={stroke} strokeWidth="1.3" />
        <path d="M48 42c8 4 14 2 20 6s8 4 14 2" fill="none" stroke="#e02424" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M50 48c8 4 14 0 20 6" fill="none" stroke="#2f6fd0" strokeWidth="1.6" strokeLinecap="round" />
      </>
    );
  } else if (kind === 'plant') {
    content = (
      <>
        <ellipse cx="60" cy="82" rx="36" ry="6" fill="#1A1A1A" opacity="0.08" />
        <path d="M30 58h44l-6 22H36l-6-22z" fill="#c97a4a" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M26 52h52v8H26z" fill="#dd8f5c" stroke={stroke} strokeWidth="1.6" />
        <path d="M52 52V34" stroke="#2f7d3a" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M52 42c-12-2-16-10-14-16 8 0 14 4 14 12" fill="#5fb46b" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M52 38c10-4 18-10 20-18-9-1-16 3-20 12" fill="#5fb46b" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M82 44h16v-10h12v8" fill="none" stroke="#6b6b66" strokeWidth="3" strokeLinecap="round" />
        <rect x="88" y="52" width="22" height="20" rx="4" fill="#4b8bbf" stroke={stroke} strokeWidth="1.4" />
        <rect x="20" y="62" width="22" height="14" rx="2" fill="#1b4d2e" stroke={stroke} strokeWidth="1.2" />
        <circle cx="25" cy="68" r="1.4" fill="#8fe3ff" />
        <circle cx="31" cy="68" r="1.4" fill="#8fe3ff" />
        <circle cx="37" cy="68" r="1.4" fill="#8fe3ff" />
      </>
    );
  } else if (kind === 'biped') {
    content = (
      <>
        <ellipse cx="60" cy="84" rx="30" ry="6" fill="#1A1A1A" opacity="0.08" />
        <rect x="46" y="14" width="28" height="20" rx="4" fill="#f3f3ef" stroke={stroke} strokeWidth="1.6" />
        <rect x="50" y="18" width="12" height="10" rx="1.5" fill="#1f2937" stroke={stroke} strokeWidth="1.1" />
        <circle cx="68" cy="22" r="2" fill="#00B86B" />
        <rect x="44" y="36" width="32" height="14" rx="3" fill="#0e7c86" stroke={stroke} strokeWidth="1.5" />
        <rect x="36" y="50" width="16" height="16" rx="3" fill="#2f6fb0" stroke={stroke} strokeWidth="1.4" />
        <rect x="68" y="50" width="16" height="16" rx="3" fill="#2f6fb0" stroke={stroke} strokeWidth="1.4" />
        <path d="M44 66v14M76 66v14" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
        <path d="M36 80h16M68 80h16" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
        <path d="M52 44c4 3 8 3 12 0" fill="none" stroke="#e02424" strokeWidth="1.5" />
      </>
    );
  } else if (kind === 'enclosure') {
    content = (
      <>
        <ellipse cx="60" cy="80" rx="40" ry="6" fill="#1A1A1A" opacity="0.07" />
        <path d="M18 36l40-18 44 14-40 22-44-18z" fill="#f4f4f0" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M18 36v26l40 18V52L18 36z" fill="#e3e3dd" stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M58 54l44-22v26L58 80V54z" fill="#d6d6cf" stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M24 40l34 14 34-16" fill="none" stroke="#b8b8b0" strokeWidth="1.2" />
        <circle cx="28" cy="48" r="2.2" fill="#f4f4f0" stroke={stroke} strokeWidth="1.1" />
        <circle cx="48" cy="57" r="2.2" fill="#f4f4f0" stroke={stroke} strokeWidth="1.1" />
        <circle cx="66" cy="48" r="2.2" fill="#f4f4f0" stroke={stroke} strokeWidth="1.1" />
        <rect x="74" y="58" width="14" height="6" rx="1" transform="rotate(-26 74 58)" fill="#1A1A1A" opacity="0.35" />
      </>
    );
  } else if (kind === 'plate') {
    content = (
      <>
        <ellipse cx="60" cy="78" rx="42" ry="6" fill="#1A1A1A" opacity="0.07" />
        <path d="M14 50l48-24 46 16-46 26-48-18z" fill="#f4f4f0" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M14 50v8l48 18 46-26v-8L62 68 14 50z" fill="#dcdcd5" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
        <ellipse cx="38" cy="46" rx="5" ry="3.4" fill="#d6d6cf" stroke={stroke} strokeWidth="1.2" />
        <ellipse cx="62" cy="38" rx="5" ry="3.4" fill="#d6d6cf" stroke={stroke} strokeWidth="1.2" />
        <ellipse cx="84" cy="48" rx="5" ry="3.4" fill="#d6d6cf" stroke={stroke} strokeWidth="1.2" />
        <ellipse cx="58" cy="54" rx="6" ry="4" fill="#d6d6cf" stroke={stroke} strokeWidth="1.2" />
        <path d="M28 52l34 12 34-16" fill="none" stroke="#b8b8b0" strokeWidth="1" strokeDasharray="2 3" />
      </>
    );
  } else {
    content = (
      <>
        <rect x="34" y="30" width="52" height="40" rx="8" fill="#f4f4f0" stroke={stroke} strokeWidth="1.7" strokeDasharray="4 4" />
        <path d="M60 42v16M52 50h16" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
      </>
    );
  }
  return (
    <svg className="template-art" width={size} height={(size * 100) / 120} viewBox="0 0 120 100" aria-hidden="true">
      {content}
    </svg>
  );
}

export function BoardGlyph({ kind, size = 96 }: { kind: 'cube' | 'board'; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true">
      <path d="M48 12l28 14v30L48 72 20 56V26L48 12z" fill="#fff" stroke="#1A1A1A" strokeWidth="1.5" />
      <path d="M20 26l28 14 28-14M48 40v32" fill="none" stroke="#1A1A1A" strokeWidth="1.5" />
      <circle cx="48" cy="40" r="4" fill="#FF5500" />
      <path d="M48 40L48 16" stroke="#00B86B" strokeWidth="1.5" />
      <path d="M48 40L24 52" stroke="#E02424" strokeWidth="1.5" />
      <path d="M48 40l24-12" stroke="#2563EB" strokeWidth="1.5" />
      {kind === 'board' ? <rect x="20" y="26" width="10" height="10" fill="#FF5500" opacity="0.25" /> : null}
    </svg>
  );
}
