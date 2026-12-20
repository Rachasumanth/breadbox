// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Replay a recorded HIL serial log (from a real board or the simulator) and check telemetry.
 *
 * Usage:
 *   npm run hil:replay -- --file docs/pilot/sample-hil-log.txt
 *   npm run hil:replay -- --file my-log.txt --expect '{"D2":1,"D13":0}'
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareTelemetry, summarizeTelemetryLog } from '@breadbox/telemetry';

const args = process.argv.slice(2);
const getArg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const fileArg = getArg('file') ?? args.find((a) => !a.startsWith('--') && !a.startsWith('{'));
const file = resolve(process.cwd(), fileArg ?? 'docs/pilot/sample-hil-log.txt');

let log: string;
try {
  log = readFileSync(file, 'utf8');
} catch (e) {
  console.error(`Could not read HIL log ${file}: ${(e as Error).message}`);
  process.exit(2);
}

const summary = summarizeTelemetryLog(log);
console.log(`HIL log: ${file}`);
console.log(`frames: ${summary.frames} | text lines: ${summary.textLines} | duration: ${summary.durationMs ?? 'n/a'} ms | pin changes: ${summary.pinChanges} | ADC channels: ${summary.adcChannels.join(', ') || 'none'}`);
if (summary.latest) {
  console.log('latest frame:', JSON.stringify(summary.latest));
}

if (summary.frames === 0) {
  console.error('No @B: telemetry frames found. Make sure the firmware includes breadbox_telemetry.h and Serial is at 115200 baud.');
  process.exit(1);
}

const expectRaw = getArg('expect');
if (expectRaw) {
  let expected: Record<string, number>;
  try {
    expected = JSON.parse(expectRaw);
  } catch {
    console.error?.(`--expect must be JSON like '{"D2":1}'`);
    process.exit(2);
  }
  const cmp = compareTelemetry(expected, summary.latest);
  if (cmp.matches) {
    console.log('✓ latest pin values match expectations');
  } else {
    console.error('✗ pin mismatches vs expectation:');
    for (const d of cmp.diffs) console.error(`  ${d.key}: expected ${d.sim}, observed ${d.real}`);
    process.exit(1);
  }
}
process.exit(0);
