import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import type { TokenPair } from './types';

/**
 * API base URL. In development the backend runs on the same computer as the Expo dev server,
 * so we reuse the dev server's LAN address with port 4000. That works on a real phone too.
 */
function resolveBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:4000`;
}

export const API_URL = resolveBaseUrl();
const REFRESH_KEY = 'garuka.refreshToken';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public details?: any) {
    super(code);
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let onSessionLost: () => void = () => {};

export const tokenStore = {
  async save(t: TokenPair) {
    accessToken = t.accessToken;
    await SecureStore.setItemAsync(REFRESH_KEY, t.refreshToken);
  },
  async clear() {
    accessToken = null;
    await SecureStore.deleteItemAsync(REFRESH_KEY);
  },
  getRefresh: () => SecureStore.getItemAsync(REFRESH_KEY),
  hasAccess: () => accessToken !== null,
  getAccess: () => accessToken,
  onSessionLost(fn: () => void) {
    onSessionLost = fn;
  },
};

const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 90_000;

/** fetch that gives up after a while, so a dead connection never leaves a request (or the outbox) hanging. */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (__DEV__) console.warn(`[api] ${init.method ?? 'GET'} ${url} failed:`, (e as Error)?.message ?? e);
    throw new ApiError(0, ctrl.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}

async function raw(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (init.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return fetchWithTimeout(API_URL + path, { ...init, headers: { ...headers, ...(init.headers as any) } }, REQUEST_TIMEOUT_MS);
}

/** Exchange the stored refresh token for new tokens. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const refreshToken = await tokenStore.getRefresh();
      if (!refreshToken) return false;
      const res = await raw('/auth/refresh', { method: 'POST', auth: false, body: JSON.stringify({ refreshToken }) });
      if (!res.ok) {
        // Network errors throw above; a 401/403 here means the session is really over.
        await tokenStore.clear();
        return false;
      }
      await tokenStore.save(await res.json());
      return true;
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const req = () => raw(path, { method: init.method ?? 'GET', auth: init.auth, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  let res = await req();
  if (res.status === 401 && init.auth !== false) {
    if (await refreshSession()) res = await req();
    else onSessionLost();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'generic', data.details);
  return data as T;
}

/** Translation key for an error, for showing to the user. */
export function errorKey(e: unknown): string {
  return e instanceof ApiError ? `errors.${e.code}` : 'errors.generic';
}

/** Upload one photo (full + thumbnail) as multipart form data. */
export async function uploadPhoto(uri: string, thumbUri: string): Promise<{ id: string }> {
  const send = async () => {
    const form = new FormData();
    // React Native's FormData accepts { uri, name, type } file parts.
    form.append('photo', { uri, name: 'photo.jpg', type: 'image/jpeg' } as any);
    form.append('thumb', { uri: thumbUri, name: 'thumb.jpg', type: 'image/jpeg' } as any);
    return fetchWithTimeout(
      API_URL + '/photos',
      { method: 'POST', headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, body: form },
      UPLOAD_TIMEOUT_MS,
    );
  };
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'generic', data.details);
  return data;
}

/** Image source for a protected photo path such as /photos/abc.jpg. */
export function photoSource(path: string) {
  return { uri: API_URL + path, headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined };
}
