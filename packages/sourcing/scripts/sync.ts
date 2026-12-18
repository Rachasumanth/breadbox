import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { syncOffers, snapshotAgeLabel } from '../src/index.js';

const outFile = resolve(import.meta.dirname, '../../../.data/offers-snapshot.json');
const snapshot = await syncOffers({
  delayMs: Number(process.env.SOURCING_DELAY_MS ?? 400),
  onProgress: (m) => console.log('  ' + m),
});
mkdirSync(resolve(outFile, '..'), { recursive: true });
writeFileSync(outFile, JSON.stringify(snapshot, null, 2));
console.log(`\nOffers snapshot written to ${outFile} (${snapshotAgeLabel(snapshot)})`);
for (const s of snapshot.status) {
  console.log(`- ${s.vendor}: ${s.ok ? `ok, ${s.matched} parts matched` : `unavailable (${s.error})`}`);
}
const total = Object.keys(snapshot.offers).length;
console.log(`Total parts with live offers: ${total}`);
if (total === 0) {
  console.log('No live offers were fetched (vendor endpoints may be rate-limited/blocked from this network); curated catalog prices remain in use.');
}
