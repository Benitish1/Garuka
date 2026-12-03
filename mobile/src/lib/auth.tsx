import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { currentLanguage, loadSavedLanguage, setLanguage, type LanguageCode } from '@/i18n';
import { api, ApiError, refreshSession, tokenStore } from './api';
import { clearLocalData } from './db';
import { clearOutbox } from './outbox';
import { forgetPushToken, unregisterPush } from './push';
import type { TokenPair, User } from './types';

interface AuthState {
  ready: boolean;
  user: User | null;
  /** True once the user has picked a language on the welcome screen (or earlier). */
  languageChosen: boolean;
  chooseLanguage(code: LanguageCode): Promise<void>;
  requestOtp(phone: string): Promise<{ resendIn: number; devCode?: string }>;
  /** mode "login" fails with no_account for an unknown number; "signup" creates the account (with the name). */
  verifyOtp(phone: string, code: string, opts?: { mode?: AuthMode; name?: string }): Promise<{ existed: boolean }>;
  updateUser(path: string, method: 'PATCH' | 'PUT', body: unknown): Promise<User>;
  logout(): Promise<void>;
  deleteAccount(): Promise<void>;
}

export type AuthMode = 'signup' | 'login';

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [languageChosen, setLanguageChosen] = useState(false);

  const signOutLocally = useCallback(async () => {
    await tokenStore.clear();
    setUser(null);
  }, []);

  useEffect(() => {
    tokenStore.onSessionLost(() => void signOutLocally());
    (async () => {
      setLanguageChosen(await loadSavedLanguage());
      try {
        if (await refreshSession()) {
          const { user } = await api<{ user: User }>('/me');
          setUser(user);
          await setLanguage(user.language as LanguageCode).catch(() => {});
        }
      } catch (e) {
        // Offline at start-up: keep the stored refresh token and show the login screens for now.
        if (!(e instanceof ApiError && e.code === 'network')) await signOutLocally();
      } finally {
        setReady(true);
      }
    })();
  }, [signOutLocally]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      user,
      languageChosen,
      async chooseLanguage(code) {
        await setLanguage(code);
        setLanguageChosen(true);
        if (user) setUser(await api<{ user: User }>('/me', { method: 'PATCH', body: { language: code } }).then((r) => r.user));
      },
      requestOtp: (phone) => api('/auth/otp/request', { method: 'POST', auth: false, body: { phone } }),
      async verifyOtp(phone, code, opts = {}) {
        const res = await api<TokenPair & { user: User; existed?: boolean }>('/auth/otp/verify', {
          method: 'POST',
          auth: false,
          body: { phone, code, language: currentLanguage(), mode: opts.mode, name: opts.name?.trim() || undefined },
        });
        await tokenStore.save(res);
        setUser(res.user);
        return { existed: !!res.existed };
      },
      async updateUser(path, method, body) {
        const { user } = await api<{ user: User }>(path, { method, body });
        setUser(user);
        return user;
      },
      async logout() {
        await unregisterPush();
        const refreshToken = await tokenStore.getRefresh();
        if (refreshToken) await api('/auth/logout', { method: 'POST', auth: false, body: { refreshToken } }).catch(() => {});
        await signOutLocally();
      },
      async deleteAccount() {
        await api('/me', { method: 'DELETE' });
        // Nothing of a deleted account stays on the phone either.
        if (user) await clearOutbox(user.id);
        await clearLocalData();
        await forgetPushToken();
        await signOutLocally();
      },
    }),
    [ready, user, languageChosen, signOutLocally],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
