import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from './api';
import { showDialog } from './dialog';
import type { ClaimSummary } from './types';

/** Claims I made and claims on items I found (or at my station). */
export function useClaims() {
  const [claims, setClaims] = useState<ClaimSummary[] | null>(null);
  const refresh = useCallback(async () => {
    try {
      setClaims((await api<{ claims: ClaimSummary[] }>('/claims/mine')).claims);
    } catch {
      // Offline: keep what we have.
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  return { claims, refresh, actionCount: claims?.filter((c) => c.needsAction).length ?? 0 };
}

/** FR-35: report a claim, message, report or user. */
export function useReportAbuse() {
  const { t } = useTranslation();
  return (targetType: 'claim' | 'message' | 'user' | 'lost' | 'found', targetId: string) => {
    const send = (reason: string) =>
      api('/flags', { method: 'POST', body: { targetType, targetId, reason } })
        .then(() => showDialog({ title: t('flag.thanks'), tone: 'success' }))
        .catch(() => showDialog({ title: t('errors.generic'), tone: 'danger' }));
    showDialog({
      title: t('flag.title'),
      message: t('flag.body'),
      icon: 'flag-outline',
      tone: 'warning',
      buttons: [
        { text: t('flag.suspicious'), onPress: () => send('Suspicious or fake') },
        { text: t('flag.abusive'), onPress: () => send('Abusive or rude') },
        { text: t('common.cancel'), style: 'cancel' },
      ],
    });
  };
}
