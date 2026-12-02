import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { RemotePhoto } from '@/components/forms';
import { Body, Button, ErrorText, Label, Screen, Title } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { dayDate } from '@/lib/format';
import { space } from '@/lib/theme';
import type { PublicFound } from '@/lib/types';

/** Public view of a found item (FR-13), with "This is mine" to start a claim (FR-21). */
export default function FoundItem() {
  const { t } = useTranslation();
  const c = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item, setItem] = useState<PublicFound | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ report: PublicFound }>(`/found/${id}`)
      .then((r) => setItem(r.report))
      .catch((e) => setError(t(errorKey(e))));
  }, [id, t]);

  if (!item) return <Screen>{error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator size="large" />}</Screen>;

  return (
    <Screen>
      <Title>{item.category === 'other' && item.categoryOther ? item.categoryOther : t(`categories.${item.category}`)}</Title>
      {item.photos.length ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space.sm }}>
          {item.photos.map((p) => <RemotePhoto key={p.id} path={p.url ?? p.thumbUrl} size={200} />)}
        </ScrollView>
      ) : null}
      {item.photosHidden ? (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <MaterialCommunityIcons name="eye-off-outline" size={24} color={c.textMuted} />
          <Body muted>{t('browse.photosHidden')}</Body>
        </View>
      ) : null}
      <View><Label>{t('form.transport')}</Label><Body>{t(`trip.${item.tripType}`)}</Body></View>
      <View><Label>{t('form.route')}</Label><Body>{item.route}</Body></View>
      <View><Label>{t('report.when')}</Label><Body>{dayDate(item.foundOn)}</Body></View>
      <View><Label>{t('found.itemNow')}</Label><Body>{item.handoverStation?.name ?? t('browse.withFinder')}</Body></View>
      <Body muted>{t('browse.privacyNote')}</Body>
      {item.status === 'open' ? (
        <Button icon="hand-back-right" title={t('claim.thisIsMine')} onPress={() => router.push({ pathname: '/claims/new', params: { foundId: item.id, category: item.category } })} />
      ) : null}
    </Screen>
  );
}
