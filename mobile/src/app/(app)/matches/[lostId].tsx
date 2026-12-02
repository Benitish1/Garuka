import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { FoundItemCard } from '@/components/FoundItemCard';
import { Body, Button, ErrorText, Screen, Title } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { space } from '@/lib/theme';
import type { Match } from '@/lib/types';

/** FR-17, FR-20: possible matches for one lost report, best first. */
export default function MatchesScreen() {
  const { t } = useTranslation();
  const { lostId } = useLocalSearchParams<{ lostId: string }>();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setMatches((await api<{ matches: Match[] }>(`/matches/mine?lostId=${lostId}`)).matches);
      setError(null);
    } catch (e) {
      setError(t(errorKey(e)));
    }
  }, [lostId, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function dismiss(id: string) {
    try {
      await api(`/matches/${id}/dismiss`, { method: 'POST' });
      setMatches((m) => m?.filter((x) => x.id !== id) ?? null);
    } catch (e) {
      setError(t(errorKey(e)));
    }
  }

  return (
    <Screen>
      <Title>{t('match.title')}</Title>
      <Body muted>{t('match.hint')}</Body>
      <ErrorText>{error}</ErrorText>
      {!matches && !error ? <ActivityIndicator size="large" /> : null}
      {matches?.length === 0 ? <Body muted>{t('match.none')}</Body> : null}
      {matches?.map((m) => (
        <View key={m.id} style={{ gap: space.xs }}>
          <FoundItemCard item={m.found} match={m} onPress={() => router.push({ pathname: '/item/[id]', params: { id: m.found.id } })} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}><Button variant="outline" icon="close" title={t('match.notMine')} onPress={() => dismiss(m.id)} /></View>
            <View style={{ flex: 1 }}>
              <Button
                icon="hand-back-right"
                title={t('claim.thisIsMine')}
                onPress={() => router.push({ pathname: '/claims/new', params: { foundId: m.found.id, category: m.found.category, lostId: m.lostId } })}
              />
            </View>
          </View>
        </View>
      ))}
      <Button variant="outline" icon="magnify" title={t('browse.title')} onPress={() => router.push('/browse')} />
    </Screen>
  );
}
