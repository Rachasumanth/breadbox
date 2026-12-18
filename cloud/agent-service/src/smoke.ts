/**
 * Live agent smoke test against the Fireworks API.
 *
 * Usage:
 *   npx tsx cloud/agent-service/src/smoke.ts --scenario led-button
 *   npx tsx cloud/agent-service/src/smoke.ts --scenario from-scratch --max-turns 30 --accept
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { applyPatch, verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from '@breadbox/sim';
import { AvrSimulator } from '@breadbox/sim/runtime';
import { runAgent, loadEnv, loadFireworksConfig } from './index.js';

loadEnv();

const args = process.argv.slice(2);
const getArg = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const hasFlag = (name: string) => args.includes(`--${name}`);

const scenario = getArg('scenario', 'led-button')!;
const maxTurns = Number(getArg('max-turns', scenario === 'from-scratch' ? '32' : '20'));
const accept = hasFlag('accept');

function baseWeather() {
  return structuredClone(getTemplate('weather-station')!);
}

function bareUno() {
  const doc = structuredClone(getTemplate('line-follower')!);
  doc.id = 'smoke-from-scratch';
  doc.meta.name = 'Bare Uno project';
  doc.components = { uno: doc.components.uno };
  doc.nets = {};
  doc.wires = {};
  doc.firmware = {
    board: 'arduino-uno-r3',
    framework: 'arduino',
    entry: 'sketch.ino',
    libraries: [],
    files: {
      'sketch.ino': 'void setup() {\n  Serial.begin(9600);\n  Serial.println("Bare project ready");\n}\n\nvoid loop() {\n}\n',
    },
  };
  return doc;
}

const scenarioDefs: Record<string, { doc: () => any; prompt: string }> = {
  'led-button': {
    doc: baseWeather,
    prompt:
      'Add a status LED (led-5mm) with a 220 ohm resistor (resistor-220) on pin D12, and a push button (push-button) on pin D2. Wire them properly (power and ground). Update the firmware so the LED blinks every 500 ms and the serial monitor prints "pressed" whenever the button is pressed. Verify with ERC, compile and simulation.',
  },
  'from-scratch': {
    doc: bareUno,
    prompt:
      'Build a complete line-following robot from scratch on this bare Arduino Uno: two IR line sensors (ir-line-sensor), an L298N motor driver (l298n-module), two TT gear motors (tt-gear-motor), a 2S 18650 battery pack (battery-2s-18650), a 470uF capacitor (capacitor-470uf) and a caster wheel. Place the parts neatly without overlaps, wire everything (power, ground, driver outputs, driver inputs, sensors), and write line-follower firmware. Verify with ERC, power budget, compile and a simulation where both sensors read HIGH and the robot drives forward.',
  },
  'fix-9v': {
    doc: () => {
      const d = structuredClone(getTemplate('line-follower')!);
      d.components.battery.partId = 'battery-9v-pp3';
      return d;
    },
    prompt:
      'The power budget check says this robot has a battery problem under motor stall. Diagnose it with the power budget tool, fix the design so the rover runs reliably, and verify again.',
  },
};

const def = scenarioDefs[scenario];
if (!def) {
  console.error(`Unknown scenario "${scenario}". Available: ${Object.keys(scenarioDefs).join(', ')}`);
  process.exit(1);
}

const config = loadFireworksConfig(process.env);
console.log(`Fireworks project: ${config.projectId ?? '(unset)'} | model: ${config.model} | scenario: ${scenario}`);
const started = Date.now();
const proposal = await runAgent({
  prompt: def.prompt,
  doc: def.doc(),
  catalog,
  config,
  maxTurns,
  onEvent: (ev) => {
    if (ev.type === 'turn') console.log(`\n— turn ${ev.turn} —`);
    else if (ev.type === 'tool_call') console.log(`  → ${ev.name}(${JSON.stringify(ev.args).slice(0, 160)})`);
    else if (ev.type === 'tool_result') console.log(`    ${ev.ok ? '✓' : '✗'} ${ev.summary}`);
    else if (ev.type === 'assistant' && ev.content) console.log(`  assistant: ${ev.content.slice(0, 400)}`);
    else if (ev.type === 'verification') console.log(`  verification: ${ev.errors} errors, ${ev.warnings} warnings`);
    else if (ev.type === 'error') console.log(`  ERROR: ${ev.message}`);
  },
});

console.log('\n================ PROPOSAL ================');
console.log(`id: ${proposal.id}`);
console.log(`stopReason: ${proposal.stopReason}${proposal.error ? ` (${proposal.error})` : ''}`);
console.log(`model: ${proposal.model} | turns: ${proposal.turns} | tokens: ${proposal.usage.totalTokens} | cost: $${proposal.usage.costUsd.toFixed(4)} | ${(Date.now() - started) / 1000}s`);
console.log('diff:');
for (const line of proposal.diff.summaryLines) console.log('  ' + line);
console.log(`verifier: ${proposal.verifier.errors} errors, ${proposal.verifier.warnings} warnings`);
for (const d of proposal.verifier.diagnostics) console.log(`  [${d.severity}] ${d.code}: ${d.message}`);
if (proposal.lastSimulation) console.log('last simulation:', JSON.stringify(proposal.lastSimulation).slice(0, 800));
console.log('summary:', proposal.summary);

const outDir = '/tmp/opencode/breadbox';
mkdirSync(outDir, { recursive: true });
const outFile = `${outDir}/smoke-${scenario}.json`;
writeFileSync(outFile, JSON.stringify(proposal, null, 2));
console.log(`proposal written to ${outFile}`);

if (accept) {
  const accepted = applyPatch(def.doc(), proposal.patch);
  const report = verifyProject(accepted, catalog);
  console.log(`\nACCEPTED: ${report.errors} errors, ${report.warnings} warnings`);
  const compiled = await compileFirmware({
    board: accepted.firmware.board,
    files: accepted.firmware.files,
    entry: accepted.firmware.entry,
    libraries: accepted.firmware.libraries,
  });
  console.log(`compile: ${compiled.success} ${compiled.sizeBytes ?? ''} bytes`);
  if (compiled.success && compiled.hexBase64) {
    const hex = Buffer.from(compiled.hexBase64, 'base64').toString('utf8');
    const sim = new AvrSimulator(accepted, catalog, hex);
    sim.runMs(1200);
    if (accepted.components.button) sim.pressButton('button', true);
    if (accepted.components['ir-left']) sim.setDigitalInput('ir-left', 'OUT', 1);
    if (accepted.components['ir-right']) sim.setDigitalInput('ir-right', 'OUT', 1);
    sim.runMs(1200);
    const st = sim.state();
    console.log('sim serial:', JSON.stringify(st.serial.slice(-400)));
    console.log('sim leds:', JSON.stringify(st.leds), 'motors:', JSON.stringify(st.motors));
  }
}
process.exit(proposal.stopReason === 'error' ? 1 : 0);
