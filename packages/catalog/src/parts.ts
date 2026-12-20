import type {
  ComponentPackage,
  Pin,
  PinRole,
  PinDirection,
  Vec3,
  BoardRules,
  Offer,
} from '@breadbox/schema';

import { EXTRA_PARTS } from './parts-extra.js';
import { WAVE3_PARTS } from './parts-wave3.js';

const Q0: [number, number, number, number] = [0, 0, 0, 1];
const V = (x: number, y: number, z: number): Vec3 => [x, y, z];
const CHECKED = '2026-12-18T00:00:00.000Z';

type PinOpts = Partial<Omit<Pin, 'id' | 'role' | 'direction'>> & { pos?: Vec3 };

function pin(id: string, role: PinRole, direction: PinDirection, opts: PinOpts = {}): Pin {
  const { pos, ...rest } = opts;
  return {
    id,
    position: pos ?? V(0, 0, 0),
    normal: V(0, 0, 1),
    role,
    direction,
    voltageDomain: 5,
    ...rest,
  };
}

function offer(vendor: 'robocraze' | 'zbotic', sku: string, query: string, priceInr: number): Offer {
  const url =
    vendor === 'robocraze'
      ? `https://robocraze.com/search?q=${encodeURIComponent(query)}`
      : `https://zbotic.in/?s=${encodeURIComponent(query)}`;
  return { vendor, sku: sku, url, priceMinor: Math.round(priceInr * 100), currency: 'INR', inStock: true, checkedAt: CHECKED };
}

const unoRules: BoardRules = {
  boardId: 'arduino-uno-r3',
  mcu: 'ATmega328P',
  logicVoltage: 5,
  brownoutV: 2.7,
  digitalPins: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
  pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
  analogPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  i2c: { sda: 'A4', scl: 'A5' },
  spi: { mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' },
  uart: { tx: 'D1', rx: 'D0' },
  interruptPins: ['D2', 'D3'],
  pinCurrentRecommendedMa: 20,
  pinCurrentAbsoluteMa: 40,
  chipTotalMa: 200,
  rails: [
    { id: '5V', source: 'usb_or_vin_regulator', maxMa: 500, minV: 4.5, note: 'USB ~500 mA; VIN regulator thermally limited' },
    { id: '3V3', source: 'ftdi', maxMa: 50, minV: 3.0, note: '3.3 V comes from the USB-UART bridge; ~50 mA max' },
    { id: 'VIN', source: 'external', minV: 7, maxV: 12, note: 'Recommended 7–12 V; higher can overheat the regulator' },
  ],
};

function unoDigitalPins(): Pin[] {
  const pins: Pin[] = [];
  for (let i = 0; i <= 13; i++) {
    const id = `D${i}`;
    const caps = ['digital'];
    if (unoRules.pwmPins.includes(id)) caps.push('pwm');
    if (unoRules.interruptPins.includes(id)) caps.push('interrupt');
    if (['D10', 'D11', 'D12', 'D13'].includes(id)) caps.push('spi');
    pins.push(
      pin(id, 'gpio', 'io', {
        pos: V(-30 + i * 4.5, 21, 2),
        capabilities: caps,
        voltageDomain: 5,
        fiveVoltTolerant: true,
        maxCurrentMa: 20,
        ...(i === 0 ? { reservedReason: 'UART RX — used by USB serial (upload/serial monitor)' } : {}),
        ...(i === 1 ? { reservedReason: 'UART TX — used by USB serial (upload/serial monitor)' } : {}),
      }),
    );
  }
  return pins;
}

function unoAnalogPins(): Pin[] {
  return ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].map((id, i) =>
    pin(id, 'adc', 'io', {
      pos: V(-30 + i * 4.5, -21, 2),
      capabilities: ['digital', 'adc'],
      voltageDomain: 5,
      fiveVoltTolerant: true,
    }),
  );
}

function unoPowerPins(): Pin[] {
  return [
    pin('5V', 'power', 'power', { pos: V(26, -21, 2), voltageDomain: 5, rail: '5V' }),
    pin('3V3', 'power', 'power', { pos: V(29, -21, 2), voltageDomain: 3.3, rail: '3V3' }),
    pin('VIN', 'power', 'power', { pos: V(23, -21, 2), voltageDomain: 12, rail: 'VIN' }),
    pin('GND1', 'ground', 'power', { pos: V(20, -21, 2), voltageDomain: 0 }),
    pin('GND2', 'ground', 'power', { pos: V(17, -21, 2), voltageDomain: 0 }),
  ];
}

const nanoRules: BoardRules = {
  ...unoRules,
  boardId: 'arduino-nano-v3',
  rails: [
    { id: '5V', source: 'usb_or_vin_regulator', maxMa: 500, minV: 4.5, note: 'USB ~500 mA; VIN regulator thermally limited' },
    { id: '3V3', source: 'ftdi', maxMa: 50, minV: 3.0, note: '3.3 V comes from the USB-UART bridge; ~50 mA max' },
    { id: 'VIN', source: 'external', minV: 7, maxV: 12, note: 'Recommended 7–12 V' },
  ],
};


