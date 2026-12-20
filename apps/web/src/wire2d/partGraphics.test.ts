import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import { footprintSize, partGraphicUrl, partPortLayout } from './footprints';

const ROOT = resolve(process.cwd());
const manifestPath = resolve(ROOT, 'assets/part-graphics/manifest.json');

describe('wiring graphics asset pack', () => {
  it('ships display thumbnails and top/bottom transparent WebP graphics for every catalog part', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      parts: Record<string, { footprint: { w: number; h: number }; views: Record<string, { width: number; height: number; bytes: number; source: string }> }>;
    };
    const parts = catalog.all();
    expect(Object.keys(manifest.parts).length).toBe(parts.length);
    for (const part of parts) {
      const entry = manifest.parts[part.id];
      expect(entry, `${part.id} missing from graphics manifest`).toBeTruthy();
      const size = footprintSize(part as any);
      expect(entry.footprint).toEqual(size);
      for (const side of ['top', 'bottom'] as const) {
        const view = entry.views[side];
        expect(view, `${part.id} missing ${side} graphic`).toBeTruthy();
        expect(view.width).toBeGreaterThanOrEqual(64);
        expect(view.height).toBeGreaterThanOrEqual(64);
        expect(view.bytes).toBeGreaterThan(300);
        // Canvas aspect ratio must match the footprint so pin anchors line up on both faces.
        expect(Math.abs(view.width / view.height - size.w / size.h)).toBeLessThan(0.03);
        const file = resolve(ROOT, 'apps/web/public', partGraphicUrl(part.id, side).replace(/^\//, ''));
        expect(existsSync(file), `${file} missing`).toBe(true);
        expect(statSync(file).size).toBe(view.bytes);
      }
      // Every part has a canonical port layout used by both the prompt generator and pin anchors.
      expect(partPortLayout(part.id), `${part.id} missing port layout`).toBeTruthy();
      // Parts-library display thumbnail (white-background WebP).
      const thumb = resolve(ROOT, 'apps/web/public/parts', `${part.id}.webp`);
      expect(existsSync(thumb), `${thumb} missing`).toBe(true);
      expect(statSync(thumb).size).toBeGreaterThan(300);
    }
  });
});
