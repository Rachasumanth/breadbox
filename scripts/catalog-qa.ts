#!/usr/bin/env -S npx tsx
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Automated catalog + 2D/3D asset QA CLI.
 *
 * Runs strict catalog validation (`validateCatalogStrict`), verifies every
 * part's GLB (existence, non-empty, glTF 2.0 header, budget) and WebP assets
 * (thumbnail + top/bottom footprints under `apps/web/public/parts/`), checks
 * `assets/models3d/<id>/stats.json` budgets when present, and detects orphaned
 * unreferenced asset files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTS } from '../packages/catalog/src/parts.js';
import {
  DEFAULT_ASSET_BUDGETS,
  expectedAssetPaths,
  validateCatalogStrict,
  validateGlbHeader,
  validateGlbStatsBudget,
  validateWebpHeader,
  type CatalogDiagnostic,
} from '../packages/catalog/src/strictValidator.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'apps', 'web', 'public');
const MODELS_DIR = path.join(PUBLIC_DIR, 'models');
const PARTS_DIR = path.join(PUBLIC_DIR, 'parts');
const PARTS_TOP_DIR = path.join(PARTS_DIR, 'top');
const PARTS_BOTTOM_DIR = path.join(PARTS_DIR, 'bottom');
const MODELS_SRC_DIR = path.join(ROOT, 'assets', 'models3d');

interface CliOptions {
  json: boolean;
  strict: boolean;
  help: boolean;
}

interface AssetQaSummary {
  modelsChecked: number;
  modelsTotalBytes: number;
  thumbnailsChecked: number;
  thumbnailsTotalBytes: number;
  topFootprintsChecked: number;
  bottomFootprintsChecked: number;
  statsChecked: number;
  orphanedFiles: string[];
}

interface CatalogQaReport {
  ok: boolean;
  strictMode: boolean;
  generatedAt: string;
  catalog: ReturnType<typeof validateCatalogStrict>;
  assets: AssetQaSummary;
  assetDiagnostics: CatalogDiagnostic[];
  totals: {
    errors: number;
    warnings: number;
  };
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { json: false, strict: false, help: false };
  for (const arg of argv) {
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else {
      console.error(`Unknown argument: ${arg}\nRun with --help for usage.`);
      process.exit(2);
    }
  }
  return opts;
}

function printHelp(): void {
  console.log(`Usage: npx tsx scripts/catalog-qa.ts [options]

Options:
  --json     Output machine-readable JSON report
  --strict   Exit with code 1 if any warnings are emitted
  -h, --help Show this help text

Checks performed:
  1. Strict catalog validation (IDs, bbox/mass, pin roles, polarity, motors, buses, boardRules, sourcing)
  2. GLB 3D model verification under apps/web/public/models/ (magic 0x46546c67, v2, chunk framing, size budget)
  3. 3D model stats.json budget check under assets/models3d/<id>/stats.json (triangles, bytes, bbox tolerance)
  4. WebP verification under apps/web/public/parts/, top/, and bottom/ (RIFF/WEBP header, dimensions, size)
  5. Orphaned unreferenced asset detection across public model and image directories`);
}

