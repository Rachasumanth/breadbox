// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Google sign-in through Firebase Authentication.
 *
 * Firebase hosts the Google OAuth handler, so Breadbox does not need to manage
 * an OAuth client secret. The returned Firebase ID token is verified by the
 * Breadbox API, which then issues the normal HttpOnly Breadbox session cookie.
 *
 * The Firebase SDK is loaded lazily on first sign-in so the initial bundle is
 * unaffected for guests and returning sessions.
 */
import type { Auth } from 'firebase/auth';
import { authApi, type AuthUser } from './auth';
import type { ProjectDoc } from './types';

const PENDING_MIGRATION_KEY = 'breadbox-google-migration-v1';
const PENDING_CLAIM_KEY = 'breadbox-google-claim-project-v1';
const REDIRECT_PENDING_KEY = 'breadbox-google-redirect-pending';

type AuthModule = typeof import('firebase/auth');
type ResolvedAuth = { auth: Auth; mod: AuthModule };

let firebasePromise: Promise<ResolvedAuth | null> | null = null;

async function resolveAuth(): Promise<ResolvedAuth | null> {
  if (!firebasePromise) {
    firebasePromise = (async () => {
      try {
        const cfg = await authApi.config();
        if (!cfg.firebase) return null;
        const [appMod, mod] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
        const app = appMod.getApps()[0] ?? appMod.initializeApp(cfg.firebase);
        const auth = mod.getAuth(app);
        await mod.setPersistence(auth, mod.browserLocalPersistence);
        return { auth, mod };
      } catch {
        return null;
      }
    })();
  }
  return firebasePromise;
}

function googleProvider(mod: AuthModule) {
  const provider = new mod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

function storeRedirectState(project: ProjectDoc | undefined, claimProjectId: string | undefined): void {
  try {
    sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    if (project) sessionStorage.setItem(PENDING_MIGRATION_KEY, JSON.stringify(project));
    else sessionStorage.removeItem(PENDING_MIGRATION_KEY);
    if (claimProjectId) sessionStorage.setItem(PENDING_CLAIM_KEY, claimProjectId);
    else sessionStorage.removeItem(PENDING_CLAIM_KEY);
  } catch {
    /* ignore storage failures */
  }
}

function clearRedirectState(): void {
  try {
    sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    sessionStorage.removeItem(PENDING_MIGRATION_KEY);
    sessionStorage.removeItem(PENDING_CLAIM_KEY);
  } catch {
    /* ignore storage failures */
  }
}

function takePendingMigration(): ProjectDoc | undefined {
  try {
    const raw = sessionStorage.getItem(PENDING_MIGRATION_KEY);
    sessionStorage.removeItem(PENDING_MIGRATION_KEY);
    if (!raw) return undefined;
    return JSON.parse(raw) as ProjectDoc;
  } catch {
    return undefined;
  }
}

function takePendingClaim(): string | undefined {
  try {
    const raw = sessionStorage.getItem(PENDING_CLAIM_KEY);
    sessionStorage.removeItem(PENDING_CLAIM_KEY);
    return raw || undefined;
  } catch {
    return undefined;
  }
}

function friendlyGoogleError(e: unknown): Error {
  const code = (e as { code?: string } | null)?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error('Google sign-in was cancelled.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network error during Google sign-in. Check your connection and try again.');
  }
  if (code === 'auth/operation-not-allowed') {
    return new Error('Google sign-in is not enabled for this app yet.');
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error('This domain is not authorized for Google sign-in yet.');
  }
  return e instanceof Error ? e : new Error('Google sign-in failed.');
}

export interface GoogleSignInResult {
  user: AuthUser;
  migratedProjectId?: string;
  claimedProjectId?: string;
  claimedRole?: string;
}

/**
 * Start Google sign-in. Uses a popup on desktop and automatically falls back
 * to a full-page redirect when the browser blocks popups.
 */
export async function signInWithGoogle(migrateProject?: ProjectDoc, claimProjectId?: string): Promise<GoogleSignInResult> {
  const resolved = await resolveAuth();
  if (!resolved) throw new Error('Google sign-in is not configured yet.');
  const { auth, mod } = resolved;
  try {
    const cred = await mod.signInWithPopup(auth, googleProvider(mod));
    const idToken = await cred.user.getIdToken();
    return await authApi.google(idToken, migrateProject, claimProjectId);
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      storeRedirectState(migrateProject, claimProjectId);
      await mod.signInWithRedirect(auth, googleProvider(mod));
      // The page navigates away; keep this promise pending until unload.
      return new Promise<GoogleSignInResult>(() => {});
    }
    throw friendlyGoogleError(e);
  }
}

/** Finish a redirect-based Google sign-in when the page loads. */
export async function completeGoogleRedirect(): Promise<GoogleSignInResult | null> {
  let pending = false;
  try {
    pending = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    pending = false;
  }
  if (!pending) return null;

  const resolved = await resolveAuth();
  if (!resolved) {
    clearRedirectState();
    return null;
  }
  const { auth, mod } = resolved;
  try {
    const cred = await mod.getRedirectResult(auth);
    const migration = takePendingMigration();
    const claimProjectId = takePendingClaim();
    clearRedirectState();
    if (!cred) return null;
    const idToken = await cred.user.getIdToken();
    return await authApi.google(idToken, migration, claimProjectId);
  } catch (e) {
    clearRedirectState();
    throw friendlyGoogleError(e);
  }
}
