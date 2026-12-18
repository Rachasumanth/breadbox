import type { Part, ProjectDoc } from '../types';

export type LanguageId = 'cpp' | 'python';
export type FrameworkId = 'arduino' | 'baremetal-avr' | 'esp-idf' | 'micropython' | 'circuitpython' | 'pico-sdk' | 'platformio' | 'zephyr' | 'mbed';

export interface ToolchainOption {
  framework: FrameworkId;
  label: string;
  language: LanguageId;
  extension: string;
  entry: string;
  artifact: 'hex' | 'bin' | 'uf2' | 'py';
  note: string;
}

export interface BoardProfile {
  id: string;
  family: 'avr' | 'espressif' | 'rp2040' | 'arm';
  label: string;
  mcu: string;
  flashBytes: number;
  sramBytes: number;
  fqbn?: string;
  toolchains: ToolchainOption[];
}

const ARDUINO_AVR: ToolchainOption = {
  framework: 'arduino',
  label: 'Arduino C/C++',
  language: 'cpp',
  extension: 'cpp',
  entry: 'src/main.cpp',
  artifact: 'hex',
  note: 'arduino-cli · arduino:avr',
};

const MICROPYTHON: ToolchainOption = {
  framework: 'micropython',
  label: 'MicroPython',
  language: 'python',
  extension: 'py',
  entry: 'src/main.py',
  artifact: 'py',
  note: 'mpy-cross / Python syntax check · Raw-REPL upload',
};

const CIRCUITPYTHON: ToolchainOption = {
  framework: 'circuitpython',
  label: 'CircuitPython',
  language: 'python',
  extension: 'py',
  entry: 'src/code.py',
  artifact: 'py',
  note: 'Python syntax check · UF2 / CIRCUITPY drive sync',
};

export const BOARD_PROFILES: BoardProfile[] = [
  {
    id: 'arduino-uno-r3',
    family: 'avr',
    label: 'Arduino Uno R3',
    mcu: 'ATmega328P',
    flashBytes: 32256,
    sramBytes: 2048,
    fqbn: 'arduino:avr:uno',
    toolchains: [ARDUINO_AVR, { ...ARDUINO_AVR, framework: 'baremetal-avr', label: 'Bare-metal AVR-GCC', note: 'avr-gcc · register-level firmware' }],
  },
  {
    id: 'arduino-nano-v3',
    family: 'avr',
    label: 'Arduino Nano V3',
    mcu: 'ATmega328P',
    flashBytes: 30720,
    sramBytes: 2048,
    fqbn: 'arduino:avr:nano',
    toolchains: [ARDUINO_AVR],
  } as unknown as BoardProfile,
  {
    id: 'arduino-mega-2560',
    family: 'avr',
    label: 'Arduino Mega 2560',
    mcu: 'ATmega2560',
    flashBytes: 253952,
    sramBytes: 8192,
    fqbn: 'arduino:avr:mega',
    toolchains: [ARDUINO_AVR],
  },
  {
    id: 'esp32-devkit-v1',
    family: 'espressif',
    label: 'ESP32 DevKit V1',
    mcu: 'ESP32-WROOM-32',
    flashBytes: 1310720,
    sramBytes: 327680,
    fqbn: 'esp32:esp32:esp32',
    toolchains: [
      { framework: 'arduino', label: 'Arduino C/C++', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'bin', note: 'arduino-cli · esp32:esp32' },
      { framework: 'esp-idf', label: 'ESP-IDF', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'bin', note: 'ESP-IDF CMake toolchain' },
      MICROPYTHON,
    ],
  },
  {
    id: 'esp32-s3-devkitc-1',
    family: 'espressif',
    label: 'ESP32-S3 DevKitC-1',
    mcu: 'ESP32-S3',
    flashBytes: 8388608,
    sramBytes: 524288,
    fqbn: 'esp32:esp32:esp32s3',
    toolchains: [
      { framework: 'arduino', label: 'Arduino C/C++', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'bin', note: 'arduino-cli · esp32:esp32' },
      MICROPYTHON,
    ],
  },
  {
    id: 'esp8266-nodemcu-v3',
    family: 'espressif',
    label: 'ESP8266 NodeMCU v3',
    mcu: 'ESP8266EX',
    flashBytes: 1044464,
    sramBytes: 81920,
    fqbn: 'esp8266:esp8266:nodemcuv2',
    toolchains: [
      { framework: 'arduino', label: 'Arduino C/C++', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'bin', note: 'arduino-cli · esp8266:esp8266' },
      MICROPYTHON,
    ],
  },
  {
    id: 'raspberry-pi-pico',
    family: 'rp2040',
    label: 'Raspberry Pi Pico (RP2040)',
    mcu: 'RP2040',
    flashBytes: 2097152,
    sramBytes: 264192,
    fqbn: 'rp2040:rp2040:rpipico',
    toolchains: [
      { framework: 'arduino', label: 'Arduino-Pico C++', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'uf2', note: 'arduino-cli · rp2040:rp2040' },
      MICROPYTHON,
      CIRCUITPYTHON,
      { framework: 'pico-sdk', label: 'Pico C SDK', language: 'cpp', extension: 'cpp', entry: 'src/main.cpp', artifact: 'uf2', note: 'CMake + arm-none-eabi-gcc' },
    ],
  },
  {
    id: 'raspberry-pi-5',
    family: 'arm',
    label: 'Raspberry Pi 5',
    mcu: 'BCM2712',
    flashBytes: 0,
    sramBytes: 4294967296,
    toolchains: [MICROPYTHON, CIRCUITPYTHON],
  },
  {
    id: 'raspberry-pi-4-model-b',
    family: 'arm',
    label: 'Raspberry Pi 4 Model B',
    mcu: 'BCM2711',
    flashBytes: 0,
    sramBytes: 2147483648,
    toolchains: [MICROPYTHON, CIRCUITPYTHON],
  },
];

