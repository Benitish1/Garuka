import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';
import { api } from './api';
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
        .then(() => Alert.alert(t('flag.thanks')))
        .catch(() => Alert.alert(t('errors.generic')));
    Alert.alert(t('flag.title'), t('flag.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('flag.suspicious'), onPress: () => send('Suspicious or fake') },
      { text: t('flag.abusive'), onPress: () => send('Abusive or rude') },
    ]);
  };
}
