import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { useAuth } from './auth';
import { registerForPush, type PushStatus } from './push';

export interface AppNotification {
  id: string;
  type: string;
  data: { lostId?: string; claimId?: string; category?: string; count?: number; attemptsLeft?: number; days?: number; kind?: string };
  read: boolean;
  createdAt: string;
}

interface NotificationsState {
  unread: number;
  pushStatus: PushStatus | null;
  refreshUnread(): Promise<void>;
  setUnread(n: number): void;
  /** Go to the screen a notification is about, and mark it read. */
  open(n: Pick<AppNotification, 'id' | 'type' | 'data'>): void;
}

const Ctx = createContext<NotificationsState | null>(null);

/** The screen a notification leads to. */
export function hrefFor(type: string, data: AppNotification['data']): Href | null {
  if (type === 'items_unclaimed') return '/station';
  if (type === 'match_new' && data.lostId) return { pathname: '/matches/[lostId]', params: { lostId: data.lostId } };
  if (type === 'message' && data.claimId) return { pathname: '/claims/[id]/chat', params: { id: data.claimId } };
  if (data.claimId) return { pathname: '/claims/[id]', params: { id: data.claimId } };
  return null;
}

const POLL_MS = 2 * 60_000;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const signedIn = !!user?.role;
  const [unread, setUnread] = useState(0);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);

  const refreshUnread = useCallback(async () => {
    try {
      setUnread((await api<{ unread: number }>('/notifications?limit=1')).unread);
    } catch {
      // Offline: keep the last count.
    }
  }, []);

  const open = useCallback<NotificationsState['open']>((n) => {
    const href = hrefFor(n.type, n.data);
    if (href) router.push(href);
    api<{ unread: number }>('/notifications/read', { method: 'POST', body: { ids: [n.id] } })
      .then((r) => setUnread(r.unread))
      .catch(() => {});
  }, []);

  // After sign-in: register this phone for push, and keep the unread count fresh.
  useEffect(() => {
    if (!signedIn) return;
    void registerForPush().then(setPushStatus);
    // State is set only after the request returns, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshUnread();
    const received = Notifications.addNotificationReceivedListener(() => void refreshUnread());
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshUnread();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshUnread();
    }, POLL_MS);
    return () => {
      received.remove();
      app.remove();
      clearInterval(timer);
    };
  }, [signedIn, refreshUnread]);

  // A tapped notification, whether the app was running or started by the tap.
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!signedIn || !response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = response.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const data = response.notification.request.content.data as AppNotification['data'] & { notificationId?: string; type?: string };
    if (data?.notificationId && data.type) open({ id: data.notificationId, type: data.type, data });
    void Notifications.clearLastNotificationResponseAsync();
  }, [signedIn, response, open]);

  // Signed out: nothing to show. The next sign-in fetches fresh values.
  const value = useMemo(
    () => ({ unread: signedIn ? unread : 0, pushStatus: signedIn ? pushStatus : null, refreshUnread, setUnread, open }),
    [signedIn, unread, pushStatus, refreshUnread, open],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNotifications(): NotificationsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useNotifications must be used inside NotificationsProvider');
  return ctx;
}