/** Extra registry entries shown in the Boards tab (even when not placed in DESIGN). */
export const EXTRA_BOARD_FAMILIES: Array<{ family: string; targets: string; languages: string; artifacts: string }> = [
  { family: 'AVR / Arduino', targets: 'Uno R3, Nano V3, Mega 2560, Pro Mini', languages: 'Arduino C/C++ (.ino/.cpp), Bare-metal AVR-GCC', artifacts: '.hex, .elf' },
  { family: 'Espressif', targets: 'ESP32 DevKit V1, ESP32-S3, ESP32-C3, ESP8266', languages: 'Arduino C/C++, ESP-IDF (C/C++), MicroPython', artifacts: '.bin, .elf, .py' },
  { family: 'Raspberry Pi', targets: 'RP2040 Pico, Pico W, Pico 2 (RP2350)', languages: 'MicroPython, CircuitPython, Arduino-Pico C++, Pico C SDK', artifacts: '.uf2, .elf, .py' },
  { family: 'ARM / STM32 / Others', targets: 'STM32F103 Blue Pill, Nucleo, Teensy 4.x, nRF52840, Seeed XIAO', languages: 'Arduino / PlatformIO C++, Zephyr / Mbed / MicroPython', artifacts: '.bin, .hex, .elf' },
];

export function profileFor(boardId: string): BoardProfile {
  const found = BOARD_PROFILES.find((b) => b.id === boardId);
  if (found) return found;
  const flash = boardId.includes('esp32') ? 1310720 : boardId.includes('pico') ? 2097152 : boardId.includes('mega') ? 253952 : 32256;
  const sram = boardId.includes('esp32') ? 327680 : boardId.includes('pico') ? 264192 : boardId.includes('mega') ? 8192 : 2048;
  return {
    id: boardId,
    family: boardId.includes('esp') ? 'espressif' : boardId.includes('pico') ? 'rp2040' : 'avr',
    label: boardId,
    mcu: boardId,
    flashBytes: flash,
    sramBytes: sram,
    toolchains: boardId.includes('esp') || boardId.includes('pico') ? [MICROPYTHON, CIRCUITPYTHON] : [ARDUINO_AVR],
  };
}

export interface BoardInstance {
  id: string;
  componentId: string;
  boardId: string;
  label: string;
  profile: BoardProfile;
  framework: FrameworkId;
  language: LanguageId;
  toolchain: ToolchainOption;
}

export function listBoardInstances(doc: ProjectDoc, catalog: Part[]): BoardInstance[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const instances: BoardInstance[] = [];
  for (const [cid, comp] of Object.entries(doc.components)) {
    const part = byId.get(comp.partId);
    if (!part?.electrical.boardRules) continue;
    const profile = profileFor(comp.partId);
    const saved = (doc.firmware as any).boards?.[cid] as { framework?: FrameworkId; language?: LanguageId } | undefined;
    const toolchain =
      profile.toolchains.find((t) => t.framework === saved?.framework) ??
      profile.toolchains.find((t) => t.language === saved?.language) ??
      profile.toolchains[0];
    instances.push({
      id: cid,
      componentId: cid,
      boardId: comp.partId,
      label: `${part.name.replace(/\s*\(.*\)\s*$/, '')} #${instances.length + 1}`,
      profile,
      framework: toolchain.framework,
      language: toolchain.language,
      toolchain,
    });
  }
  return instances;
}

export function languageForFile(path: string): LanguageId {
  if (path.endsWith('.py')) return 'python';
  if (path.endsWith('.json')) return 'cpp';
  return 'cpp';
}

export function extensionForLanguage(lang: LanguageId): string {
  return lang === 'python' ? 'py' : 'cpp';
}

export function defaultToolchainFor(profile: BoardProfile, framework?: FrameworkId, language?: LanguageId): ToolchainOption {
  return (
    profile.toolchains.find((t) => t.framework === framework) ??
    profile.toolchains.find((t) => t.language === language) ??
    profile.toolchains[0]
  );
}
