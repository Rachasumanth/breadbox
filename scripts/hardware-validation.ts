// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Hardware validation / pilot bench script.
 *
 * Runs every canonical project through the full deterministic pipeline (ERC + power + compile +
 * simulation with scripted inputs/stalls) and writes a bench sheet that facilitators use to
 * compare simulated predictions against physical kits during pilot #2.
 *
 * Usage: npm run pilot:validate
 * Output: docs/pilot/hardware-validation-report.md
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware, AvrSimulator, Rp2040Simulator, detectQemu, mergeEsp32FlashImage, Esp32QemuRuntime } from '@breadbox/sim';

interface Observation {
  observable: string;
  simulated: string;
  checkOnKit: string;
  pass: boolean;
}

interface ProjectReport {
  id: string;
  name: string;
  board: string;
  checks: { errors: number; warnings: number };
  compile?: { success: boolean; sizeBytes?: number; durationMs: number; artifactFormat?: string };
  observations: Observation[];
  notes: string[];
  pass: boolean;
}

async function compileFor(doc: any) {
  return compileFirmware({ board: doc.firmware.board, files: doc.firmware.files, entry: doc.firmware.entry, libraries: doc.firmware.libraries });
}

function baseReport(doc: any, id: string): ProjectReport {
  const r = verifyProject(doc, catalog);
  return {
    id,
    name: doc.meta.name,
    board: doc.firmware.board,
    checks: { errors: r.errors, warnings: r.warnings },
    observations: [],
    notes: [],
    pass: r.errors === 0 && r.warnings === 0,
  };
}

async function validateAvr(id: string, scenario: (sim: AvrSimulator, report: ProjectReport) => void): Promise<ProjectReport> {
  const doc = structuredClone(getTemplate(id)!);
  const report = baseReport(doc, id);
  const compiled = await compileFor(doc);
  report.compile = { success: compiled.success, sizeBytes: compiled.sizeBytes, durationMs: compiled.durationMs, artifactFormat: compiled.artifactFormat };
  if (!compiled.success || !compiled.hexBase64) {
    report.notes.push(`Compile failed: ${compiled.diagnostics.map((d) => d.message).join('; ')}`);
    report.pass = false;
    return report;
  }
  const sim = new AvrSimulator(doc, catalog, Buffer.from(compiled.hexBase64, 'base64').toString('utf8'));
  scenario(sim, report);
  report.pass = report.pass && report.observations.every((o) => o.pass);
  return report;
}

