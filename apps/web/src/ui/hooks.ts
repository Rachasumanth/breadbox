import { useCallback, useEffect, useState } from 'react';

export type StorageKind = 'local' | 'session';

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function getStorage(kind: StorageKind): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function safeStorageGet(kind: StorageKind, key: string): string | null {
  const storage = getStorage(kind);
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSet(kind: StorageKind, key: string, value: string): boolean {
  const storage = getStorage(kind);
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(kind: StorageKind, key: string): boolean {
  const storage = getStorage(kind);
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageGetJson<T>(kind: StorageKind, key: string, fallback: T, validate?: (value: unknown) => value is T): T {
  const raw = safeStorageGet(kind, key);
  if (raw === null || raw === '') return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function safeStorageSetJson(kind: StorageKind, key: string, value: unknown): boolean {
  try {
    return safeStorageSet(kind, key, JSON.stringify(value));
  } catch {
    return false;
  }
}

export const safeLocalStorageGet = (key: string): string | null => safeStorageGet('local', key);
export const safeLocalStorageSet = (key: string, value: string): boolean => safeStorageSet('local', key, value);
export const safeLocalStorageRemove = (key: string): boolean => safeStorageRemove('local', key);
export const safeLocalStorageGetJson = <T,>(key: string, fallback: T, validate?: (value: unknown) => value is T): T =>
  safeStorageGetJson('local', key, fallback, validate);
export const safeLocalStorageSetJson = (key: string, value: unknown): boolean => safeStorageSetJson('local', key, value);

export const safeSessionStorageGet = (key: string): string | null => safeStorageGet('session', key);
export const safeSessionStorageSet = (key: string, value: string): boolean => safeStorageSet('session', key, value);
export const safeSessionStorageRemove = (key: string): boolean => safeStorageRemove('session', key);
export const safeSessionStorageGetJson = <T,>(key: string, fallback: T, validate?: (value: unknown) => value is T): T =>
  safeStorageGetJson('session', key, fallback, validate);
export const safeSessionStorageSetJson = (key: string, value: unknown): boolean => safeStorageSetJson('session', key, value);

// Viewports below this width use the mobile/tablet shell. The tablet shell is the
// stable single-column layout; the desktop floating-panel workspace needs >=1100px.
export const MOBILE_SHELL_BREAKPOINT = 1100;

export function useIsMobile(breakpoint = MOBILE_SHELL_BREAKPOINT): boolean {
  const includeLandscapePhoneQuery = breakpoint <= MOBILE_SHELL_BREAKPOINT;
  const query = includeLandscapePhoneQuery
    ? `(max-width: ${breakpoint - 1}px), (max-height: 500px)`
    : `(max-width: ${breakpoint - 1}px)`;
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [query]);
  return isMobile;
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [val, setVal] = useState<T>(() => safeLocalStorageGetJson<T>(key, initial));
  const set = useCallback(
    (v: T) => {
      setVal(v);
      safeLocalStorageSetJson(key, v);
    },
    [key],
  );
  return [val, set];
}
