// SPDX-License-Identifier: AGPL-3.0-only
import {
  MESSAGES,
  SUPPORTED_LOCALES,
  type Locale,
  type MessageKey,
  type MessageValue,
  type PluralMessage,
} from './messages';

export { MESSAGES, SUPPORTED_LOCALES, type Locale, type MessageKey, type MessageValue, type PluralMessage };

export type TranslationVarValue = string | number | boolean;
export type TranslationVars = Record<string, TranslationVarValue>;

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape HTML special characters so interpolated user input cannot break out
 * into HTML/script contexts.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function isSupportedLocale(tag: string): tag is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(tag);
}

function matchLocaleTag(raw: string): Locale | null {
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized || normalized === '*') return null;
  if (isSupportedLocale(normalized)) return normalized;
  const base = normalized.split('-')[0];
  if (base && isSupportedLocale(base)) return base;
  return null;
}

/**
 * Negotiate the best supported locale from a BCP-47 tag, an HTTP Accept-Language
 * header string (with optional q-weights), or an ordered list of preferred tags.
 * Falls back to `'en'`.
 */
export function negotiateLocale(input?: string | readonly string[] | null): Locale {
  if (!input) return 'en';

  if (typeof input === 'string') {
    const weighted = input
      .split(',')
      .map((part, idx) => {
        const [rawTag, ...params] = part.trim().split(';');
        let q = 1;
        for (const p of params) {
          const match = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
          if (match) {
            const parsed = Number.parseFloat(match[1]);
            q = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
          }
        }
        return { tag: rawTag ?? '', q, idx };
      })
      .filter((entry) => entry.q > 0 && entry.tag.length > 0)
      .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.idx - b.idx));

    for (const candidate of weighted) {
      const matched = matchLocaleTag(candidate.tag);
      if (matched) return matched;
    }
    return 'en';
  }

  for (const tag of input) {
    if (typeof tag !== 'string') continue;
    const matched = matchLocaleTag(tag);
    if (matched) return matched;
  }
  return 'en';
}

function isPluralMessage(value: MessageValue): value is PluralMessage {
  return typeof value === 'object' && value !== null && 'one' in value && 'other' in value;
}

const pluralRulesCache = new Map<Locale, Intl.PluralRules>();

function selectPluralForm(locale: Locale, entry: PluralMessage, count: number): string {
  if (count === 0 && entry.zero !== undefined) return entry.zero;
  try {
    let rules = pluralRulesCache.get(locale);
    if (!rules) {
      rules = new Intl.PluralRules(locale);
      pluralRulesCache.set(locale, rules);
    }
    const category = rules.select(count);
    if (category === 'one') return entry.one;
    return entry.other;
  } catch {
    return count === 1 ? entry.one : entry.other;
  }
}

export interface InterpolateOptions {
  /** Escape substituted values for HTML safety. Defaults to true. */
  escapeHtml?: boolean;
}

const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

/**
 * Safely substitute `{var}` placeholders into a template string.
 * Uses own-property checks to avoid prototype leakage and HTML-escapes values by default.
 */
export function interpolate(
  template: string,
  vars?: TranslationVars,
  options: InterpolateOptions = {},
): string {
  if (!vars) return template;
  const shouldEscape = options.escapeHtml ?? true;
  return template.replace(PLACEHOLDER_RE, (full, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return full;
    const raw = vars[name];
    if (raw === undefined || raw === null) return full;
    const str = String(raw);
    return shouldEscape ? escapeHtml(str) : str;
  });
}

export interface TranslatorOptions {
  locale?: Locale;
  dictionaries?: Partial<Record<Locale, Partial<Record<MessageKey, MessageValue>>>>;
  onMissingKey?: (key: string, locale: Locale) => void;
  /** Default HTML escaping behavior for interpolation. Defaults to true. */
  escapeHtmlByDefault?: boolean;
}

export interface Translator {
  readonly locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: MessageKey, vars?: TranslationVars, options?: InterpolateOptions) => string;
  has: (key: string) => key is MessageKey;
  getMissingKeys: () => string[];
}

export function createTranslator(options: TranslatorOptions = {}): Translator {
  let currentLocale: Locale = options.locale ?? 'en';
  const dictionaries = options.dictionaries ?? MESSAGES;
  const escapeDefault = options.escapeHtmlByDefault ?? true;
  const missingKeys = new Set<string>();
  const MAX_TRACKED_MISSING = 200;

  function recordMissing(key: string, loc: Locale): void {
    const id = `${loc}:${key}`;
    if (!missingKeys.has(id) && missingKeys.size < MAX_TRACKED_MISSING) {
      missingKeys.add(id);
    }
    options.onMissingKey?.(key, loc);
  }

  function lookup(key: string): { value: MessageValue; resolvedLocale: Locale } | null {
    const activeDict = dictionaries[currentLocale];
    if (activeDict && Object.prototype.hasOwnProperty.call(activeDict, key)) {
      const val = activeDict[key as MessageKey];
      if (val !== undefined) return { value: val, resolvedLocale: currentLocale };
    }
    if (currentLocale !== 'en') {
      recordMissing(key, currentLocale);
      const fallbackDict = dictionaries.en ?? MESSAGES.en;
      if (fallbackDict && Object.prototype.hasOwnProperty.call(fallbackDict, key)) {
        const val = fallbackDict[key as MessageKey];
        if (val !== undefined) return { value: val, resolvedLocale: 'en' };
      }
    } else {
      recordMissing(key, 'en');
    }
    return null;
  }

  function t(key: MessageKey, vars?: TranslationVars, callOptions?: InterpolateOptions): string {
    const found = lookup(key);
    if (!found) return String(key);

    const template = isPluralMessage(found.value)
      ? selectPluralForm(
          found.resolvedLocale,
          found.value,
          typeof vars?.count === 'number' && Number.isFinite(vars.count) ? vars.count : 0,
        )
      : found.value;

    return interpolate(template, vars, {
      escapeHtml: callOptions?.escapeHtml ?? escapeDefault,
    });
  }

  function has(key: string): key is MessageKey {
    return Object.prototype.hasOwnProperty.call(MESSAGES.en, key);
  }

  return {
    get locale(): Locale {
      return currentLocale;
    },
    setLocale(next: Locale): void {
      currentLocale = isSupportedLocale(next) ? next : negotiateLocale(next);
    },
    t,
    has,
    getMissingKeys: () => [...missingKeys],
  };
}

const defaultTranslator = createTranslator({ locale: 'en' });

export function t(key: MessageKey, vars?: TranslationVars, options?: InterpolateOptions): string {
  return defaultTranslator.t(key, vars, options);
}

export function getLocale(): Locale {
  return defaultTranslator.locale;
}

export function setLocale(locale: Locale): void {
  defaultTranslator.setLocale(locale);
}
