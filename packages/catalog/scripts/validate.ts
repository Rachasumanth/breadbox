import { catalog } from '../src/index.js';

const result = catalog.validate();
if (result.ok) {
  console.log(`catalog ok: ${catalog.all().length} parts, version ${catalog.version}`);
  process.exit(0);
}
for (const issue of result.issues) console.error(`[${issue.partId}] ${issue.message}`);
process.exit(1);
