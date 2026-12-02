import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { Chip, ChipRow } from '@/components/forms';
import { FoundItemCard } from '@/components/FoundItemCard';
import { Body, Button, ErrorText, Field, Label, Screen } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { CATEGORIES, CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { space } from '@/lib/theme';
import type { GeoPoint, PublicFound } from '@/lib/types';

const PERIODS = [3, 7, 30] as const;

/** FR-18: browse found items by category, date and area. */
export default function Browse() {
  const { t } = useTranslation();
  const [category, setCategory] = useState<Category | null>(null);
  const [days, setDays] = useState<number>(7);
  const [area, setArea] = useState('');
  const [near, setNear] = useState<GeoPoint | null>(null);
  const [items, setItems] = useState<PublicFound[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useCallback(
    (before?: string) => {
      const p = new URLSearchParams({ from: new Date(Date.now() - days * 86400_000).toISOString(), limit: '20' });
      if (category) p.set('category', category);
      if (area.trim().length >= 2) p.set('area', area.trim());
      if (near) {
        p.set('lat', String(near.lat));
        p.set('lng', String(near.lng));
      }
      if (before) p.set('before', before);
      return `/found?${p}`;
    },
    [category, days, area, near],
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ items: PublicFound[]; nextBefore: string | null }>(query());
      setItems(r.items);
      setNextBefore(r.nextBefore);
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }, [query, t]);

  // Reload when a filter changes; typing in the area box waits a moment first.
  useEffect(() => {
    const id = setTimeout(() => void load(), 400);
    return () => clearTimeout(id);
  }, [load]);

  async function more() {
    if (!nextBefore) return;
    const r = await api<{ items: PublicFound[]; nextBefore: string | null }>(query(nextBefore)).catch(() => null);
    if (r) {
      setItems((cur) => [...(cur ?? []), ...r.items]);
      setNextBefore(r.nextBefore);
    }
  }

  async function toggleNear() {
    if (near) return setNear(null);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return setError(t('form.locationDenied'));
    const pos = (await Location.getLastKnownPositionAsync({ maxAge: 300_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    setNear({ lat: pos.coords.latitude, lng: pos.coords.longitude });
  }

  return (
    <Screen>
      <Label>{t('form.category')}</Label>
      <ChipRow>
        <Chip label={t('browse.all')} selected={!category} onPress={() => setCategory(null)} />
        {CATEGORIES.map((cat) => (
          <Chip key={cat} icon={CATEGORY_ICONS[cat]} label={t(`categories.${cat}`)} selected={category === cat} onPress={() => setCategory(category === cat ? null : cat)} />
        ))}
      </ChipRow>
      <Label>{t('browse.when')}</Label>
      <ChipRow>
        {PERIODS.map((d) => <Chip key={d} label={t('browse.lastDays', { n: d })} selected={days === d} onPress={() => setDays(d)} />)}
      </ChipRow>
      <Field label={t('form.route')} value={area} onChangeText={setArea} placeholder={t('browse.areaPlaceholder')} />
      <ChipRow>
        <Chip icon="crosshairs-gps" label={t('browse.nearMe')} selected={!!near} onPress={toggleNear} />
      </ChipRow>

      <ErrorText>{error}</ErrorText>
      {busy && !items ? <ActivityIndicator size="large" /> : null}
      {items?.length === 0 ? <Body muted>{t('browse.none')}</Body> : null}
      <View style={{ gap: space.sm }}>
        {items?.map((it) => <FoundItemCard key={it.id} item={it} onPress={() => router.push({ pathname: '/item/[id]', params: { id: it.id } })} />)}
      </View>
      {nextBefore ? <Button variant="outline" title={t('browse.more')} onPress={more} /> : null}
    </Screen>
  );
}
