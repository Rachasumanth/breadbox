import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { componentPackageSchema } from '@breadbox/schema';
import { catalog, createCatalog } from '../src/index.js';

let failed = false;

// 1. Runtime catalog (packages/catalog/src/parts.ts)
const result = catalog.validate();
if (result.ok) {
  console.log(`catalog ok: ${catalog.all().length} parts, version ${catalog.version}`);
} else {
  failed = true;
  for (const issue of result.issues) console.error(`[${issue.partId}] ${issue.message}`);
}

// 2. Draft part JSON files (packages/catalog/parts/*.json) authored with `npm run catalog:new`
const draftsDir = resolve(import.meta.dirname, '../parts');
if (existsSync(draftsDir)) {
  const files = readdirSync(draftsDir).filter((f) => f.endsWith('.json'));
  const drafts = [];
  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(resolve(draftsDir, file), 'utf8'));
      const parsed = componentPackageSchema.safeParse(raw);
      if (!parsed.success) {
        failed = true;
        console.error(`[draft ${file}] schema errors: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
        continue;
      }
      drafts.push(parsed.data);
    } catch (e) {
      failed = true;
      console.error(`[draft ${file}] invalid JSON: ${(e as Error).message}`);
    }
  }
  if (drafts.length > 0) {
    const draftCatalog = createCatalog(drafts);
    const check = draftCatalog.validate();
    if (!check.ok) {
      failed = true;
      for (const issue of check.issues) console.error(`[draft ${issue.partId}] ${issue.message}`);
    } else {
      console.log(`draft parts ok: ${drafts.length} JSON file(s) in packages/catalog/parts/`);
    }
  }
}

process.exit(failed ? 1 : 0);
