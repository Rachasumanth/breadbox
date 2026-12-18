import type { Offer, ComponentPackage } from '@breadbox/schema';
import { catalog as baseCatalog, createCatalog, type Catalog } from '@breadbox/catalog';

export type VendorName = 'robocraze' | 'zbotic';

export interface VendorProduct {
  vendor: VendorName;
  title: string;
  url: string;
  priceMinor: number;
  currency: 'INR';
  inStock: boolean;
  sku?: string;
}

export interface VendorAdapter {
  vendor: VendorName;
  buildSearchUrl(query: string): string;
  parseProducts(json: unknown): VendorProduct[];
}

function parseShopifyPrice(price: unknown): number {
  if (typeof price === 'number') return Math.round(price * 100);
  const s = String(price ?? '').replace(/,/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Math.round(Number(m[1]) * 100);
}

export const robocrazeAdapter: VendorAdapter = {
  vendor: 'robocraze',
  buildSearchUrl: (q) => `https://robocraze.com/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product`,
  parseProducts: (json: any): VendorProduct[] => {
    const products: any[] = json?.resources?.results?.products ?? [];
    return products.map((p) => ({
      vendor: 'robocraze',
      title: String(p.title ?? ''),
      url: String(p.url ?? '').startsWith('http') ? String(p.url) : `https://robocraze.com${p.url ?? ''}`,
      priceMinor: parseShopifyPrice(p.price),
      currency: 'INR' as const,
      inStock: p.available !== false,
    }));
  },
};

export const zboticAdapter: VendorAdapter = {
  vendor: 'zbotic',
  buildSearchUrl: (q) => `https://zbotic.in/wp-json/wc/store/v1/products?search=${encodeURIComponent(q)}&per_page=10`,
  parseProducts: (json: any): VendorProduct[] => {
    const arr: any[] = Array.isArray(json) ? json : [];
    return arr.map((p) => {
      const minorUnit = Number(p?.prices?.currency_minor_unit ?? 2);
      const raw = Number(p?.prices?.price ?? 0);
      const priceMinor = minorUnit === 2 ? Math.round(raw) : Math.round(raw * Math.pow(10, 2 - minorUnit));
      return {
        vendor: 'zbotic' as const,
        title: String(p.name ?? ''),
        url: String(p.permalink ?? ''),
        priceMinor,
        currency: 'INR' as const,
        inStock: p.is_in_stock !== false,
        sku: typeof p.sku === 'string' && p.sku ? p.sku : undefined,
      };
    });
  },
};

export const VENDOR_ADAPTERS: VendorAdapter[] = [robocrazeAdapter, zboticAdapter];

const STOPWORDS = new Set([
  'with',
  'for',
  'and',
  'the',
  'compatible',
  'original',
  'buy',
  'online',
  'best',
  'india',
  'development',
  'new',
  'pcs',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

/** Derive the search query for a part from its curated vendor URL (?q= / ?s=), falling back to its name. */
export function searchQueryForPart(part: ComponentPackage): string {
  for (const o of part.sourcing.offers) {
    try {
      const u = new URL(o.url);
      const q = u.searchParams.get('q') ?? u.searchParams.get('s');
      if (q) return q;
    } catch {
      /* ignore malformed URL */
    }
  }
  return part.name;
}

export function matchScore(query: string, title: string): number {
  const q = tokenize(query);
  if (q.length === 0) return 0;
  const t = new Set(tokenize(title));
  const matched = q.filter((tok) => t.has(tok)).length;
  const minNeeded = Math.min(2, q.length);
  if (matched < minNeeded) return 0;
  return matched / q.length;
}

export function findBestOffer(part: ComponentPackage, products: VendorProduct[], checkedAt: string): Offer | undefined {
  const query = searchQueryForPart(part);
  let best: { product: VendorProduct; score: number } | undefined;
  for (const p of products) {
    const score = matchScore(query, p.title);
    if (score < 0.7 || p.priceMinor <= 0 || !p.url) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score && p.inStock && !best.product.inStock) ||
      (score === best.score && p.inStock === best.product.inStock && p.priceMinor < best.product.priceMinor)
    ) {
      best = { product: p, score };
    }
  }
  if (!best) return undefined;
  const p = best.product;
  return {
    vendor: p.vendor,
    sku: p.sku ?? `${p.vendor}-${part.id}`,
    url: p.url,
    priceMinor: p.priceMinor,
    currency: 'INR',
    inStock: p.inStock,
    checkedAt,
  };
}

export interface VendorSyncStatus {
  vendor: VendorName;
  ok: boolean;
  matched: number;
  error?: string;
}

export interface OffersSnapshot {
  version: 1;
  fetchedAt: string;
  status: VendorSyncStatus[];
  offers: Record<string, Offer[]>;
}

export interface SyncOptions {
  fetchImpl?: typeof fetch;
  adapters?: VendorAdapter[];
  parts?: ComponentPackage[];
  delayMs?: number;
  now?: () => Date;
  onProgress?: (msg: string) => void;
}

/**
 * Query each regional vendor storefront for every catalog part and produce an offers snapshot.
 * Individual vendor failures (429/403/network) are recorded in `status` and never throw.
 */
export async function syncOffers(opts: SyncOptions = {}): Promise<OffersSnapshot> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const adapters = opts.adapters ?? VENDOR_ADAPTERS;
  const parts = opts.parts ?? baseCatalog.all();
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const delayMs = opts.delayMs ?? 250;
  const offers: Record<string, Offer[]> = {};
  const status: VendorSyncStatus[] = [];

  for (const adapter of adapters) {
    let matched = 0;
    let failure: string | undefined;
    for (const part of parts) {
      if (failure) break;
      const query = searchQueryForPart(part);
      const url = adapter.buildSearchUrl(query);
      try {
        const res = await fetchImpl(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'Breadbox/0.1 (catalog-sync)' },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          failure = `HTTP ${res.status}`;
          break;
        }
        const json = await res.json();
        const products = adapter.parseProducts(json);
        const offer = findBestOffer(part, products, now);
        if (offer) {
          offers[part.id] = [...(offers[part.id] ?? []).filter((o) => o.vendor !== adapter.vendor), offer];
          matched++;
          opts.onProgress?.(`${adapter.vendor}: ${part.id} → ₹${offer.priceMinor / 100}${offer.inStock ? '' : ' (out of stock)'}`);
        }
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      } catch (e) {
        failure = (e as Error).message;
        break;
      }
    }
    status.push({ vendor: adapter.vendor, ok: !failure, matched, ...(failure ? { error: failure } : {}) });
  }

  return { version: 1, fetchedAt: now, status, offers };
}

/** Overlay a live offers snapshot onto the curated catalog, keeping curated offers for vendors not in the snapshot. */
export function applyOffersSnapshot(base: Catalog, snapshot: OffersSnapshot): Catalog {
  const parts = base.all().map((part) => {
    const fresh = snapshot.offers[part.id];
    if (!fresh || fresh.length === 0) return part;
    const freshVendors = new Set(fresh.map((o) => o.vendor));
    const kept = part.sourcing.offers.filter((o) => !freshVendors.has(o.vendor as VendorName));
    return { ...part, sourcing: { ...part.sourcing, offers: [...kept, ...fresh] } };
  });
  return createCatalog(parts);
}

export function snapshotAgeLabel(snapshot: OffersSnapshot): string {
  const d = new Date(snapshot.fetchedAt);
  return Number.isNaN(d.getTime()) ? snapshot.fetchedAt : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}
