import { describe, expect, it } from 'vitest';
import { createCatalog, PARTS } from './index.js';
import type { ComponentPackage } from '@breadbox/schema';

describe('catalog validation invariants', () => {
  it('accepts the curated catalog (100 parts, 11 boards)', () => {
    const cat = createCatalog(PARTS);
    expect(cat.validate().ok).toBe(true);
    expect(cat.all().length).toBe(100);
    expect(cat.boards().map((b) => b.id).sort()).toEqual([
      'arduino-mega-2560', 'arduino-nano-v3', 'arduino-uno-r3', 'arduino-uno-r4-wifi',
      'esp32-cam', 'esp32-devkit-v1', 'esp32-s3-devkitc-1', 'esp8266-nodemcu-v3',
      'raspberry-pi-4-model-b', 'raspberry-pi-5', 'raspberry-pi-pico',
    ].sort());
    expect(new Set(cat.all().map((p) => p.id)).size).toBe(100);
    expect(cat.all().every((p) => !!p.mechanical.model)).toBe(true);
  });

  it('rejects duplicate pin ids, missing board rules, duplicate part ids and negative prices', () => {
    const base = PARTS.find((p) => p.id === 'led-5mm')!;
    const dupPin: ComponentPackage = structuredClone(base);
    dupPin.electrical.pins.push({ ...dupPin.electrical.pins[0] });
    expect(createCatalog([dupPin]).validate().ok).toBe(false);

    const boardWithoutRules: ComponentPackage = structuredClone(PARTS.find((p) => p.id === 'arduino-uno-r3')!);
    delete boardWithoutRules.electrical.boardRules;
    const r = createCatalog([boardWithoutRules]).validate();
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => /boardRules/.test(i.message))).toBe(true);

    expect(createCatalog([base, structuredClone(base)]).validate().issues.some((i) => /Duplicate part id/.test(i.message))).toBe(true);

    const badPrice: ComponentPackage = structuredClone(base);
    badPrice.sourcing.offers = [{ vendor: 'robocraze', sku: 'x', url: 'https://robocraze.com/x', priceMinor: -5, currency: 'INR', checkedAt: '2026-12-18T00:00:00.000Z' }];
    expect(createCatalog([badPrice]).validate().ok).toBe(false);
  });
});
