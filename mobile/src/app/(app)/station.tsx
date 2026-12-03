import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Modal, Pressable, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Chip, ChipRow, RemotePhoto } from '@/components/forms';
import { Body, Button, Title, type IconName } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { showDialog } from '@/lib/dialog';
import { CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { shortDate } from '@/lib/format';
import { font, radius, space, TAP } from '@/lib/theme';
import type { FoundReport } from '@/lib/types';

type InventoryStatus = 'received' | 'stored' | 'returned' | 'disposed' | 'donated';
type Item = FoundReport & {
  inventoryStatus: InventoryStatus | null;
  unclaimed: boolean;
  claim: { id: string; status: 'pending' | 'approved' } | null;
};
type Filter = 'open' | 'unclaimed' | 'done';
interface Summary { station: { name: string }; openItems: number; unclaimedItems: number; unclaimedDays: number }

function ItemRow({ item, onPress }: { item: Item; onPress: () => void }) {
  const { t } = useTranslation();
  const c = useTheme();
  const title = item.category === 'other' && item.categoryOther ? item.categoryOther : t(`categories.${item.category}`);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.sm, borderRadius: radius.lg, backgroundColor: c.surface,
        borderLeftWidth: 6, borderLeftColor: item.unclaimed ? c.lost : item.claim ? c.primary : c.border, opacity: pressed ? 0.85 : 1,
      })}
    >
      {item.photos[0] ? (
        <RemotePhoto path={item.photos[0].thumbUrl} size={56} />
      ) : (
        <MaterialCommunityIcons name={CATEGORY_ICONS[item.category as Category] ?? 'help-box'} size={40} color={c.primary} style={{ width: 56, textAlign: 'center' }} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: font.body, fontWeight: '700' }}>{title}</Text>
        {item.description ? <Text style={{ color: c.textMuted, fontSize: font.small }} numberOfLines={1}>{item.description}</Text> : null}
        <Text style={{ color: c.textMuted, fontSize: font.small }}>
          {shortDate(item.foundAt)} · {item.inventoryStatus ? t(`station.inventory.${item.inventoryStatus}`) : t('station.inventory.none')}
        </Text>
        {item.unclaimed ? <Text style={{ color: c.lost, fontSize: font.small, fontWeight: '800' }}>{t('station.unclaimedBadge')}</Text> : null}
        {item.claim ? <Text style={{ color: c.primary, fontSize: font.small, fontWeight: '800' }}>{t(`station.claim.${item.claim.status}`)}</Text> : null}
      </View>
      <MaterialCommunityIcons name="dots-vertical" size={24} color={c.textMuted} />
    </Pressable>
  );
}

