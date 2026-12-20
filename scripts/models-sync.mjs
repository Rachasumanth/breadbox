#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Copy accepted Wave-1 3D models from assets/models3d/<part-id>/model.glb into
 * apps/web/public/models/<part-id>.glb so Vite serves them with the web app.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_IDS = [
  'arduino-uno-r3',
  'esp32-devkit-v1',
  'hc-sr04',
  'sg90-servo',
  'l298n-module',
  'tt-gear-motor',
  'ssd1306-oled-i2c',
  'lcd-16x2-i2c',
  'dht11',
  'relay-module-5v',
  'arduino-nano-v3',
  'raspberry-pi-pico',
  'tb6612fng-module',
  'piezo-buzzer',
  'pump-5v-mini',
  'ir-line-sensor',
  'dht22',
  'soil-moisture-sensor',
  'ldr-module',
  'push-button',
  'led-5mm',
  'resistor-220',
  'capacitor-470uf',
  'battery-9v-pp3',
  'battery-2s-18650',
  'battery-4xaa',
  'usb-power-5v',
  'mini-breadboard',
  'caster-wheel',
  'esp8266-nodemcu-v3',
  'mpu6050-imu',
  'hc-sr501-pir',
  'raspberry-pi-5',
  'bmp280-barometer',
  'bme280-environmental',
  'rc522-rfid',
  'ds18b20-temperature',
  'neo-6m-gps',
  'mq-2-gas',
  'arduino-mega-2560',
  'raspberry-pi-4-model-b',
  'arduino-uno-r4-wifi',
  'hc-05-bluetooth',
  'sim800l-gsm-module',
  'tp4056-charger-module',
  'lm2596-buck-converter',
  'nrf24l01-module',
  'lora-sx1278-module',
  'esp32-cam',
  'esp32-s3-devkitc-1',
  'mg996r-servo',
  'ttp223-touch',
  'ir-obstacle-sensor',
  'flame-sensor',
  'sound-sensor-ky038',
  'rotary-encoder-module',
  'joystick-module',
  'potentiometer-10k',
  'ws2812b-led-strip',
  'rgb-led-module',
  'active-buzzer-5v',
  '28byj-48-stepper',
  'uln2003-stepper-driver',
  'drv8833-motor-driver',
  'l9110s-motor-driver',
  'a4988-stepper-driver',
  'nema17-stepper',
  'solenoid-lock-12v',
  'pca9685-servo-driver',
  'tm1637-7seg-display',
  'max7219-led-matrix',
  'ili9341-tft-spi',
  'lcd-20x4-i2c',
  'bh1750-light',
  'vl53l0x-tof',
  'hx711-load-cell',
  'acs712-current',
  'water-level-sensor',
  'lm35-temperature',
  'mq-135-air-quality',
  'hall-sensor-a3144',
  'pulse-heart-sensor',
  'fingerprint-r503',
  'irf520-mosfet-module',
  'mt3608-boost-converter',
  'lipo-battery-3v7',
  'breadboard-power-module',
  'solar-panel-5v',
  'resistor-10k',
  'resistor-1k',
  'capacitor-100nf-ceramic',
  'diode-1n4007',
  'transistor-bc547',
  'level-shifter-4ch',
  'jumper-wires-dupont',
  'breadboard-830-points',
  'robot-chassis-2wd-kit',
  'wheel-65mm-rubber',
  'esp-01-wifi',
  'usb-ttl-ch340-adapter',
];

const srcDir = path.join(ROOT, 'assets/models3d');
const dstDir = path.join(ROOT, 'apps/web/public/models');
fs.mkdirSync(dstDir, { recursive: true });

let ok = 0;
let bytes = 0;
for (const id of MODEL_IDS) {
  const src = path.join(srcDir, id, 'model.glb');
  const statsPath = path.join(srcDir, id, 'stats.json');
  const qaPath = path.join(srcDir, id, 'qa.md');
  if (!fs.existsSync(src)) {
    console.error(`MISSING ${id}: ${path.relative(ROOT, src)}`);
    continue;
  }
  if (!fs.existsSync(statsPath) || !fs.existsSync(qaPath)) {
    console.error(`INCOMPLETE ${id}: stats.json / qa.md missing`);
    continue;
  }
  const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
  if (stats.triangles > 60000) {
    console.error(`OVER BUDGET ${id}: ${stats.triangles} triangles`);
    continue;
  }
  if (stats.glbBytes > 900 * 1024) {
    console.error(`OVER BUDGET ${id}: ${(stats.glbBytes / 1024).toFixed(0)} KB GLB`);
    continue;
  }
  if (stats.bboxWithinTolerance === false) {
    console.error(`BBOX FAIL ${id}: ${stats.sizeMm?.join(' x ')} vs ${stats.expectedBboxMm?.join(' x ')}`);
    continue;
  }
  const dst = path.join(dstDir, `${id}.glb`);
  fs.copyFileSync(src, dst);
  bytes += fs.statSync(dst).size;
  ok += 1;
  console.log(
    `synced ${id.padEnd(22)} ${String(stats.triangles).padStart(6)} tris  ${(stats.glbBytes / 1024).toFixed(0).padStart(4)} KB  bbox ${stats.sizeMm.join(' x ')} mm`,
  );
}
console.log(`\n${ok}/${MODEL_IDS.length} models synced to apps/web/public/models (${(bytes / 1024).toFixed(0)} KB total)`);
if (ok !== MODEL_IDS.length) process.exit(1);
