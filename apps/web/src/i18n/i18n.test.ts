// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import {
  createTranslator,
  escapeHtml,
  interpolate,
  MESSAGES,
  negotiateLocale,
  SUPPORTED_LOCALES,
  t,
  type MessageKey,
  type MessageValue,
} from './index';

function extractPlaceholders(value: MessageValue): string[] {
  const strings = typeof value === 'string' ? [value] : [value.zero, value.one, value.other].filter((s): s is string => typeof s === 'string');
  const set = new Set<string>();
  for (const s of strings) {
    for (const match of s.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
      set.add(match[1]);
    }
  }
  return [...set].sort();
}

describe('i18n dictionary parity', () => {
  it('maintains exact key, shape, and placeholder parity between en and es', () => {
    const enKeys = Object.keys(MESSAGES.en).sort() as MessageKey[];
    const esKeys = Object.keys(MESSAGES.es).sort() as MessageKey[];
    expect(esKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(50);

    for (const key of enKeys) {
      const enVal = MESSAGES.en[key];
      const esVal = MESSAGES.es[key];
      expect(typeof esVal, `type mismatch for "${key}"`).toBe(typeof enVal);
      if (typeof enVal === 'object' && typeof esVal === 'object') {
        expect('zero' in esVal, `zero form parity for "${key}"`).toBe('zero' in enVal);
        expect(esVal.one.trim().length, `empty es.one for "${key}"`).toBeGreaterThan(0);
        expect(esVal.other.trim().length, `empty es.other for "${key}"`).toBeGreaterThan(0);
      } else if (typeof esVal === 'string') {
        expect(esVal.trim().length, `empty es value for "${key}"`).toBeGreaterThan(0);
      }
      expect(extractPlaceholders(esVal), `placeholder mismatch for "${key}"`).toEqual(extractPlaceholders(enVal));
    }

    expect(SUPPORTED_LOCALES).toContain('en');
    expect(SUPPORTED_LOCALES).toContain('es');
  });
});

describe('locale negotiation', () => {
  it('parses BCP-47 tags, Accept-Language q-weights, and falls back to en', () => {
    expect(negotiateLocale('es-MX')).toBe('es');
    expect(negotiateLocale('es_ES')).toBe('es');
    expect(negotiateLocale('fr-FR, es-419;q=0.8, en-US;q=0.5')).toBe('es');
    expect(negotiateLocale('en-GB;q=0.9, es;q=0.4')).toBe('en');
    expect(negotiateLocale(['de-DE', 'es-AR', 'en'])).toBe('es');
    expect(negotiateLocale('fr-FR;q=0.9, de;q=0.5')).toBe('en');
    expect(negotiateLocale('es;q=0, en;q=0.7')).toBe('en');
    expect(negotiateLocale(null)).toBe('en');
    expect(negotiateLocale('')).toBe('en');
  });
});

describe('safe interpolation', () => {
  it('HTML-escapes interpolated values by default and supports explicit raw mode', () => {
    expect(escapeHtml(`<img src=x onerror="alert('xss')"> &`)).toBe(
      '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt; &amp;',
    );
    expect(interpolate('Hello {name}', { name: '<script>alert(1)</script>' })).toBe(
      'Hello &lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(interpolate('Hello {name}', { name: '<b>Bob</b>' }, { escapeHtml: false })).toBe('Hello <b>Bob</b>');
    // Ignores inherited prototype keys and keeps unknown placeholders intact.
    expect(interpolate('Value {toString} {missing}', {})).toBe('Value {toString} {missing}');
  });

  it('escapes interpolated values through t() in both locales', () => {
    const tr = createTranslator({ locale: 'es' });
    expect(tr.t('empty.noResults', { query: '<script>x</script>' })).toBe(
      'No hay resultados para "&lt;script&gt;x&lt;/script&gt;".',
    );
    expect(t('mode.wire')).toBe('Wire');
  });
});

describe('pluralization & fallback', () => {
  it('selects zero, one, and other forms per locale', () => {
    const tr = createTranslator({ locale: 'en' });
    expect(tr.t('verify.errors', { count: 0 })).toBe('No errors');
    expect(tr.t('verify.errors', { count: 1 })).toBe('1 error');
    expect(tr.t('verify.errors', { count: 4 })).toBe('4 errors');
    expect(tr.t('error.rateLimited', { count: 1 })).toBe('Too many requests. Try again in 1 second.');
    expect(tr.t('error.rateLimited', { count: 10 })).toBe('Too many requests. Try again in 10 seconds.');

    tr.setLocale('es');
    expect(tr.t('verify.errors', { count: 0 })).toBe('Sin errores');
    expect(tr.t('verify.errors', { count: 1 })).toBe('1 error');
    expect(tr.t('verify.errors', { count: 4 })).toBe('4 errores');
  });

  it('falls back to English and reports missing keys when a locale dictionary is incomplete', () => {
    const onMissingKey = vi.fn();
    const tr = createTranslator({
      locale: 'es',
      dictionaries: {
        en: MESSAGES.en,
        es: { 'mode.design': 'Diseño' },
      },
      onMissingKey,
    });

    expect(tr.t('mode.design')).toBe('Diseño');
    expect(tr.t('mode.wire')).toBe('Wire');
    expect(onMissingKey).toHaveBeenCalledWith('mode.wire', 'es');
    expect(tr.getMissingKeys()).toEqual(['es:mode.wire']);

    // Unknown runtime key returns the key itself rather than throwing.
    expect(tr.t('nonexistent.key' as MessageKey)).toBe('nonexistent.key');
    expect(tr.has('mode.design')).toBe(true);
    expect(tr.has('nonexistent.key')).toBe(false);
  });
});
