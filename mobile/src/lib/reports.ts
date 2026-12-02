import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import { cacheGet, cacheSet } from './db';
import { listOutbox, onOutboxChange, type OutboxItem } from './outbox';
import type { Report } from './types';

/**
 * The signed-in user's reports: queued ones from the outbox ("Waiting to send"),
 * plus sent ones from the server. The last server copy is cached so the list shows offline.
 */
export function useMyReports() {
  const { user } = useAuth();
  const userId = user?.id;
  const [pending, setPending] = useState<OutboxItem[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);

  const loadPending = useCallback(async () => {
    if (userId) setPending(await listOutbox(userId));
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const cacheKey = `reports.${userId}`;
    setLoading(true);
    await loadPending();
    try {
      const [lost, found] = await Promise.all([
        api<{ reports: Report[] }>('/lost/mine'),
        api<{ reports: Report[] }>('/found/mine'),
      ]);
      const all = [...lost.reports, ...found.reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setReports(all);
      setOffline(false);
      await cacheSet(cacheKey, all);
    } catch {
      setOffline(true);
      setReports((await cacheGet<Report[]>(cacheKey)) ?? []);
    } finally {
      setLoading(false);
    }
  }, [userId, loadPending]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // When a queued report is sent, reload so it moves from "waiting" to the server list.
  useEffect(() => {
    let wasPending = 0;
    return onOutboxChange(async () => {
      if (!userId) return;
      const items = await listOutbox(userId);
      setPending(items);
      if (items.length < wasPending) void refresh();
      wasPending = items.length;
    });
  }, [userId, refresh]);

  return { pending, reports, loading, offline, refresh };
}
