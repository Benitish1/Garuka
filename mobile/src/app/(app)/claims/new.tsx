import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { TRANSPORT_ICONS } from '@/components/transport';
import { Body, Button, ErrorText, Screen, Tile, Title } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { shortDate } from '@/lib/format';
import type { Claim, LostReport } from '@/lib/types';

/**
 * FR-21: "This is mine". The claim is linked to one of the owner's open lost reports of the same
 * category, because that report holds the secret detail used to check ownership.
 */
export default function NewClaim() {
  const { t } = useTranslation();
  const { foundId, category, lostId } = useLocalSearchParams<{ foundId: string; category: string; lostId?: string }>();
  const [options, setOptions] = useState<LostReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Opened from a match with the lost report already known: the claim is sent straight away.
  const [busy, setBusy] = useState(!!lostId);

  function claim(withLost: string) {
    setBusy(true);
    setError(null);
    void send(withLost);
  }

  async function send(withLost: string) {
    try {
      const r = await api<{ claim: Claim }>('/claims', { method: 'POST', body: { foundId, lostId: withLost } });
      router.replace({ pathname: '/claims/[id]', params: { id: r.claim.id } });
    } catch (e) {
      setError(t(errorKey(e)));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (lostId) {
      void send(lostId);
      return;
    }
    api<{ reports: LostReport[] }>('/lost/mine')
      .then((r) => setOptions(r.reports.filter((x) => x.status === 'open' && x.category === category)))
      .catch((e) => setError(t(errorKey(e))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen>
      <Title>{t('claim.newTitle')}</Title>
      <ErrorText>{error}</ErrorText>
      {busy || (!options && !error) ? <ActivityIndicator size="large" /> : null}
      {options && options.length === 0 ? (
        <>
          <Body>{t('claim.needLostReport')}</Body>
          <Button icon="magnify" title={t('home.lost')} onPress={() => router.replace('/lost/new')} />
        </>
      ) : null}
      {options && options.length > 0 && !busy ? (
        <>
          <Body muted>{t('claim.pickReport')}</Body>
          {options.map((r) => (
            <Tile
              key={r.id}
              icon={CATEGORY_ICONS[r.category as Category] ?? TRANSPORT_ICONS.other}
              title={[r.color, r.brand, r.category === 'other' ? r.categoryOther : t(`categories.${r.category}`)].filter(Boolean).join(' ')}
              subtitle={`${r.route} · ${shortDate(r.lostAt)}`}
              onPress={() => claim(r.id)}
            />
          ))}
        </>
      ) : null}
    </Screen>
  );
}
