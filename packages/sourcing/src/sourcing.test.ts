import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import {
  applyOffersSnapshot,
  findBestOffer,
  robocrazeAdapter,
  searchQueryForPart,
  syncOffers,
  zboticAdapter,
} from './index.js';

const fixtures = resolve(import.meta.dirname, '../fixtures');
const roboJson = JSON.parse(readFileSync(resolve(fixtures, 'robo-suggest.json'), 'utf8'));
const zbotJson = JSON.parse(readFileSync(resolve(fixtures, 'zbot-products.json'), 'utf8'));

describe('vendor adapters and matching', () => {
  it('parses Robocraze Shopify suggest JSON and Zbotic WooCommerce Store API JSON', () => {
    const robo = robocrazeAdapter.parseProducts(roboJson);
    expect(robo.length).toBe(6);
    expect(robo[0]).toMatchObject({ vendor: 'robocraze', priceMinor: 54900, currency: 'INR', inStock: true });
    expect(robo[0].url).toBe('https://robocraze.com/products/arduino-uno-r3-compatible-board');
    const zbot = zboticAdapter.parseProducts(zbotJson);
    expect(zbot.length).toBe(5);
    expect(zbot[0]).toMatchObject({ vendor: 'zbotic', priceMinor: 49900, sku: 'ZB-UNO-R3' });
    expect(zbot.find((p) => p.title.includes('TT Gear'))!.inStock).toBe(false);
  });

  it('derives search queries from curated vendor URLs', () => {
    const uno = catalog.get('arduino-uno-r3')!;
    expect(searchQueryForPart(uno)).toBe('arduino uno r3');
    const relay = catalog.get('relay-module-5v')!;
    expect(searchQueryForPart(relay)).toBe('5v relay module');
  });

  it('matches fixture products to the right catalog parts', () => {
    const robo = robocrazeAdapter.parseProducts(roboJson);
    const zbot = zboticAdapter.parseProducts(zbotJson);
    const at = '2026-12-18T00:00:00.000Z';
    const unoRobo = findBestOffer(catalog.get('arduino-uno-r3')!, robo, at)!;
    expect(unoRobo.priceMinor).toBe(54900);
    expect(unoRobo.vendor).toBe('robocraze');
    expect(findBestOffer(catalog.get('sg90-servo')!, robo, at)!.priceMinor).toBe(14900);
    expect(findBestOffer(catalog.get('l298n-module')!, robo, at)!.priceMinor).toBe(14900);
    expect(findBestOffer(catalog.get('hc-sr04')!, robo, at)!.priceMinor).toBe(9900);
    expect(findBestOffer(catalog.get('ssd1306-oled-i2c')!, robo, at)!.priceMinor).toBe(19900);
    expect(findBestOffer(catalog.get('arduino-nano-v3')!, robo, at)!.priceMinor).toBe(29900);
    expect(findBestOffer(catalog.get('esp32-devkit-v1')!, zbot, at)!.priceMinor).toBe(32900);
    expect(findBestOffer(catalog.get('dht22')!, zbot, at)!.priceMinor).toBe(22900);
    const tt = findBestOffer(catalog.get('tt-gear-motor')!, zbot, at)!;
    expect(tt.priceMinor).toBe(6900);
    expect(tt.inStock).toBe(false);
    expect(findBestOffer(catalog.get('relay-module-5v')!, zbot, at)!.priceMinor).toBe(6900);
    // A part absent from the fixture must not get a bogus match
    expect(findBestOffer(catalog.get('pump-5v-mini')!, robo, at)).toBeUndefined();
  });
});

describe('syncOffers + snapshot overlay', () => {
  const mockFetch: typeof fetch = (async (input: any) => {
    const url = String(input);
    const json = url.includes('robocraze.com') ? roboJson : url.includes('zbotic.in') ? zbotJson : null;
    if (!json) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;

  it('builds an offers snapshot from both vendors', async () => {
    const snap = await syncOffers({ fetchImpl: mockFetch, delayMs: 0, now: () => new Date('2026-12-18T10:00:00Z') });
    expect(snap.fetchedAt).toBe('2026-12-18T10:00:00.000Z');
    const status = Object.fromEntries(snap.status.map((s) => [s.vendor, s]));
    expect(status.robocraze.ok).toBe(true);
    expect(status.robocraze.matched).toBe(8);
    expect(status.zbotic.ok).toBe(true);
    expect(status.zbotic.matched).toBe(5);
    const unoOffers = snap.offers['arduino-uno-r3'];
    expect(unoOffers.length).toBe(2);
    expect(unoOffers.find((o) => o.vendor === 'zbotic')!.priceMinor).toBe(49900);
  });

  it('records vendor failures (429/403) without throwing and keeps curated offers', async () => {
    const limited = (async () => new Response('rate limited', { status: 429 })) as unknown as typeof fetch;
    const snap = await syncOffers({ fetchImpl: limited, delayMs: 0 });
    expect(snap.status.every((s) => !s.ok && /HTTP 429/.test(s.error ?? ''))).toBe(true);
    expect(Object.keys(snap.offers).length).toBe(0);
    const merged = applyOffersSnapshot(catalog, snap);
    // curated catalog untouched
    expect(merged.get('arduino-uno-r3')!.sourcing.offers.length).toBe(2);
  });

  it('applies the snapshot to the catalog with live product URLs and prices', async () => {
    const snap = await syncOffers({ fetchImpl: mockFetch, delayMs: 0 });
    const live = applyOffersSnapshot(catalog, snap);
    const uno = live.get('arduino-uno-r3')!;
    const roboOffer = uno.sourcing.offers.find((o) => o.vendor === 'robocraze')!;
    expect(roboOffer.priceMinor).toBe(54900);
    expect(roboOffer.url).toBe('https://robocraze.com/products/arduino-uno-r3-compatible-board');
    expect(roboOffer.checkedAt).toBe(snap.fetchedAt);
    // Vendors not in the snapshot (e.g., digikey/other) would be kept; curated vendors are replaced
    expect(uno.sourcing.offers.length).toBe(2);
    // Validation still passes after overlay
    expect(live.validate().ok).toBe(true);
  });
});
