import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, type IconName } from '@/components/ui';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { shortDate } from '@/lib/format';
import { useNotifications, type AppNotification } from '@/lib/notifications';
import { font, radius, space, TAP } from '@/lib/theme';

const ICONS: Record<string, IconName> = {
  match_new: 'magnify-scan',
  claim_new: 'hand-back-right',
  claim_question: 'help-circle',
  claim_answer: 'comment-check',
  claim_approved: 'check-decagram',
  claim_wrong: 'close-circle',
  claim_locked: 'lock',
  claim_rejected: 'close-octagon',
  claim_withdrawn: 'undo',
  handover_proposed: 'map-marker-question',
  handover_accepted: 'map-marker-check',
  handover_reminder: 'clock-alert',
  item_returned: 'party-popper',
  message: 'chat',
  report_removed: 'cancel',
  items_unclaimed: 'warehouse',
};

function Row({ n, onPress }: { n: AppNotification; onPress: () => void }) {
  const { t } = useTranslation();
  const c = useTheme();
  const item = n.data.category ? t(`categories.${n.data.category}`) : null;
  const text =
    n.type === 'match_new' && (n.data.count ?? 1) > 1
      ? t('notifications.types.match_new_many', { count: n.data.count })
      : t(`notifications.types.${n.type}`, { n: n.data.attemptsLeft ?? n.data.count ?? 0, days: n.data.days ?? 60, defaultValue: t('notifications.types.generic') });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${n.read ? '' : t('notifications.unreadLabel') + '. '}${item ?? ''} ${text}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.md, borderRadius: radius.lg, minHeight: TAP,
        backgroundColor: n.read ? c.bg : c.surface, borderWidth: 1, borderColor: c.border, opacity: pressed ? 0.85 : 1,
      })}
    >
      <MaterialCommunityIcons name={ICONS[n.type] ?? 'bell'} size={32} color={n.read ? c.textMuted : c.primary} />
      <View style={{ flex: 1, gap: 2 }}>
        {item ? <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '800', textTransform: 'uppercase' }}>{item}</Text> : null}
        <Text style={{ color: c.text, fontSize: font.body, fontWeight: n.read ? '400' : '700' }}>{text}</Text>
        <Text style={{ color: c.textMuted, fontSize: font.small }}>{shortDate(n.createdAt)}</Text>
      </View>
      {n.read ? null : <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.lost }} />}
    </Pressable>
  );
}

/** Screen 12: notifications, newest first. */
export default function NotificationsScreen() {
  const { t } = useTranslation();
  const c = useTheme();
  const { unread, pushStatus, setUnread, open } = useNotifications();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (before?: string) => {
    setLoading(true);
    try {
      const r = await api<{ notifications: AppNotification[]; unread: number; hasMore: boolean }>(
        `/notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`,
      );
      setItems((cur) => (before && cur ? [...cur, ...r.notifications] : r.notifications));
      setHasMore(r.hasMore);
      setUnread(r.unread);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [setUnread]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function markAllRead() {
    try {
      const r = await api<{ unread: number }>('/notifications/read', { method: 'POST', body: {} });
      setUnread(r.unread);
      setItems((cur) => cur?.map((n) => ({ ...n, read: true })) ?? null);
    } catch {
      // Offline: try again later.
    }
  }

  function onPress(n: AppNotification) {
    setItems((cur) => cur?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null);
    open(n);
  }

  const banner =
    pushStatus === 'denied' || pushStatus === 'unavailable' ? (
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.lg, backgroundColor: c.surface, marginBottom: space.md }}>
        <MaterialCommunityIcons name="bell-off" size={24} color={c.textMuted} />
        <View style={{ flex: 1 }}>
          <Body muted>{t(pushStatus === 'denied' ? 'notifications.pushOff' : 'notifications.pushUnavailable')}</Body>
        </View>
        {pushStatus === 'denied' ? (
          <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} hitSlop={8} style={{ minHeight: TAP, justifyContent: 'center' }}>
            <Text style={{ color: c.primary, fontSize: font.body, fontWeight: '700' }}>{t('notifications.openSettings')}</Text>
          </Pressable>
        ) : null}
      </View>
    ) : null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom', 'left', 'right']}>
      <Stack.Screen
        options={{
          headerRight: unread
            ? () => (
                <Pressable accessibilityRole="button" onPress={markAllRead} hitSlop={12} style={{ minHeight: TAP, justifyContent: 'center' }}>
                  <Text style={{ color: c.primary, fontSize: font.small, fontWeight: '700' }}>{t('notifications.markAllRead')}</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <FlatList
        data={items ?? []}
        keyExtractor={(n) => n.id}
        renderItem={({ item }) => <Row n={item} onPress={() => onPress(item)} />}
        contentContainerStyle={{ padding: space.lg, gap: space.sm, flexGrow: 1 }}
        ListHeaderComponent={banner ?? undefined}
        ListEmptyComponent={
          !items ? (
            failed ? <Body muted center>{t('errors.network')}</Body> : <ActivityIndicator size="large" />
          ) : (
            <View style={{ alignItems: 'center', gap: space.sm, marginTop: space.xl }}>
              <MaterialCommunityIcons name="bell-outline" size={48} color={c.textMuted} />
              <Body muted center>{t('notifications.empty')}</Body>
            </View>
          )
        }
        refreshControl={<RefreshControl refreshing={loading && !!items} onRefresh={() => void load()} />}
        onEndReachedThreshold={0.3}
        onEndReached={() => {
          if (hasMore && !loading && items?.length) void load(items[items.length - 1].createdAt);
        }}
      />
    </SafeAreaView>
  );
}