function listFilesOnly(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

function runQa(strictMode: boolean): CatalogQaReport {
  const catalogReport = validateCatalogStrict(PARTS, { requireIdMatchesModel: true });
  const assetDiagnostics: CatalogDiagnostic[] = [];

  const pushAsset = (
    severity: 'error' | 'warning',
    code: string,
    partId: string,
    message: string,
    assetPath?: string,
  ): void => {
    assetDiagnostics.push(
      assetPath
        ? { severity, code, category: 'asset', partId, path: assetPath, message }
        : { severity, code, category: 'asset', partId, message },
    );
  };

  const referencedModels = new Set<string>();
  const referencedThumbs = new Set<string>();
  const referencedTop = new Set<string>();
  const referencedBottom = new Set<string>();

  let modelsChecked = 0;
  let modelsTotalBytes = 0;
  let thumbnailsChecked = 0;
  let thumbnailsTotalBytes = 0;
  let topFootprintsChecked = 0;
  let bottomFootprintsChecked = 0;
  let statsChecked = 0;

  for (const part of PARTS) {
    const expected = expectedAssetPaths(part.id);
    const modelRel = part.mechanical.model ?? expected.model;
    const modelFile = path.basename(modelRel);
    referencedModels.add(modelFile);

    // 1. Check GLB under apps/web/public/models/
    const modelAbs = path.resolve(PUBLIC_DIR, modelRel);
    if (!modelAbs.startsWith(MODELS_DIR + path.sep)) {
      pushAsset('error', 'MODEL_PATH_TRAVERSAL', part.id, `Model path escapes models directory: ${modelRel}`, modelRel);
    } else if (!fs.existsSync(modelAbs)) {
      pushAsset('error', 'MODEL_FILE_MISSING', part.id, `Missing GLB file: apps/web/public/${modelRel}`, modelRel);
    } else {
      const buf = fs.readFileSync(modelAbs);
      modelsChecked++;
      modelsTotalBytes += buf.byteLength;
      const check = validateGlbHeader(buf, DEFAULT_ASSET_BUDGETS);
      for (const e of check.errors) pushAsset('error', 'GLB_INVALID', part.id, e, modelRel);
      for (const w of check.warnings) pushAsset('warning', 'GLB_BUDGET_WARN', part.id, w, modelRel);
    }

    // 2. Check stats.json under assets/models3d/<id>/ if present
    const statsAbs = path.join(MODELS_SRC_DIR, part.id, 'stats.json');
    if (fs.existsSync(statsAbs)) {
      statsChecked++;
      try {
        const stats = JSON.parse(fs.readFileSync(statsAbs, 'utf8')) as {
          triangles?: number;
          glbBytes?: number;
          bboxWithinTolerance?: boolean;
          sizeMm?: number[];
          expectedBboxMm?: number[];
        };
        const res = validateGlbStatsBudget(stats, DEFAULT_ASSET_BUDGETS);
        for (const e of res.errors) pushAsset('error', 'MODEL_STATS_FAIL', part.id, e, `assets/models3d/${part.id}/stats.json`);
        for (const w of res.warnings) pushAsset('warning', 'MODEL_STATS_WARN', part.id, w, `assets/models3d/${part.id}/stats.json`);
      } catch (err) {
        pushAsset(
          'error',
          'MODEL_STATS_PARSE_ERROR',
          part.id,
          `Failed to parse stats.json: ${(err as Error).message}`,
          `assets/models3d/${part.id}/stats.json`,
        );
      }
    }

    // 3. Check WebP thumbnail under apps/web/public/parts/<id>.webp
    const thumbFile = path.basename(expected.thumbnail);
    referencedThumbs.add(thumbFile);
    const thumbAbs = path.join(PUBLIC_DIR, expected.thumbnail);
    if (!fs.existsSync(thumbAbs)) {
      pushAsset('error', 'THUMBNAIL_MISSING', part.id, `Missing WebP thumbnail: apps/web/public/${expected.thumbnail}`, expected.thumbnail);
    } else {
      const buf = fs.readFileSync(thumbAbs);
      thumbnailsChecked++;
      thumbnailsTotalBytes += buf.byteLength;
      const check = validateWebpHeader(buf, DEFAULT_ASSET_BUDGETS);
      for (const e of check.errors) pushAsset('error', 'THUMBNAIL_INVALID', part.id, e, expected.thumbnail);
      for (const w of check.warnings) pushAsset('warning', 'THUMBNAIL_BUDGET_WARN', part.id, w, expected.thumbnail);
    }

    // 4. Check top & bottom 2D footprint WebPs under apps/web/public/parts/{top,bottom}/<id>.webp
    for (const [side, relPath, refSet] of [
      ['top', expected.footprintTop, referencedTop],
      ['bottom', expected.footprintBottom, referencedBottom],
    ] as const) {
      refSet.add(path.basename(relPath));
      const absPath = path.join(PUBLIC_DIR, relPath);
      if (!fs.existsSync(absPath)) {
        pushAsset('warning', 'FOOTPRINT_MISSING', part.id, `Missing ${side} footprint WebP: apps/web/public/${relPath}`, relPath);
      } else {
        const buf = fs.readFileSync(absPath);
        if (side === 'top') topFootprintsChecked++;
        else bottomFootprintsChecked++;
        const check = validateWebpHeader(buf, DEFAULT_ASSET_BUDGETS);
        for (const e of check.errors) pushAsset('error', 'FOOTPRINT_INVALID', part.id, `${side} footprint: ${e}`, relPath);
        for (const w of check.warnings) pushAsset('warning', 'FOOTPRINT_BUDGET_WARN', part.id, `${side} footprint: ${w}`, relPath);
      }
    }
  }

  // 5. Detect orphaned unreferenced assets
  const orphanedFiles: string[] = [];
  for (const [dir, refSet, prefix] of [
    [MODELS_DIR, referencedModels, 'apps/web/public/models'],
    [PARTS_DIR, referencedThumbs, 'apps/web/public/parts'],
    [PARTS_TOP_DIR, referencedTop, 'apps/web/public/parts/top'],
    [PARTS_BOTTOM_DIR, referencedBottom, 'apps/web/public/parts/bottom'],
  ] as const) {
    for (const file of listFilesOnly(dir)) {
      if (!refSet.has(file)) {
        const rel = `${prefix}/${file}`;
        orphanedFiles.push(rel);
        pushAsset('warning', 'ORPHANED_ASSET', '<catalog>', `Unreferenced asset file: ${rel}`, rel);
      }
    }
  }

  const assetErrors = assetDiagnostics.filter((d) => d.severity === 'error').length;
  const assetWarnings = assetDiagnostics.filter((d) => d.severity === 'warning').length;
  const totalErrors = catalogReport.summary.errorCount + assetErrors;
  const totalWarnings = catalogReport.summary.warningCount + assetWarnings;
  const ok = totalErrors === 0 && (!strictMode || totalWarnings === 0);

  return {
    ok,
    strictMode,
    generatedAt: new Date().toISOString(),
    catalog: catalogReport,
    assets: {
      modelsChecked,
      modelsTotalBytes,
      thumbnailsChecked,
      thumbnailsTotalBytes,
      topFootprintsChecked,
      bottomFootprintsChecked,
      statsChecked,
      orphanedFiles,
    },
    assetDiagnostics,
    totals: {
      errors: totalErrors,
      warnings: totalWarnings,
    },
  };
}

function formatHumanReport(report: CatalogQaReport): string {
  const lines: string[] = [];
  const { summary } = report.catalog;
  const { assets } = report;

  lines.push(`Catalog QA ${report.ok ? 'PASS' : 'FAIL'}${report.strictMode ? ' (--strict)' : ''}`);
  lines.push(
    `  Catalog : ${summary.validParts}/${summary.totalParts} valid parts, ${summary.boards} boards, ${summary.totalPins} pins`,
  );
  lines.push(
    `  GLBs    : ${assets.modelsChecked} verified (${(assets.modelsTotalBytes / (1024 * 1024)).toFixed(2)} MB total, ${assets.statsChecked} stats.json checked)`,
  );
  lines.push(
    `  WebPs   : ${assets.thumbnailsChecked} thumbnails (${(assets.thumbnailsTotalBytes / 1024).toFixed(1)} KB), ${assets.topFootprintsChecked} top, ${assets.bottomFootprintsChecked} bottom`,
  );
  lines.push(`  Orphans : ${assets.orphanedFiles.length}`);
  lines.push(`  Totals  : ${report.totals.errors} error(s), ${report.totals.warnings} warning(s)`);

  const allDiags = [...report.catalog.diagnostics, ...report.assetDiagnostics];
  if (allDiags.length > 0) {
    lines.push('');
    for (const d of allDiags) {
      const tag = d.severity === 'error' ? 'ERROR' : 'WARN ';
      lines.push(`  [${tag}] ${d.code} (${d.partId}): ${d.message}`);
    }
  }
  return lines.join('\n');
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  printHelp();
  process.exit(0);
}

const report = runQa(opts.strict);
if (opts.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatHumanReport(report));
}
process.exit(report.ok ? 0 : 1);