/** Screen 14: the station's inventory, for staff (FR-14, FR-33, FR-34). */
export default function StationInventory() {
  const { t } = useTranslation();
  const c = useTheme();
  const [filter, setFilter] = useState<Filter>('open');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Item | null>(null);

  const load = useCallback(async (f: Filter) => {
    setLoading(true);
    try {
      const [s, list] = await Promise.all([api<Summary>('/station'), api<{ items: Item[] }>(`/station/items?filter=${f}`)]);
      setSummary(s);
      setItems(list.items);
      setError(null);
    } catch (e) {
      setError(errorKey(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(filter);
    }, [load, filter]),
  );

  async function setStatus(item: Item, status: InventoryStatus) {
    try {
      await api(`/station/items/${item.id}/status`, { method: 'POST', body: { status } });
      void load(filter);
    } catch (e) {
      showDialog({ title: t(errorKey(e)), tone: 'danger' });
    }
  }

  function confirm(item: Item, status: InventoryStatus) {
    showDialog({
      title: t(`station.confirm.${status}Title`),
      message: t(`station.confirm.${status}Body`),
      icon: status === 'returned' ? 'account-check' : status === 'donated' ? 'hand-heart' : 'delete-outline',
      buttons: [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t(`station.action.${status}`), style: status === 'returned' ? 'default' : 'destructive', onPress: () => void setStatus(item, status) },
      ],
    });
  }

  /** What staff can do with an item, depending on where it is in its life. */
  function actionsFor(item: Item) {
    const list: { key: string; icon: IconName; variant?: 'primary' | 'outline' | 'danger'; run: () => void }[] = [];
    if (item.claim) {
      const id = item.claim.id;
      list.push({ key: 'openClaim', icon: 'handshake', variant: 'primary', run: () => router.push({ pathname: '/claims/[id]', params: { id } }) });
    }
    if (item.inventoryStatus !== 'received' && item.inventoryStatus !== 'stored') {
      list.push({ key: 'received', icon: 'inbox-arrow-down', run: () => void setStatus(item, 'received') });
    }
    if (item.inventoryStatus !== 'stored') list.push({ key: 'stored', icon: 'archive-arrow-down', run: () => void setStatus(item, 'stored') });
    if (item.claim?.status !== 'approved') list.push({ key: 'returned', icon: 'account-check', run: () => confirm(item, 'returned') });
    if (item.unclaimed && !item.claim) {
      list.push({ key: 'donated', icon: 'hand-heart', run: () => confirm(item, 'donated') });
      list.push({ key: 'disposed', icon: 'delete', variant: 'danger', run: () => confirm(item, 'disposed') });
    }
    return list;
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom', 'left', 'right']}>
      <Stack.Screen
        options={{
          title: summary?.station.name ?? t('station.title'),
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('station.logItem')}
              onPress={() => router.push('/found/new')}
              hitSlop={8}
              style={{ minWidth: TAP, minHeight: TAP, alignItems: 'flex-end', justifyContent: 'center' }}
            >
              <MaterialCommunityIcons name="plus-circle" size={32} color={c.primary} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={items ?? []}
        keyExtractor={(i) => i.id}
        renderItem={({ item }) => <ItemRow item={item} onPress={() => item.status === 'open' && setSelected(item)} />}
        contentContainerStyle={{ padding: space.lg, gap: space.sm, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={loading && !!items} onRefresh={() => void load(filter)} />}
        ListHeaderComponent={
          <View style={{ gap: space.md, marginBottom: space.sm }}>
            {summary ? (
              <Body muted>
                {t('station.summary', { open: summary.openItems })}
                {summary.unclaimedItems ? ` · ${t('station.summaryUnclaimed', { n: summary.unclaimedItems, days: summary.unclaimedDays })}` : ''}
              </Body>
            ) : null}
            <ChipRow>
              {(['open', 'unclaimed', 'done'] as const).map((f) => (
                <Chip key={f} label={t(`station.filter.${f}`)} selected={filter === f} onPress={() => setFilter(f)} />
              ))}
            </ChipRow>
            {filter === 'unclaimed' && summary ? <Body muted>{t('station.unclaimedHint', { days: summary.unclaimedDays })}</Body> : null}
          </View>
        }
        ListEmptyComponent={
          error ? (
            <View style={{ gap: space.sm }}>
              <Title>{t('station.title')}</Title>
              <Body muted>{t(error === 'errors.no_station' ? 'station.noStation' : error)}</Body>
            </View>
          ) : !items ? (
            <ActivityIndicator size="large" />
          ) : (
            <View style={{ alignItems: 'center', gap: space.sm, marginTop: space.xl }}>
              <MaterialCommunityIcons name="package-variant" size={48} color={c.textMuted} />
              <Body muted center>{t(`station.empty.${filter}`)}</Body>
            </View>
          )
        }
      />
      <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={() => setSelected(null)} accessibilityLabel={t('common.cancel')} />
        {selected ? (
          <SafeAreaView edges={['bottom']} style={{ backgroundColor: c.bg, padding: space.lg, gap: space.sm, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg }}>
            <Title>{selected.category === 'other' && selected.categoryOther ? selected.categoryOther : t(`categories.${selected.category}`)}</Title>
            {selected.claim?.status === 'approved' ? <Body muted>{t('station.approvedHint')}</Body> : null}
            {selected.privateNote ? <Body muted>{t('station.checkDetail')}: {selected.privateNote}</Body> : null}
            {actionsFor(selected).map((a) => (
              <Button
                key={a.key}
                icon={a.icon}
                variant={a.variant ?? 'outline'}
                title={t(`station.action.${a.key}`)}
                onPress={() => {
                  setSelected(null);
                  a.run();
                }}
              />
            ))}
            <Button variant="outline" title={t('common.cancel')} onPress={() => setSelected(null)} />
          </SafeAreaView>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}