function makeEsp32DevkitV1(): ComponentPackage {
  const esp32Rules: BoardRules = {
    boardId: 'esp32-devkit-v1',
    mcu: 'ESP32-WROOM-32',
    logicVoltage: 3.3,
    brownoutV: 2.43,
    digitalPins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39', 'TX0', 'RX0'],
    pwmPins: ['GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33'],
    analogPins: ['GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39', 'GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO25', 'GPIO26', 'GPIO27'],
    i2c: { sda: 'GPIO21', scl: 'GPIO22' },
    spi: { mosi: 'GPIO23', miso: 'GPIO19', sck: 'GPIO18', ss: 'GPIO5' },
    uart: { tx: 'TX0', rx: 'RX0' },
    interruptPins: ['GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    pinCurrentRecommendedMa: 12,
    pinCurrentAbsoluteMa: 40,
    chipTotalMa: 200,
    strappingPins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO15'],
    inputOnlyPins: ['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    flashPins: ['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'],
    adc2Pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO25', 'GPIO26', 'GPIO27'],
    rails: [
      { id: '3V3', source: 'usb_or_vin_regulator', maxMa: 600, minV: 3.0, note: '3.3 V rail from the onboard regulator (USB or VIN)' },
      { id: 'VIN', source: 'external', minV: 5, maxV: 12, note: '5 V USB or 5–12 V external supply' },
    ],
  };

  const leftPins = ['3V3', 'GND1', 'GPIO15', 'GPIO2', 'GPIO4', 'GPIO16', 'GPIO17', 'GPIO5', 'GPIO18', 'GPIO19', 'GPIO21', 'RX0', 'TX0', 'GPIO22', 'GPIO23', 'GND2'];
  const rightPins = ['VIN', 'GPIO13', 'GPIO12', 'GPIO14', 'GPIO27', 'GPIO26', 'GPIO25', 'GPIO33', 'GPIO32', 'GPIO35', 'GPIO34', 'GPIO39', 'GPIO36', 'GPIO0', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'];
  const pins: Pin[] = [];
  const strapping = new Set(esp32Rules.strappingPins ?? []);
  const inputOnly = new Set(esp32Rules.inputOnlyPins ?? []);
  const flash = new Set(esp32Rules.flashPins ?? []);
  const adc2 = new Set(esp32Rules.adc2Pins ?? []);
  const adc1 = new Set(['GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39']);

  const mk = (id: string, x: number, y: number): Pin => {
    if (id === '3V3') return pin(id, 'power', 'power', { pos: V(x, y, 2), voltageDomain: 3.3, rail: '3V3' });
    if (id === 'VIN') return pin(id, 'power', 'power', { pos: V(x, y, 2), voltageDomain: 5, rail: 'VIN' });
    if (id.startsWith('GND')) return pin(id, 'ground', 'power', { pos: V(x, y, 2), voltageDomain: 0 });
    const isUart = id === 'TX0' || id === 'RX0';
    const caps = ['digital'];
    if (esp32Rules.pwmPins.includes(id)) caps.push('pwm');
    if (esp32Rules.analogPins.includes(id)) caps.push('adc');
    let reservedReason: string | undefined;
    if (isUart) reservedReason = 'UART0 — used by USB serial (upload/serial monitor)';
    else if (flash.has(id)) reservedReason = 'SPI flash bus — do not connect anything';
    else if (inputOnly.has(id)) reservedReason = 'Input-only pin — no output, no internal pull-up';
    else if (strapping.has(id)) reservedReason = 'Boot strapping pin — sampled at reset';
    return pin(id, id.startsWith('GPIO') && inputOnly.has(id) ? 'adc' : 'gpio', inputOnly.has(id) ? 'in' : 'io', {
      pos: V(x, y, 2),
      capabilities: caps,
      voltageDomain: 3.3,
      fiveVoltTolerant: false,
      maxCurrentMa: inputOnly.has(id) ? undefined : 12,
      ...(reservedReason ? { reservedReason } : {}),
      ...(adc2.has(id) ? {} : {}),
    });
  };

  leftPins.forEach((id, i) => pins.push(mk(id, -17.78 + i * 2.54, -12.7)));
  rightPins.forEach((id, i) => pins.push(mk(id, -24.13 + i * 2.54, 12.7)));

  return {
    schemaVersion: '0.1',
    id: 'esp32-devkit-v1',
    name: 'ESP32 DevKit V1 (30-pin)',
    category: 'board',
    shape: { kind: 'box', size: [51.5, 28, 13], color: '#1f2937' },
    mechanical: {
      model: 'models/esp32-devkit-v1.glb',
      bbox: [51.5, 28, 13],
      massGrams: 10,
      frames: [
        { id: 'mount-tl', type: 'mount', position: V(-21, -10, 0), rotation: Q0 },
        { id: 'mount-tr', type: 'mount', position: V(21, -10, 0), rotation: Q0 },
        { id: 'mount-bl', type: 'mount', position: V(-21, 10, 0), rotation: Q0 },
        { id: 'mount-br', type: 'mount', position: V(21, 10, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-tl', x: -21, y: -10, diameterMm: 2.5 },
        { id: 'mount-tr', x: 21, y: -10, diameterMm: 2.5 },
        { id: 'mount-bl', x: -21, y: 10, diameterMm: 2.5 },
        { id: 'mount-br', x: 21, y: 10, diameterMm: 2.5 },
      ],
      keepOut: [{ kind: 'usb-plug', widthMm: 12, depthMm: 18, heightMm: 8, note: 'Micro-USB cable plug clearance at front edge' }],
    },
    electrical: { pins, boardRules: esp32Rules, typicalCurrentMa: 80 },
    behavioral: { kind: 'mcu_board', params: { idleMa: 80, burstMa: 400, clockHz: 240000000, flashBytes: 4194304, wifi: true } },
    sourcing: {
      mpn: 'ESP32-DEVKIT-V1',
      datasheetUrl: 'https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32_datasheet_en.pdf',
      offers: [offer('robocraze', 'RC-ESP32-DEVKIT', 'esp32 devkit v1', 349), offer('zbotic', 'ZB-ESP32-DEVKIT', 'esp32 devkit v1', 329)],
      kitTags: ['esp32', 'weather-station', 'iot'],
    },
    education: {
      summary: 'ESP32-WROOM-32 dev board: 3.3 V logic, Wi-Fi + Bluetooth, 240 MHz dual-core. Use 3.3 V levels only; GPIO34–39 are input-only and ADC2 pins cannot be read while Wi-Fi is active.',
      commonMistakes: ['Pulling GPIO12 high at boot (flash voltage 1.8 V → boot loop)', 'Using GPIO34–39 as outputs', 'Powering 5 V sensors from 3V3', 'Using ADC2 pins with Wi-Fi'],
    },
  };
}


function makeRaspberryPiPico(): ComponentPackage {
  const gpioPins = [...Array.from({ length: 23 }, (_, i) => `GP${i}`), 'GP26', 'GP27', 'GP28'];
  const adcPins = ['GP26', 'GP27', 'GP28'];
  const picoRules: BoardRules = {
    boardId: 'raspberry-pi-pico',
    mcu: 'RP2040',
    logicVoltage: 3.3,
    brownoutV: 2.5,
    digitalPins: gpioPins,
    pwmPins: gpioPins,
    analogPins: adcPins,
    i2c: { sda: 'GP4', scl: 'GP5' },
    spi: { mosi: 'GP3', miso: 'GP0', sck: 'GP2', ss: 'GP1' },
    uart: { tx: 'GP0', rx: 'GP1' },
    interruptPins: gpioPins,
    pinCurrentRecommendedMa: 4,
    pinCurrentAbsoluteMa: 12,
    chipTotalMa: 100,
    rails: [
      { id: '3V3', source: 'usb_or_vsys_regulator', maxMa: 300, minV: 3.0, note: '3.3 V rail from the onboard buck-boost regulator (3V3 OUT)' },
      { id: 'VIN', source: 'external', minV: 1.8, maxV: 5.5, note: 'VSYS: 1.8–5.5 V (USB VBUS is 5 V)' },
    ],
  };
  const pins: Pin[] = [
    pin('3V3', 'power', 'power', { pos: V(-24.13, 8.89, 1), voltageDomain: 3.3, rail: '3V3' }),
    pin('VSYS', 'power', 'power', { pos: V(-21.59, 8.89, 1), voltageDomain: 5, rail: 'VIN' }),
    pin('VBUS', 'power', 'power', { pos: V(-19.05, 8.89, 1), voltageDomain: 5, rail: 'VIN', required: false }),
    pin('GND1', 'ground', 'power', { pos: V(-16.51, 8.89, 1), voltageDomain: 0 }),
    pin('GND2', 'ground', 'power', { pos: V(-13.97, 8.89, 1), voltageDomain: 0 }),
    pin('GND3', 'ground', 'power', { pos: V(-11.43, 8.89, 1), voltageDomain: 0 }),
  ];
  gpioPins.forEach((id, i) => {
    const caps = ['digital', 'pwm'];
    if (adcPins.includes(id)) caps.push('adc');
    pins.push(
      pin(id, adcPins.includes(id) ? 'adc' : 'gpio', 'io', {
        pos: V(i < 17 ? -8.89 + i * 2.54 : -24.13 + (i - 17) * 2.54, i < 17 ? -8.89 : 8.89, 1),
        capabilities: caps,
        voltageDomain: 3.3,
        fiveVoltTolerant: false,
        maxCurrentMa: 4,
        ...(id === 'GP0' ? { reservedReason: 'UART0 TX (Serial1) — free if Serial1 is unused' } : {}),
        ...(id === 'GP1' ? { reservedReason: 'UART0 RX (Serial1) — free if Serial1 is unused' } : {}),
      }),
    );
  });
  return {
    schemaVersion: '0.1',
    id: 'raspberry-pi-pico',
    name: 'Raspberry Pi Pico (RP2040)',
    category: 'board',
    shape: { kind: 'box', size: [51, 21, 12.5], color: '#7a1f3d' },
    mechanical: {
      model: 'models/raspberry-pi-pico.glb',
      bbox: [51.0, 21.0, 12.5],
      massGrams: 3,
      frames: [
        { id: 'mount-tl', type: 'mount', position: V(-23.5, -5.7, 0), rotation: Q0 },
        { id: 'mount-tr', type: 'mount', position: V(23.5, -5.7, 0), rotation: Q0 },
        { id: 'mount-bl', type: 'mount', position: V(-23.5, 5.7, 0), rotation: Q0 },
        { id: 'mount-br', type: 'mount', position: V(23.5, 5.7, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-tl', x: -23.5, y: -5.7, diameterMm: 2.2 },
        { id: 'mount-tr', x: 23.5, y: -5.7, diameterMm: 2.2 },
        { id: 'mount-bl', x: -23.5, y: 5.7, diameterMm: 2.2 },
        { id: 'mount-br', x: 23.5, y: 5.7, diameterMm: 2.2 },
      ],
      keepOut: [{ kind: 'usb-plug', widthMm: 10, depthMm: 14, heightMm: 6, note: 'Micro-USB plug clearance at front edge' }],
    },
    electrical: { pins, boardRules: picoRules, typicalCurrentMa: 30 },
    behavioral: { kind: 'mcu_board', params: { idleMa: 30, burstMa: 80, clockHz: 125000000, flashBytes: 2097152 } },
    sourcing: {
      mpn: 'SC0915',
      datasheetUrl: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf',
      offers: [offer('robocraze', 'RC-PICO-RP2040', 'raspberry pi pico', 399), offer('zbotic', 'ZB-PICO-RP2040', 'raspberry pi pico', 379)],
      kitTags: ['pico', 'rp2040', 'starter'],
    },
    education: {
      summary: 'RP2040 dual-core 133 MHz board with 3.3 V GPIO, 26 GPIOs (GP0–GP22, GP26–GP28), 3 ADC pins (GP26–GP28), hardware PWM on every GPIO and USB programming (drag a .uf2).',
      commonMistakes: ['Feeding 5 V into a GPIO (not 5 V tolerant)', 'Using GP0/GP1 while Serial1 (UART0) is active', 'Drawing more than 300 mA from the 3V3 pin'],
    },
  };
}

const BASE_PARTS: ComponentPackage[] = [
  // ───────────────────────────── Boards ─────────────────────────────
  {
    schemaVersion: '0.1',
    id: 'arduino-uno-r3',
    name: 'Arduino Uno R3',
    category: 'board',
    shape: { kind: 'box', size: [68.6, 53.4, 12], color: '#0e7c86' },
    mechanical: {
      model: 'models/arduino-uno-r3.glb',
      bbox: [68.6, 53.4, 15],
      massGrams: 25,
      frames: [
        { id: 'mount-tl', type: 'mount', position: V(-24.13, -20.32, 0), rotation: Q0 },
        { id: 'mount-tr', type: 'mount', position: V(24.13, -20.32, 0), rotation: Q0 },
        { id: 'mount-bl', type: 'mount', position: V(-24.13, 20.32, 0), rotation: Q0 },
        { id: 'mount-br', type: 'mount', position: V(24.13, 20.32, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-tl', x: -24.13, y: -20.32, diameterMm: 3.2 },
        { id: 'mount-tr', x: 24.13, y: -20.32, diameterMm: 3.2 },
        { id: 'mount-bl', x: -24.13, y: 20.32, diameterMm: 3.2 },
        { id: 'mount-br', x: 24.13, y: 20.32, diameterMm: 3.2 },
      ],
      keepOut: [
        { kind: 'usb-b-plug', widthMm: 16, depthMm: 22, heightMm: 12, note: 'USB-B plug + cable bend clearance' },
        { kind: 'dc-jack-plug', widthMm: 12, depthMm: 18, heightMm: 10, note: 'Barrel jack plug clearance' },
      ],
    },
    electrical: {
      pins: [...unoDigitalPins(), ...unoAnalogPins(), ...unoPowerPins()],
      boardRules: unoRules,
      typicalCurrentMa: 50,
    },
    behavioral: { kind: 'mcu_board', params: { idleMa: 50, burstMa: 80, clockHz: 16000000, flashBytes: 32256 } },
    sourcing: {
      mpn: 'A000066',
      datasheetUrl: 'https://docs.arduino.cc/hardware/uno-rev3/',
      offers: [offer('robocraze', 'RC-UNO-R3', 'arduino uno r3', 549), offer('zbotic', 'ZB-UNO-R3', 'arduino uno r3', 499)],
      kitTags: ['starter', 'line-follower', 'rover', 'weather-station'],
    },
    education: {
      summary: 'ATmega328P board with 14 digital I/O (6 PWM), 6 analog inputs, 5 V logic and USB programming.',
      commonMistakes: ['Powering motors directly from GPIO pins', 'Using D0/D1 while the serial monitor is open', 'Feeding more than 12 V into VIN'],
    },
  },
  {
    schemaVersion: '0.1',
    id: 'arduino-nano-v3',
    name: 'Arduino Nano V3',
    category: 'board',
    shape: { kind: 'box', size: [45, 18, 18], color: '#116b73' },
    mechanical: {
      model: 'models/arduino-nano-v3.glb',
      bbox: [45.0, 18.0, 18.0],
      massGrams: 7,
      frames: [
        { id: 'mount-l', type: 'mount', position: V(-18, 0, 0), rotation: Q0 },
        { id: 'mount-r', type: 'mount', position: V(18, 0, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-l', x: -18, y: 0, diameterMm: 2.0 },
        { id: 'mount-r', x: 18, y: 0, diameterMm: 2.0 },
      ],
      keepOut: [{ kind: 'usb-plug', widthMm: 10, depthMm: 14, heightMm: 6, note: 'Mini-USB plug clearance at front edge' }],
    },
    electrical: {
      pins: [
        ...['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'].map((id, i) =>
          pin(id, 'gpio', 'io', {
            pos: V(-16.51 + i * 2.54, 7.62, 1),
            capabilities: [
              'digital',
              ...(nanoRules.pwmPins.includes(id) ? ['pwm'] : []),
              ...(nanoRules.interruptPins.includes(id) ? ['interrupt'] : []),
              ...(['D10', 'D11', 'D12', 'D13'].includes(id) ? ['spi'] : []),
            ],
            voltageDomain: 5,
            fiveVoltTolerant: true,
            maxCurrentMa: 20,
            ...(id === 'D0' ? { reservedReason: 'UART RX — used by USB serial' } : {}),
            ...(id === 'D1' ? { reservedReason: 'UART TX — used by USB serial' } : {}),
          }),
        ),
        ...['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map((id, i) =>
          pin(id, 'adc', 'io', {
            pos: V(-20 + i * 3, -9, 1),
            capabilities: i >= 6 ? ['adc'] : ['digital', 'adc'],
            voltageDomain: 5,
            fiveVoltTolerant: true,
          }),
        ),
        pin('5V', 'power', 'power', { pos: V(20, -9, 1), voltageDomain: 5, rail: '5V' }),
        pin('3V3', 'power', 'power', { pos: V(22, -9, 1), voltageDomain: 3.3, rail: '3V3' }),
        pin('VIN', 'power', 'power', { pos: V(18, -9, 1), voltageDomain: 12, rail: 'VIN' }),
        pin('GND1', 'ground', 'power', { pos: V(16, -9, 1), voltageDomain: 0 }),
        pin('GND2', 'ground', 'power', { pos: V(14, -9, 1), voltageDomain: 0 }),
      ],
      boardRules: nanoRules,
      typicalCurrentMa: 45,
    },
    behavioral: { kind: 'mcu_board', params: { idleMa: 45, burstMa: 70, clockHz: 16000000, flashBytes: 30720 } },
    sourcing: {
      mpn: 'A000005',
      datasheetUrl: 'https://docs.arduino.cc/hardware/nano/',
      offers: [offer('robocraze', 'RC-NANO-V3', 'arduino nano v3', 299), offer('zbotic', 'ZB-NANO-V3', 'arduino nano v3', 279)],
      kitTags: ['compact', 'line-follower'],
    },
    education: { summary: 'Compact ATmega328P board; A6/A7 are analog-only. Same 5 V logic as the Uno.' },
  },

  makeEsp32DevkitV1(),
  makeRaspberryPiPico(),

  // ───────────────────────────── Actuators / drivers ─────────────────────────────
  {
    schemaVersion: '0.1',
    id: 'sg90-servo',
    name: 'SG90 Micro Servo',
    category: 'actuator',
    shape: { kind: 'box', size: [22.2, 11.8, 31], color: '#2f6fb0' },
    mechanical: {
      model: 'models/sg90-servo.glb',
      bbox: [22.2, 11.8, 31.0],
      massGrams: 9,
      frames: [
        { id: 'mount-l', type: 'mount', position: V(-14.5, 0, 0), rotation: Q0 },
        { id: 'mount-r', type: 'mount', position: V(14.5, 0, 0), rotation: Q0 },
        { id: 'shaft', type: 'shaft', position: V(0, 0, 15), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-l', x: -14.5, y: 0, diameterMm: 2.0 },
        { id: 'mount-r', x: 14.5, y: 0, diameterMm: 2.0 },
      ],
      keepOut: [{ kind: 'horn-swing', widthMm: 40, depthMm: 40, heightMm: 8, note: 'Servo horn sweep clearance (180°)' }],
    },
    electrical: {
      pins: [
        pin('SIG', 'gpio', 'in', { pos: V(-8, 6, 0), voltageDomain: 5, maxCurrentMa: 1 }),
        pin('VCC', 'power', 'power', { pos: V(0, 6, 0), voltageDomain: 5, rail: '5V' }),
        pin('GND', 'ground', 'power', { pos: V(8, 6, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 150,
    },
    behavioral: {
      kind: 'servo',
      params: { minPulseUs: 500, maxPulseUs: 2400, stallCurrentA: 0.7, noLoadCurrentA: 0.1, nominalV: 5, angleRangeDeg: 180 },
    },
    sourcing: {
      datasheetUrl: 'https://www.towerpro.com.tw/product/sg90-7/',
      offers: [offer('robocraze', 'RC-SG90', 'sg90 servo', 149), offer('zbotic', 'ZB-SG90', 'sg90 servo', 139)],
      kitTags: ['rover', 'dustbin'],
    },
    education: { summary: '9 g hobby servo controlled by a 50 Hz PWM signal (500–2400 µs pulse width).' },
  },
  {
    schemaVersion: '0.1',
    id: 'tt-gear-motor',
    name: 'TT Yellow Gear Motor (with wheel)',
    category: 'actuator',
    shape: { kind: 'cylinder', size: [65, 65, 26], color: '#e0b400' },
    mechanical: {
      model: 'models/tt-gear-motor.glb',
      // 70 mm gearbox+motor body (X) × 26 mm wheel width (Y) × 65 mm wheel Ø (Z)
      bbox: [70, 26, 65],
      massGrams: 35,
      frames: [
        { id: 'mount-l', type: 'mount', position: V(-22, 0, 0), rotation: Q0 },
        { id: 'mount-r', type: 'mount', position: V(22, 0, 0), rotation: Q0 },
        { id: 'shaft', type: 'shaft', position: V(0, 0, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-l', x: -22, y: 0, diameterMm: 3.2 },
        { id: 'mount-r', x: 22, y: 0, diameterMm: 3.2 },
      ],
      keepOut: [{ kind: 'wheel-sweep', widthMm: 65, depthMm: 65, heightMm: 65, note: 'Wheel rotation sweep Ø65 mm' }],
    },
    electrical: {
      pins: [
        pin('M+', 'power', 'power', { pos: V(0, -10, 0), voltageDomain: 6, rail: 'VM', maxCurrentMa: 800 }),
        pin('M-', 'power', 'power', { pos: V(8, -10, 0), voltageDomain: 6, rail: 'VM', maxCurrentMa: 800 }),
      ],
      typicalCurrentMa: 250,
    },
    behavioral: {
      kind: 'dc_motor',
      params: { resistanceOhm: 7.5, stallCurrentA: 0.8, noLoadCurrentA: 0.15, nominalV: 6, gearRatio: 48, wheelDiameterMm: 65 },
    },
    sourcing: {
      offers: [offer('robocraze', 'RC-TT-MOTOR', 'tt gear motor', 79), offer('zbotic', 'ZB-TT-MOTOR', 'tt gear motor', 69)],
      kitTags: ['line-follower', 'rover'],
    },
    education: { summary: '6 V geared DC motor. Needs a motor driver (never connect directly to MCU pins).' },
  },
  {
    schemaVersion: '0.1',
    id: 'l298n-module',
    name: 'L298N Motor Driver Module',
    category: 'driver',
    shape: { kind: 'box', size: [43, 43, 27], color: '#b33a3a' },
    mechanical: {
      model: 'models/l298n-module.glb',
      bbox: [43, 43, 27],
      massGrams: 30,
      frames: [
        { id: 'mount-tl', type: 'mount', position: V(-18.5, -18.5, 0), rotation: Q0 },
        { id: 'mount-tr', type: 'mount', position: V(18.5, -18.5, 0), rotation: Q0 },
        { id: 'mount-bl', type: 'mount', position: V(-18.5, 18.5, 0), rotation: Q0 },
        { id: 'mount-br', type: 'mount', position: V(18.5, 18.5, 0), rotation: Q0 },
      ],
      mountingHoles: [
        { id: 'mount-tl', x: -18.5, y: -18.5, diameterMm: 3.2 },
        { id: 'mount-tr', x: 18.5, y: -18.5, diameterMm: 3.2 },
        { id: 'mount-bl', x: -18.5, y: 18.5, diameterMm: 3.2 },
        { id: 'mount-br', x: 18.5, y: 18.5, diameterMm: 3.2 },
      ],
    },
    electrical: {
      pins: [
        pin('IN1', 'gpio', 'in', { pos: V(-15, 18, 0), voltageDomain: 5 }),
        pin('IN2', 'gpio', 'in', { pos: V(-10, 18, 0), voltageDomain: 5 }),
        pin('IN3', 'gpio', 'in', { pos: V(-5, 18, 0), voltageDomain: 5 }),
        pin('IN4', 'gpio', 'in', { pos: V(0, 18, 0), voltageDomain: 5 }),
        pin('ENA', 'pwm', 'in', { pos: V(-20, 12, 0), voltageDomain: 5, capabilities: ['pwm'] }),
        pin('ENB', 'pwm', 'in', { pos: V(-20, 6, 0), voltageDomain: 5, capabilities: ['pwm'] }),
        pin('12V', 'power', 'power', { pos: V(18, 12, 0), voltageDomain: 12, rail: 'VM' }),
        pin('GND', 'ground', 'power', { pos: V(18, 6, 0), voltageDomain: 0 }),
        pin('5V', 'power', 'power', { pos: V(18, 0, 0), voltageDomain: 5, rail: '5V', required: false }),
        pin('OUT1', 'motor_out', 'power', { pos: V(18, -8, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('OUT2', 'motor_out', 'power', { pos: V(18, -13, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('OUT3', 'motor_out', 'power', { pos: V(18, -18, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('OUT4', 'motor_out', 'power', { pos: V(18, -23, 0), voltageDomain: 12, rail: 'OUT' }),
      ],
      typicalCurrentMa: 20,
    },
    behavioral: { kind: 'motor_driver', params: { type: 'l298n', dropV: 2.0, maxCurrentA: 2.0, logicVoltage: 5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-L298N', 'l298n motor driver', 149), offer('zbotic', 'ZB-L298N', 'l298n motor driver', 129)],
      kitTags: ['line-follower', 'rover'],
    },
    education: {
      summary: 'Dual H-bridge driver. Has ~2 V internal drop (BJT) and needs a shared ground with the Arduino.',
      commonMistakes: ['Forgetting common ground', 'Powering 12V input from a 9V PP3 (severe sag on motor start)', 'Leaving ENA/ENB floating'],
    },
  },
  {
    schemaVersion: '0.1',
    id: 'tb6612fng-module',
    name: 'TB6612FNG Motor Driver Module',
    category: 'driver',
    shape: { kind: 'box', size: [20.3, 20.3, 3.5], color: '#3f8f5a' },
    mechanical: { model: 'models/tb6612fng-module.glb', bbox: [20.3, 20.3, 3.5], massGrams: 3, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: {
      pins: [
        pin('PWMA', 'pwm', 'in', { pos: V(-8, 9, 0), voltageDomain: 5, capabilities: ['pwm'] }),
        pin('AIN1', 'gpio', 'in', { pos: V(-4, 9, 0), voltageDomain: 5 }),
        pin('AIN2', 'gpio', 'in', { pos: V(0, 9, 0), voltageDomain: 5 }),
        pin('STBY', 'gpio', 'in', { pos: V(4, 9, 0), voltageDomain: 5 }),
        pin('BIN1', 'gpio', 'in', { pos: V(8, 9, 0), voltageDomain: 5 }),
        pin('BIN2', 'gpio', 'in', { pos: V(-8, -9, 0), voltageDomain: 5 }),
        pin('PWMB', 'pwm', 'in', { pos: V(-4, -9, 0), voltageDomain: 5, capabilities: ['pwm'] }),
        pin('GND', 'ground', 'power', { pos: V(0, -9, 0), voltageDomain: 0 }),
        pin('VCC', 'power', 'power', { pos: V(4, -9, 0), voltageDomain: 5, rail: '5V' }),
        pin('VM', 'power', 'power', { pos: V(8, -9, 0), voltageDomain: 12, rail: 'VM' }),
        pin('AO1', 'motor_out', 'power', { pos: V(10, 4, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('AO2', 'motor_out', 'power', { pos: V(10, 0, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('BO1', 'motor_out', 'power', { pos: V(10, -4, 0), voltageDomain: 12, rail: 'OUT' }),
        pin('BO2', 'motor_out', 'power', { pos: V(-10, -4, 0), voltageDomain: 12, rail: 'OUT' }),
      ],
      typicalCurrentMa: 5,
    },
    behavioral: { kind: 'motor_driver', params: { type: 'tb6612', dropV: 0.35, maxCurrentA: 1.2, logicVoltage: 5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-TB6612', 'tb6612fng motor driver', 199), offer('zbotic', 'ZB-TB6612', 'tb6612fng motor driver', 179)],
      kitTags: ['line-follower', 'rover'],
    },
    education: { summary: 'Efficient MOSFET dual motor driver (~0.35 V drop). Better than L298N for battery-powered rovers.' },
  },
  {
    schemaVersion: '0.1',
    id: 'relay-module-5v',
    name: '5V Relay Module (1-channel)',
    category: 'actuator',
    shape: { kind: 'box', size: [50, 26, 19], color: '#2a5fb0' },
    mechanical: { model: 'models/relay-module-5v.glb', bbox: [50, 26, 19], massGrams: 18, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-18, 10, 0), voltageDomain: 5, rail: '5V' }),
        pin('GND', 'ground', 'power', { pos: V(-12, 10, 0), voltageDomain: 0 }),
        pin('IN', 'gpio', 'in', { pos: V(-6, 10, 0), voltageDomain: 5 }),
        pin('COM', 'other', 'power', { pos: V(20, 6, 0), voltageDomain: 0 }),
        pin('NO', 'other', 'power', { pos: V(20, 0, 0), voltageDomain: 0 }),
        pin('NC', 'other', 'power', { pos: V(20, -6, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 70,
    },
    behavioral: { kind: 'relay', params: { coilCurrentMa: 70, triggerActiveHigh: true, maxSwitchedA: 10 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-RELAY-1CH', '5v relay module', 79), offer('zbotic', 'ZB-RELAY-1CH', '5v relay module', 69)],
      kitTags: ['plant-waterer', 'smart-home'],
    },
    education: { summary: 'Onboard transistor driver lets an MCU pin switch the coil. COM/NO/NC switch the load circuit.' },
  },
  {
    schemaVersion: '0.1',
    id: 'piezo-buzzer',
    name: 'Piezo Buzzer',
    category: 'actuator',
    shape: { kind: 'cylinder', size: [12, 12, 9], color: '#222222' },
    mechanical: { model: 'models/piezo-buzzer.glb', bbox: [11.6, 11.6, 9.1], massGrams: 2, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'gpio', 'in', { pos: V(-4, 0, 0), voltageDomain: 5, maxCurrentMa: 30 }),
        pin('MINUS', 'ground', 'power', { pos: V(4, 0, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 30,
    },
    behavioral: { kind: 'buzzer', params: { freqHz: 2400, currentMa: 30 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-BUZZER', 'piezo buzzer', 25), offer('zbotic', 'ZB-BUZZER', 'piezo buzzer', 20)],
      kitTags: ['weather-station', 'dustbin'],
    },
    education: { summary: 'Tone generator; drive with digitalWrite or tone(). Draws ~30 mA.' },
  },
  {
    schemaVersion: '0.1',
    id: 'pump-5v-mini',
    name: 'Mini Submersible Pump (5V)',
    category: 'actuator',
    shape: { kind: 'cylinder', size: [40, 25, 25], color: '#4b8bbf' },
    mechanical: { model: 'models/pump-5v-mini.glb', bbox: [38.1, 25.2, 24.6], massGrams: 45, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-6, 0, 0), voltageDomain: 5, rail: 'VM', maxCurrentMa: 600 }),
        pin('MINUS', 'power', 'power', { pos: V(6, 0, 0), voltageDomain: 5, rail: 'VM', maxCurrentMa: 600 }),
      ],
      typicalCurrentMa: 300,
    },
    behavioral: { kind: 'pump', params: { resistanceOhm: 11.1, stallCurrentA: 0.45, nominalV: 5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-MINI-PUMP', 'mini submersible pump 5v', 199), offer('zbotic', 'ZB-MINI-PUMP', 'mini water pump 5v', 189)],
      kitTags: ['plant-waterer'],
    },
    education: { summary: 'Inductive-ish motor load; switch it through the relay module, never directly from an MCU pin.' },
  },

  // ───────────────────────────── Sensors ─────────────────────────────
  {
    schemaVersion: '0.1',
    id: 'hc-sr04',
    name: 'HC-SR04 Ultrasonic Sensor',
    category: 'sensor',
    shape: { kind: 'box', size: [45, 20, 15], color: '#1c4f9c' },
    mechanical: {
      model: 'models/hc-sr04.glb',
      bbox: [45, 20, 15],
      massGrams: 8,
      frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }],
      keepOut: [{ kind: 'ultrasonic-fov', widthMm: 90, depthMm: 300, heightMm: 90, note: '15° ultrasonic detection cone in front of transducers (26 mm spacing)' }],
    },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-18, 10, 0), voltageDomain: 5, rail: '5V' }),
        pin('TRIG', 'gpio', 'in', { pos: V(-6, 10, 0), voltageDomain: 5 }),
        pin('ECHO', 'gpio', 'out', { pos: V(6, 10, 0), voltageDomain: 5 }),
        pin('GND', 'ground', 'power', { pos: V(18, 10, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 15,
    },
    behavioral: { kind: 'hc_sr04', params: { rangeMinCm: 2, rangeMaxCm: 400, currentMa: 15, echoTimeoutUs: 30000 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-HCSR04', 'hc-sr04 ultrasonic sensor', 99), offer('zbotic', 'ZB-HCSR04', 'hc-sr04 ultrasonic', 89)],
      kitTags: ['rover', 'dustbin'],
    },
    education: { summary: 'Trigger pulse → echo pulse width proportional to distance (≈58 µs/cm).' },
  },
  {
    schemaVersion: '0.1',
    id: 'ir-line-sensor',
    name: 'IR Line Tracking Sensor (TCRT5000)',
    category: 'sensor',
    shape: { kind: 'box', size: [32, 10, 9], color: '#2c7c3c' },
    mechanical: { model: 'models/ir-line-sensor.glb', bbox: [32.0, 10.0, 9.2], massGrams: 3, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-12, 5, 0), voltageDomain: 5, rail: '5V' }),
        pin('GND', 'ground', 'power', { pos: V(-4, 5, 0), voltageDomain: 0 }),
        pin('OUT', 'gpio', 'out', { pos: V(4, 5, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 20,
    },
    behavioral: { kind: 'analog_sensor', params: { sensor: 'ir_line', output: 'digital', typicalMa: 20 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-TCRT5000', 'ir line tracking sensor', 49), offer('zbotic', 'ZB-TCRT5000', 'ir line sensor', 45)],
      kitTags: ['line-follower'],
    },
    education: { summary: 'Digital output goes LOW over a black line (typical). Two sensors flank the line for steering.' },
  },
  {
    schemaVersion: '0.1',
    id: 'dht11',
    name: 'DHT11 Temperature & Humidity Sensor',
    category: 'sensor',
    shape: { kind: 'box', size: [15, 12, 6], color: '#2f86b8' },
    mechanical: { model: 'models/dht11.glb', bbox: [15, 12, 6], massGrams: 2, frames: [] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-5, 6, 0), voltageDomain: 3.3, fiveVoltTolerant: true, rail: '5V' }),
        pin('DATA', 'gpio', 'io', { pos: V(0, 6, 0), voltageDomain: 5 }),
        pin('GND', 'ground', 'power', { pos: V(5, 6, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 2,
    },
    behavioral: { kind: 'dht11', params: { tempMinC: 0, tempMaxC: 50, humidityMin: 20, humidityMax: 90, currentMa: 1.5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-DHT11', 'dht11 sensor', 89), offer('zbotic', 'ZB-DHT11', 'dht11 sensor', 79)],
      kitTags: ['weather-station'],
    },
    education: { summary: 'Single-wire digital sensor; slow (1 reading/sec) and ±2 °C accuracy.' },
  },
  {
    schemaVersion: '0.1',
    id: 'dht22',
    name: 'DHT22 / AM2302 Temperature & Humidity Sensor',
    category: 'sensor',
    shape: { kind: 'box', size: [15, 12, 6], color: '#d8e6ee' },
    mechanical: { model: 'models/dht22.glb', bbox: [15.0, 11.7, 5.6], massGrams: 2, frames: [] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-5, 6, 0), voltageDomain: 3.3, fiveVoltTolerant: true, rail: '5V' }),
        pin('DATA', 'gpio', 'io', { pos: V(0, 6, 0), voltageDomain: 5 }),
        pin('GND', 'ground', 'power', { pos: V(5, 6, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 2,
    },
    behavioral: { kind: 'dht22', params: { tempMinC: -40, tempMaxC: 80, humidityMin: 0, humidityMax: 100, currentMa: 1.5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-DHT22', 'dht22 sensor', 249), offer('zbotic', 'ZB-DHT22', 'dht22 sensor', 229)],
      kitTags: ['weather-station'],
    },
    education: { summary: 'More accurate than DHT11 (−40…80 °C, 0–100 %RH). Same single-wire protocol.' },
  },
  {
    schemaVersion: '0.1',
    id: 'soil-moisture-sensor',
    name: 'Soil Moisture Sensor Module',
    category: 'sensor',
    shape: { kind: 'box', size: [60, 20, 10], color: '#6b4f2a' },
    mechanical: { model: 'models/soil-moisture-sensor.glb', bbox: [58.8, 20.0, 10.2], massGrams: 9, frames: [] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-22, 10, 0), voltageDomain: 5, rail: '5V' }),
        pin('GND', 'ground', 'power', { pos: V(-14, 10, 0), voltageDomain: 0 }),
        pin('AO', 'analog_out', 'out', { pos: V(-6, 10, 0), voltageDomain: 5 }),
        pin('DO', 'gpio', 'out', { pos: V(2, 10, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 5,
    },
    behavioral: { kind: 'analog_sensor', params: { sensor: 'soil_moisture', output: 'analog', typicalMa: 5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-SOIL', 'soil moisture sensor', 79), offer('zbotic', 'ZB-SOIL', 'soil moisture sensor', 69)],
      kitTags: ['plant-waterer'],
    },
    education: { summary: 'AO gives an analog voltage (wetter soil → lower reading). Connect AO to an ADC pin.' },
  },
  {
    schemaVersion: '0.1',
    id: 'ldr-module',
    name: 'LDR Light Sensor Module',
    category: 'sensor',
    shape: { kind: 'box', size: [32, 14, 9], color: '#7a5c2e' },
    mechanical: { model: 'models/ldr-module.glb', bbox: [32.0, 14.0, 9.2], massGrams: 3, frames: [] },
    electrical: {
      pins: [
        pin('VCC', 'power', 'power', { pos: V(-12, 7, 0), voltageDomain: 5, rail: '5V' }),
        pin('GND', 'ground', 'power', { pos: V(-4, 7, 0), voltageDomain: 0 }),
        pin('AO', 'analog_out', 'out', { pos: V(4, 7, 0), voltageDomain: 5 }),
        pin('DO', 'gpio', 'out', { pos: V(12, 7, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 2,
    },
    behavioral: { kind: 'analog_sensor', params: { sensor: 'ldr', output: 'analog', typicalMa: 2 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-LDR-MOD', 'ldr light sensor module', 39), offer('zbotic', 'ZB-LDR-MOD', 'ldr sensor module', 35)],
      kitTags: ['smart-home'],
    },
    education: { summary: 'Photoresistor divider: brighter light → higher AO voltage (on typical modules).' },
  },
  {
    schemaVersion: '0.1',
    id: 'push-button',
    name: 'Push Button (tactile)',
    category: 'sensor',
    shape: { kind: 'box', size: [12, 12, 7], color: '#333333' },
    mechanical: { model: 'models/push-button.glb', bbox: [11.0, 11.0, 7.6], massGrams: 1, frames: [] },
    electrical: {
      pins: [
        pin('A', 'gpio', 'io', { pos: V(-5, 0, 0), voltageDomain: 5 }),
        pin('B', 'gpio', 'io', { pos: V(5, 0, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'button', params: { activeLow: true, internalPullup: true } },
    sourcing: {
      offers: [offer('robocraze', 'RC-TACT-SW', 'push button tactile', 9), offer('zbotic', 'ZB-TACT-SW', 'push button switch', 8)],
      kitTags: ['all'],
    },
    education: { summary: 'Wire between a GPIO and GND; use INPUT_PULLUP so pressed reads LOW.' },
  },

  // ───────────────────────────── Displays / indicators / passives ─────────────────────────────
  {
    schemaVersion: '0.1',
    id: 'ssd1306-oled-i2c',
    name: '0.96" OLED Display (SSD1306, I2C)',
    category: 'display',
    shape: { kind: 'box', size: [27, 27, 4], color: '#101820' },
    mechanical: { model: 'models/ssd1306-oled-i2c.glb', bbox: [27, 27, 4], massGrams: 5, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: {
      pins: [
        pin('GND', 'ground', 'power', { pos: V(-9, 14, 0), voltageDomain: 0 }),
        pin('VCC', 'power', 'power', { pos: V(-3, 14, 0), voltageDomain: 3.3, fiveVoltTolerant: true, rail: '5V' }),
        pin('SCL', 'i2c_scl', 'in', { pos: V(3, 14, 0), voltageDomain: 5 }),
        pin('SDA', 'i2c_sda', 'io', { pos: V(9, 14, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 20,
    },
    behavioral: { kind: 'oled_ssd1306', params: { address: 60, width: 128, height: 64, currentMa: 20 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-OLED-096', '0.96 oled i2c display', 199), offer('zbotic', 'ZB-OLED-096', '0.96 oled display i2c', 189)],
      kitTags: ['weather-station', 'dustbin'],
    },
    education: { summary: '128×64 monochrome OLED on I2C (default address 0x3C). Share the bus with other I2C devices.' },
  },
  {
    schemaVersion: '0.1',
    id: 'lcd-16x2-i2c',
    name: '16×2 LCD with I2C Backpack',
    category: 'display',
    shape: { kind: 'box', size: [80, 36, 12], color: '#1b4d2e' },
    mechanical: { model: 'models/lcd-16x2-i2c.glb', bbox: [80, 36, 12], massGrams: 35, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: {
      pins: [
        pin('GND', 'ground', 'power', { pos: V(-24, 18, 0), voltageDomain: 0 }),
        pin('VCC', 'power', 'power', { pos: V(-16, 18, 0), voltageDomain: 5, rail: '5V' }),
        pin('SDA', 'i2c_sda', 'io', { pos: V(-8, 18, 0), voltageDomain: 5 }),
        pin('SCL', 'i2c_scl', 'in', { pos: V(0, 18, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 25,
    },
    behavioral: { kind: 'lcd_16x2_i2c', params: { address: 39, cols: 16, rows: 2, currentMa: 25 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-LCD1602-I2C', '16x2 lcd i2c', 229), offer('zbotic', 'ZB-LCD1602-I2C', '16x2 lcd i2c', 219)],
      kitTags: ['plant-waterer', 'smart-home'],
    },
    education: { summary: '16×2 character LCD with PCF8574 I2C backpack (default address 0x27).' },
  },
  {
    schemaVersion: '0.1',
    id: 'led-5mm',
    name: 'LED 5mm (Red)',
    category: 'display',
    shape: { kind: 'cylinder', size: [5, 5, 8], color: '#e23b3b' },
    mechanical: { model: 'models/led-5mm.glb', bbox: [4.6, 4.6, 8.0], massGrams: 0.3, frames: [] },
    electrical: {
      pins: [
        pin('A', 'other', 'in', { pos: V(-2, 0, 0), voltageDomain: 5, maxCurrentMa: 20 }),
        pin('K', 'other', 'in', { pos: V(2, 0, 0), voltageDomain: 5, maxCurrentMa: 20 }),
      ],
      typicalCurrentMa: 15,
    },
    behavioral: { kind: 'led', params: { forwardV: 2.0, currentMa: 15, color: '#ff3b30' } },
    sourcing: {
      offers: [offer('robocraze', 'RC-LED-5MM', '5mm led red', 3), offer('zbotic', 'ZB-LED-5MM', '5mm led red', 2)],
      kitTags: ['all'],
    },
    education: { summary: 'Always use a series resistor (220–1kΩ) between a GPIO and the LED anode.' },
  },
  {
    schemaVersion: '0.1',
    id: 'resistor-220',
    name: 'Resistor 220Ω (1/4W)',
    category: 'passive',
    shape: { kind: 'box', size: [10, 4, 4], color: '#c9a26b' },
    mechanical: { model: 'models/resistor-220.glb', bbox: [9.8, 3.2, 3.2], massGrams: 0.2, frames: [] },
    electrical: {
      pins: [
        pin('1', 'other', 'io', { pos: V(-5, 0, 0), voltageDomain: 5 }),
        pin('2', 'other', 'io', { pos: V(5, 0, 0), voltageDomain: 5 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'resistor', params: { resistanceOhm: 220, maxWatt: 0.25 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-RES-220', '220 ohm resistor', 2), offer('zbotic', 'ZB-RES-220', '220 ohm resistor', 1)],
      kitTags: ['all'],
    },
    education: { summary: 'Limits LED current to ~15 mA at 5 V. Place it in series with the LED.' },
  },
  {
    schemaVersion: '0.1',
    id: 'capacitor-470uf',
    name: 'Electrolytic Capacitor 470µF 16V',
    category: 'passive',
    shape: { kind: 'cylinder', size: [10, 10, 12], color: '#2b4a7a' },
    mechanical: { model: 'models/capacitor-470uf.glb', bbox: [9.9, 10.3, 11.9], massGrams: 1, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-3, 0, 0), voltageDomain: 16 }),
        pin('MINUS', 'ground', 'power', { pos: V(3, 0, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'capacitor', params: { capacitanceUf: 470, maxV: 16 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-CAP-470', '470uf 16v capacitor', 12), offer('zbotic', 'ZB-CAP-470', '470uf capacitor', 10)],
      kitTags: ['rover', 'line-follower'],
    },
    education: { summary: 'Bulk reservoir near the motor supply/MCU rail to ride through current spikes. Mind polarity.' },
  },

  // ───────────────────────────── Power / mechanical ─────────────────────────────
  {
    schemaVersion: '0.1',
    id: 'battery-9v-pp3',
    name: '9V PP3 Battery + Clip',
    category: 'power',
    shape: { kind: 'box', size: [48, 26, 17], color: '#3a3a3a' },
    mechanical: { model: 'models/battery-9v-pp3.glb', bbox: [48.0, 26.1, 16.9], massGrams: 45, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-8, 13, 0), voltageDomain: 9, rail: 'VIN' }),
        pin('MINUS', 'ground', 'power', { pos: V(8, 13, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'power_source', params: { chemistry: 'alkaline', vocV: 9.0, rintOhm: 1.5, capacityMah: 550, maxDischargeA: 0.5, nominalV: 9 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-9V-BATT', '9v battery', 35), offer('zbotic', 'ZB-9V-BATT', '9v battery', 32)],
      kitTags: ['starter'],
    },
    education: {
      summary: 'Low-current battery (~1.5 Ω internal resistance). Fine for a buzzer, poor for motors — voltage sags hard on stall.',
      commonMistakes: ['Using a 9V PP3 to drive two TT motors through an L298N'],
    },
  },
  {
    schemaVersion: '0.1',
    id: 'battery-2s-18650',
    name: '2S 18650 Li-ion Pack (7.4V) with Holder',
    category: 'power',
    shape: { kind: 'box', size: [77, 41, 21], color: '#2e7d32' },
    mechanical: {
      model: 'models/battery-2s-18650.glb',
      bbox: [77.0, 41.0, 21.0],
      massGrams: 95,
      frames: [],
      keepOut: [{ kind: 'wire-exit', widthMm: 16, depthMm: 14, heightMm: 10, note: 'Wire exit and strain relief clearance' }],
    },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-10, 20, 0), voltageDomain: 8.4, rail: 'VIN' }),
        pin('MINUS', 'ground', 'power', { pos: V(10, 20, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'power_source', params: { chemistry: 'li-ion', vocV: 8.4, rintOhm: 0.15, capacityMah: 2500, maxDischargeA: 5, nominalV: 7.4 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-2S-18650', '2s 18650 battery holder', 399), offer('zbotic', 'ZB-2S-18650', '18650 battery holder 2s', 379)],
      kitTags: ['rover', 'line-follower'],
    },
    education: { summary: 'Low internal resistance (~0.15 Ω) handles motor stall currents without sagging the logic rail. Use a proper charger.' },
  },
  {
    schemaVersion: '0.1',
    id: 'battery-4xaa',
    name: '4×AA Battery Holder (6V)',
    category: 'power',
    shape: { kind: 'box', size: [60, 55, 15], color: '#444444' },
    mechanical: { model: 'models/battery-4xaa.glb', bbox: [60.0, 55.1, 14.7], massGrams: 90, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-10, 27, 0), voltageDomain: 6, rail: 'VM' }),
        pin('MINUS', 'ground', 'power', { pos: V(10, 27, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'power_source', params: { chemistry: 'alkaline', vocV: 6.0, rintOhm: 0.4, capacityMah: 2000, maxDischargeA: 2, nominalV: 6 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-4AA-HOLDER', '4 aa battery holder', 49), offer('zbotic', 'ZB-4AA-HOLDER', '4 aa battery holder', 45)],
      kitTags: ['line-follower', 'rover'],
    },
    education: { summary: '6 V pack with moderate internal resistance (~0.4 Ω); okay for one or two small motors.' },
  },
  {
    schemaVersion: '0.1',
    id: 'usb-power-5v',
    name: 'USB 5V Power Source',
    category: 'power',
    shape: { kind: 'box', size: [20, 20, 10], color: '#555555' },
    mechanical: { model: 'models/usb-power-5v.glb', bbox: [36.0, 37.0, 25.7], massGrams: 10, frames: [] },
    electrical: {
      pins: [
        pin('PLUS', 'power', 'power', { pos: V(-5, 10, 0), voltageDomain: 5, rail: '5V' }),
        pin('MINUS', 'ground', 'power', { pos: V(5, 10, 0), voltageDomain: 0 }),
      ],
      typicalCurrentMa: 0,
    },
    behavioral: { kind: 'power_source', params: { chemistry: 'usb', vocV: 5.0, rintOhm: 0.2, capacityMah: 0, maxDischargeA: 0.5, nominalV: 5 } },
    sourcing: {
      offers: [offer('robocraze', 'RC-USB-5V', 'usb power supply 5v', 199), offer('zbotic', 'ZB-USB-5V', 'usb power adapter 5v', 189)],
      kitTags: ['weather-station'],
    },
    education: { summary: 'Regulated 5 V source; typically limited to ~500 mA (USB 2.0 port).' },
  },
  {
    schemaVersion: '0.1',
    id: 'mini-breadboard',
    name: 'Mini Breadboard (400 tie-point)',
    category: 'mechanical',
    shape: { kind: 'box', size: [82, 55, 10], color: '#f0f0ea' },
    mechanical: { model: 'models/mini-breadboard.glb', bbox: [82.0, 55.0, 10.1], massGrams: 12, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: { pins: [] },
    behavioral: { kind: 'mechanical', params: {} },
    sourcing: {
      offers: [offer('robocraze', 'RC-BB-400', 'mini breadboard 400', 59), offer('zbotic', 'ZB-BB-400', 'mini breadboard', 55)],
      kitTags: ['all'],
    },
    education: { summary: 'Solderless prototyping board; use it to mount modules and share power rails.' },
  },
  {
    schemaVersion: '0.1',
    id: 'caster-wheel',
    name: 'Caster Wheel / Ball Caster',
    category: 'mechanical',
    shape: { kind: 'cylinder', size: [30, 30, 20], color: '#888888' },
    mechanical: { model: 'models/caster-wheel.glb', bbox: [30.0, 30.0, 20.0], massGrams: 15, frames: [{ id: 'mount', type: 'mount', position: V(0, 0, 0), rotation: Q0 }] },
    electrical: { pins: [] },
    behavioral: { kind: 'mechanical', params: {} },
    sourcing: {
      offers: [offer('robocraze', 'RC-CASTER', 'caster wheel robot', 25), offer('zbotic', 'ZB-CASTER', 'caster wheel', 22)],
      kitTags: ['line-follower', 'rover'],
    },
    education: { summary: 'Third support point for a two-wheel robot.' },
  },
];

/** Full 400-part IoT catalog: curated baseline + wave-2 (90) + wave-3 (300 researched additions). */
export const PARTS: ComponentPackage[] = [...BASE_PARTS, ...EXTRA_PARTS, ...WAVE3_PARTS];

