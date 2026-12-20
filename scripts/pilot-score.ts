// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Score a Breadbox pilot results file and print the go / no-go decision.
 *
 * Usage:
 *   npm run pilot:score                                  # uses docs/pilot/sample-results.json
 *   npm run pilot:score -- docs/pilot/results-2027-01.json
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatScorecard, scorePilot, type PilotResults } from '@breadbox/artifacts';

const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const file = resolve(process.cwd(), arg ?? 'docs/pilot/sample-results.json');

let results: PilotResults;
try {
  results = JSON.parse(readFileSync(file, 'utf8')) as PilotResults;
} catch (e) {
  console.error(`Could not read pilot results from ${file}: ${(e as Error).message}`);
  console.error('Use docs/pilot/results-template.json as the starting point.');
  process.exit(2);
}

if (!Array.isArray(results.teams) || results.teams.length === 0) {
  console.error('Pilot results must contain at least one team in "teams".');
  process.exit(2);
}

const card = scorePilot(results);
console.log(formatScorecard(card));
process.exit(card.verdict === 'go' ? 0 : 1);
