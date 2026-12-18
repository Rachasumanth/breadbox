import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Scaffold a new catalog part JSON into packages/catalog/parts/<slug>.json.
 * Usage: npm run catalog:new -- my-sensor "My Sensor" sensor
 */
const [slug, name, category = 'sensor'] = process.argv.slice(2);
if (!slug || !name) {
  console.error('usage: catalog:new <slug> "<Name>" [category]');
  process.exit(1);
}
const dir = join(import.meta.dirname, '..', 'parts');
mkdirSync(dir, { recursive: true });
const file = join(dir, `${slug}.json`);
const skeleton = {
  schemaVersion: '0.1',
  id: slug,
  name,
  category,
  shape: { kind: 'box', size: [20, 20, 10], color: '#888888' },
  mechanical: { bbox: [20, 20, 10], frames: [] },
  electrical: {
    pins: [
      { id: 'VCC', position: [-5, 10, 0], normal: [0, 0, 1], role: 'power', direction: 'power', voltageDomain: 5, rail: '5V' },
      { id: 'GND', position: [0, 10, 0], normal: [0, 0, 1], role: 'ground', direction: 'power', voltageDomain: 0 },
      { id: 'OUT', position: [5, 10, 0], normal: [0, 0, 1], role: 'gpio', direction: 'out', voltageDomain: 5 },
    ],
  },
  behavioral: { kind: 'analog_sensor', params: { typicalMa: 5 } },
  sourcing: { offers: [], kitTags: [] },
  education: { summary: 'TODO: describe what this part does and how to wire it.' },
};
writeFileSync(file, JSON.stringify(skeleton, null, 2) + '\n');
console.log(`wrote ${file}`);
console.log('NOTE: TS catalog (src/parts.ts) is the runtime source of truth; port JSON parts into it after validation.');