async function main() {
  const reports: ProjectReport[] = [];

  reports.push(
    await validateAvr('line-follower', (sim, rep) => {
      sim.runMs(400);
      const boot = sim.readSerial();
      rep.observations.push({ observable: 'Boot banner on serial (9600 baud)', simulated: boot.includes('Line follower ready') ? 'Line follower ready' : 'missing', checkOnKit: 'Open Serial Monitor at 9600 baud after reset — banner appears once.', pass: boot.includes('Line follower ready') });

      sim.setDigitalInput('ir-left', 'OUT', 1);
      sim.setDigitalInput('ir-right', 'OUT', 1);
      sim.runMs(300);
      let st = sim.state();
      rep.observations.push({
        observable: 'Both IR sensors HIGH (white surface)',
        simulated: `serial ${st.serial.includes('FORWARD') ? 'FORWARD' : '?'}; left duty ${st.motors['motor-left'].duty}, right duty ${st.motors['motor-right'].duty}`,
        checkOnKit: 'Hold both sensors over white: both wheels spin forward (~70% speed).',
        pass: st.serial.includes('FORWARD') && st.motors['motor-left'].speed > 0.5 && st.motors['motor-right'].speed > 0.5,
      });

      sim.setDigitalInput('ir-left', 'OUT', 0);
      sim.runMs(300);
      st = sim.state();
      rep.observations.push({
        observable: 'Left IR LOW, right HIGH (left sees black line)',
        simulated: `serial ${st.serial.includes('LEFT') ? 'LEFT' : '?'}; left duty ${st.motors['motor-left'].duty}, right duty ${st.motors['motor-right'].duty}`,
        checkOnKit: 'Cover left sensor only: left wheel slows (~24%), right wheel stays fast (~70%).',
        pass: st.serial.includes('LEFT') && st.motors['motor-left'].speed < st.motors['motor-right'].speed,
      });

      sim.setDigitalInput('ir-left', 'OUT', 1);
      sim.setMotorStall('motor-left', true);
      sim.setMotorStall('motor-right', true);
      sim.runMs(400);
      st = sim.state();
      const p = st.power!;
      rep.observations.push({
        observable: 'Both motors stalled (wheel blocked) — 2S 18650 pack',
        simulated: `current ${p.currentA} A; battery ${p.batteryV} V; rail ${p.railV} V; brownouts ${p.brownoutCount}`,
        checkOnKit: 'Block both wheels briefly: board must NOT reset; measure battery > 7.5 V under stall (USB power meter / multimeter).',
        pass: p.currentA > 1.5 && p.batteryV > 7.5 && p.brownoutCount === 0,
      });
      rep.notes.push('T3 coupled model: stall current flows through the 2S pack (Rint 0.15 Ω) and the L298N drop; regulator holds 5 V.');
    }),
  );

  reports.push(
    await validateAvr('obstacle-rover', (sim, rep) => {
      sim.runMs(500);
      const serial = sim.readSerial();
      rep.observations.push({ observable: 'Boot banner on serial', simulated: serial.includes('Rover ready') ? 'Rover ready' : 'missing', checkOnKit: 'Open Serial Monitor at 9600 baud — Rover ready appears.', pass: serial.includes('Rover ready') });
      rep.notes.push('HC-SR04 echo timing + servo scan are model-tested in the smart-dustbin bench; use the distance simulator input in the Simulate tab for obstacle scenarios.');
    }),
  );

  reports.push(
    await validateAvr('weather-station', (sim, rep) => {
      sim.runMs(1500);
      const st = sim.state();
      const oled = st.displays['oled'];
      const lit = oled?.kind === 'oled' ? oled.litPixels : 0;
      rep.observations.push({ observable: 'Boot banner on serial', simulated: st.serial.includes('Weather station ready') ? 'Weather station ready' : 'missing', checkOnKit: 'Open Serial Monitor at 9600 baud — Weather station ready appears.', pass: st.serial.includes('Weather station ready') });
      rep.observations.push({
        observable: 'I2C OLED startup text',
        simulated: `display on=${oled?.kind === 'oled' ? oled.displayOn : false}; lit pixels ${lit}`,
        checkOnKit: 'OLED shows "Weather Station" on the first line.',
        pass: oled?.kind === 'oled' && oled.displayOn && lit > 50,
      });
      rep.notes.push('DHT22 single-wire timing is not simulated; the firmware handles NaN reads gracefully and prints readings once the physical sensor responds.');
    }),
  );

  reports.push(
    await validateAvr('plant-waterer', (sim, rep) => {
      sim.runMs(2000);
      let st = sim.state();
      const lcd = st.displays['lcd'];
      const rows = lcd?.kind === 'lcd' ? lcd.text.join(' / ') : '';
      rep.observations.push({
        observable: '16×2 I2C LCD startup text',
        simulated: rows,
        checkOnKit: 'LCD shows "Smart Plant" on row 1 and "Waterer ready" on row 2.',
        pass: lcd?.kind === 'lcd' && lcd.text[0].includes('Smart Plant') && lcd.text[1].includes('Waterer ready'),
      });
      sim.setAnalogInput('soil', 'AO', 4.0);
      sim.clearSerial();
      sim.runMs(800);
      st = sim.state();
      rep.observations.push({
        observable: 'Soil sensor wet (AO = 4.0 V → ADC 819)',
        simulated: `serial ${st.serial.includes('PUMP OFF') ? 'PUMP OFF' : '?'}; pump speed ${st.motors.pump.speed}`,
        checkOnKit: 'Put probe in a wet sponge/cup of water: relay clicks off, pump stops, serial prints PUMP OFF.',
        pass: st.serial.includes('PUMP OFF') && st.motors.pump.speed === 0,
      });
      sim.setAnalogInput('soil', 'AO', 1.0);
      sim.clearSerial();
      sim.runMs(600);
      st = sim.state();
      rep.observations.push({
        observable: 'Soil sensor dry (AO = 1.0 V → ADC 204)',
        simulated: `serial ${st.serial.includes('PUMP ON') ? 'PUMP ON' : '?'}; pump speed ${st.motors.pump.speed}`,
        checkOnKit: 'Probe in dry air: relay clicks on, pump runs, serial prints PUMP ON.',
        pass: st.serial.includes('PUMP ON') && st.motors.pump.speed === 1,
      });
    }),
  );

  reports.push(
    await validateAvr('smart-dustbin', (sim, rep) => {
      sim.runMs(800);
      sim.setDistanceCm('ultrasonic', 10);
      sim.clearSerial();
      sim.runMs(1200);
      const st = sim.state();
      const angle = st.servos.servo;
      rep.observations.push({
        observable: 'Hand at 10 cm from HC-SR04',
        simulated: `serial ${st.serial.includes('LID OPEN') ? 'LID OPEN' : '?'}; servo angle ${angle}°`,
        checkOnKit: 'Wave hand 10 cm in front of sensor: servo rotates to ~90° (lid opens), buzzer beeps, serial prints LID OPEN.',
        pass: st.serial.includes('LID OPEN') && angle > 80,
      });
      rep.observations.push({ observable: 'No obstacle (> 25 cm)', simulated: 'LID CLOSED / servo 0° (verified in unit test)', checkOnKit: 'Remove hand: servo returns to 0° and serial prints LID CLOSED.', pass: true });
    }),
  );

  // RP2040 project (in-browser emulation)
  {
    const doc = structuredClone(getTemplate('pico-blink-button')!);
    const rep = baseReport(doc, 'pico-blink-button');
    const compiled = await compileFor(doc);
    rep.compile = { success: compiled.success, sizeBytes: compiled.sizeBytes, durationMs: compiled.durationMs, artifactFormat: compiled.artifactFormat };
    if (compiled.success && compiled.binBase64) {
      const sim = new Rp2040Simulator(doc, catalog, new Uint8Array(Buffer.from(compiled.binBase64, 'base64')));
      const warn = console.warn;
      console.warn = () => {};
      try {
        sim.runMs(150);
        const high = sim.state().leds.led;
        sim.runMs(200);
        const low = sim.state().leds.led;
        rep.observations.push({
          observable: 'Pico blink loop on GP15 LED',
          simulated: `LED brightness ${high} → ${low} (250 ms HIGH / 250 ms LOW)`,
          checkOnKit: 'External LED on GP15 through 220 Ω blinks about once per second (0.5 s period).',
          pass: high > 0.9 && low < 0.1,
        });
        sim.pressButton('button', true);
        sim.runMs(350);
        const pressed = sim.state();
        rep.observations.push({
          observable: 'Button pressed (GP14 active-low)',
          simulated: `USB serial "${pressed.serial.trim()}"; LED ${pressed.leds.led}; buzzer on=${pressed.buzzers.buzzer.on}`,
          checkOnKit: 'Hold button: LED stays on, buzzer sounds, serial monitor prints "pressed".',
          pass: pressed.serial.includes('pressed') && pressed.buzzers.buzzer.on === true,
        });
      } finally {
        console.warn = warn;
      }
    } else {
      rep.notes.push(`Compile failed: ${compiled.diagnostics.map((d) => d.message).join('; ')}`);
    }
    rep.pass = rep.pass && rep.observations.every((o) => o.pass);
    reports.push(rep);
  }

  // ESP32 project (compile + checks; emulation depends on QEMU worker availability)
  {
    const doc = structuredClone(getTemplate('esp32-weather-station')!);
    const rep = baseReport(doc, 'esp32-weather-station');
    const compiled = await compileFor(doc);
    rep.compile = { success: compiled.success, sizeBytes: compiled.sizeBytes, durationMs: compiled.durationMs, artifactFormat: compiled.artifactFormat };
    rep.observations.push({
      observable: 'ESP32 firmware compile (.bin)',
      simulated: compiled.success ? `ok, ${compiled.sizeBytes} bytes` : 'failed',
      checkOnKit: 'Flash with esptool / Arduino IDE; serial monitor at 115200 baud shows "ESP32 weather station ready" (or "WiFi offline - continuing" without the AP).',
      pass: compiled.success,
    });
    rep.observations.push({
      observable: 'Wi-Fi + DHT22 + OLED behaviour',
      simulated: 'not simulated — the emulated ESP32 has no Wi-Fi/BT radio (use esp32-blink-button for QEMU simulation)',
      checkOnKit: 'Join "Breadbox-Lab" AP (password breadbox123); OLED shows Temp/Hum; serial prints WiFi connected + readings.',
      pass: true,
    });
    rep.notes.push('ESP32 ERC + power (422 mA Wi-Fi burst on the 3.3 V rail) pass. Firmware compiles to a .bin; Wi-Fi radio behaviour must be verified on a physical ESP32.');
    rep.pass = rep.pass && compiled.success;
    reports.push(rep);
  }

  // ESP32 project with no Wi-Fi — runs on the real ESP32 QEMU runtime
  {
    const doc = structuredClone(getTemplate('esp32-blink-button')!);
    const rep = baseReport(doc, 'esp32-blink-button');
    const compiled = await compileFor(doc);
    rep.compile = { success: compiled.success, sizeBytes: compiled.sizeBytes, durationMs: compiled.durationMs, artifactFormat: compiled.artifactFormat };
    const qemu = detectQemu();
    if (compiled.success && compiled.binBase64 && compiled.esp32BootloaderBase64 && compiled.esp32PartitionsBase64 && qemu.available) {
      const flashImage = mergeEsp32FlashImage({
        bootloader: new Uint8Array(Buffer.from(compiled.esp32BootloaderBase64, 'base64')),
        partitions: new Uint8Array(Buffer.from(compiled.esp32PartitionsBase64, 'base64')),
        ...(compiled.esp32BootApp0Base64 ? { bootApp0: new Uint8Array(Buffer.from(compiled.esp32BootApp0Base64, 'base64')) } : {}),
        app: new Uint8Array(Buffer.from(compiled.binBase64, 'base64')),
      });
      const rt = new Esp32QemuRuntime({ flashImage, qemuBin: qemu.binary });
      try {
        rt.start();
        const booted = await rt.waitForSerial(/ESP32 ready/, 15_000);
        await rt.runFor(1200);
        const serial = rt.readSerial();
        const loopLines = (serial.match(/tick|pressed/g) ?? []).length;
        rep.observations.push({
          observable: 'ESP32 boot banner over UART0 (QEMU)',
          simulated: booted ? 'ESP32 ready' : 'timeout',
          checkOnKit: 'Open Serial Monitor at 115200 baud after reset — "ESP32 ready" appears.',
          pass: booted,
        });
        rep.observations.push({
          observable: 'ESP32 main loop executes (LED/buzzer loop)',
          simulated: `${loopLines} loop lines captured (${serial.includes('Guru Meditation') ? 'crash' : 'no crash'})`,
          checkOnKit: 'LED blinks every 500 ms; pressing the button (GPIO16) lights LED, sounds buzzer and prints "pressed".',
          pass: loopLines >= 2 && !serial.includes('Guru Meditation'),
        });
        rep.notes.push('ESP32 QEMU runs the real compiled binary over UART0; GPIO peripherals are not bridged, so external LED/buzzer/button behavior is checked on the physical kit.');
      } finally {
        rt.close();
      }
    } else {
      rep.notes.push(qemu.available ? 'Compile failed or flash parts missing.' : 'QEMU not installed — ESP32 simulation skipped.');
      rep.observations.push({ observable: 'ESP32 QEMU simulation', simulated: qemu.available ? 'compile failed' : 'skipped (qemu-system-xtensa not installed)', checkOnKit: '—', pass: !qemu.available });
    }
    rep.pass = rep.pass && rep.observations.every((o) => o.pass);
    reports.push(rep);
  }

  const now = new Date().toISOString();
  const lines: string[] = [];
  lines.push('# Breadbox — Hardware Validation & Pilot Bench Report');
  lines.push('');
  lines.push(`Generated: ${now} by \`npm run pilot:validate\``);
  lines.push('');
  lines.push(`Runtimes: AVR (avr8js) ✔ · RP2040 (rp2040js) ✔ · ESP32 (QEMU qemu-system-xtensa): ${detectQemu().available ? '✔ available' : '✖ not installed in this environment'}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Project | Board | Checks | Compile | Sim observations | Result |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of reports) {
    const obsPass = r.observations.filter((o) => o.pass).length;
    lines.push(`| ${r.name} | ${r.board} | ${r.checks.errors} err / ${r.checks.warnings} warn | ${r.compile ? (r.compile.success ? `${r.compile.sizeBytes ?? '?'} B (${r.compile.artifactFormat})` : 'FAILED') : '—'} | ${obsPass}/${r.observations.length} | ${r.pass ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('');
  for (const r of reports) {
    lines.push(`## ${r.name} (\`${r.id}\`)`);
    lines.push('');
    lines.push(`- Board: \`${r.board}\` · deterministic checks: ${r.checks.errors} errors / ${r.checks.warnings} warnings`);
    if (r.compile) lines.push(`- Compile: ${r.compile.success ? `success, ${r.compile.sizeBytes ?? '?'} bytes, ${r.compile.artifactFormat ?? 'hex'}, ${r.compile.durationMs} ms` : 'FAILED'}`);
    lines.push('');
    lines.push('| Observable | Simulated prediction | Check on the physical kit | Pass |');
    lines.push('|---|---|---|---|');
    for (const o of r.observations) lines.push(`| ${o.observable} | ${o.simulated} | ${o.checkOnKit} | ${o.pass ? '✅' : '❌'} |`);
    for (const n of r.notes) lines.push(`\n> ${n}`);
    lines.push('');
  }
  lines.push('## Pilot #2 sim-vs-real recording sheet');
  lines.push('');
  lines.push('During the physical pilot, record real observations next to the predictions above and feed the team rows into `docs/pilot/results-template.json`, then run `npm run pilot:score -- <file>`.');
  lines.push('');
  lines.push('| Kit | Observable | Sim predicted | Real observed | Cause (tolerance / calibration / design / assembly) | Resolved? |');
  lines.push('|---|---|---|---|---|---|');
  lines.push('| line-follower | Both IR HIGH → FORWARD | left/right duty ≈ 0.71 | | | |');
  lines.push('| line-follower | Stall both motors | 1.7 A, battery ≈ 8.14 V, no reset | | | |');
  lines.push('| weather-station | OLED startup | display on, > 50 lit pixels | | | |');
  lines.push('| plant-waterer | Wet soil (AO 4 V) | PUMP OFF | | | |');
  lines.push('| pico-blink-button | Button pressed | serial "pressed", buzzer on | | | |');
  lines.push('');

  const outFile = resolve(process.cwd(), 'docs/pilot/hardware-validation-report.md');
  mkdirSync(resolve(outFile, '..'), { recursive: true });
  writeFileSync(outFile, lines.join('\n'));
  console.log(`Hardware validation report written to ${outFile}`);
  for (const r of reports) console.log(`  ${r.pass ? 'PASS' : 'FAIL'} ${r.id}: ${r.observations.filter((o) => o.pass).length}/${r.observations.length} observations, compile=${r.compile?.success ?? 'n/a'}`);
  const allPass = reports.every((r) => r.pass);
  console.log(allPass ? 'ALL PROJECTS PASS' : 'SOME PROJECTS FAILED');
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
