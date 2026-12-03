import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Link, router, Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ReportCard } from '@/components/ReportCard';
import { Body, Button, Tile, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useClaims } from '@/lib/claims';
import { useNotifications } from '@/lib/notifications';
import { shortDate } from '@/lib/format';
import { dropPhotos, removeFromOutbox, retryItem, sendNow } from '@/lib/outbox';
import { useMyReports } from '@/lib/reports';
import { useTheme } from '@/lib/appearance';
import { showDialog } from '@/lib/dialog';
import { radius, space, TAP } from '@/lib/theme';

export default function Home() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const c = useTheme();
  const { pending, reports, loading, offline, refresh } = useMyReports();
  const { claims, actionCount } = useClaims();
  const { unread } = useNotifications();

  const [sending, setSending] = useState(false);
  const waiting = pending.filter((p) => p.status !== 'failed');
  const reason = waiting.find((p) => p.lastError)?.lastError;

  async function onSendNow() {
    if (!user) return;
    setSending(true);
    try {
      await sendNow(user.id);
      await refresh();
    } finally {
      setSending(false);
    }
  }

  function onFailed(clientId: string, error: string | null) {
    if (!user) return;
    showDialog({
      title: t('status.failed'),
      message: t(`errors.${error}`, { defaultValue: t('errors.generic') }),
      buttons: [
        error === 'photo_missing'
          ? { text: t('report.sendWithoutPhotos'), onPress: () => dropPhotos(user.id, clientId) }
          : { text: t('report.retry'), onPress: () => retryItem(user.id, clientId) },
        { text: t('report.deleteDraft'), style: 'destructive', onPress: () => removeFromOutbox(clientId) },
        { text: t('common.cancel'), style: 'cancel' },
      ],
    });
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom', 'left', 'right']}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <Link href="/notifications" asChild>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={unread ? `${t('notifications.title')}: ${t('notifications.unreadCount', { n: unread })}` : t('notifications.title')}
                  hitSlop={8}
                  style={{ minWidth: TAP, minHeight: TAP, alignItems: 'center', justifyContent: 'center' }}
                >
                  <MaterialCommunityIcons name={unread ? 'bell-ring' : 'bell-outline'} size={30} color={c.text} />
                  {unread ? (
                    <View style={{ position: 'absolute', top: 2, right: 2, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 4, backgroundColor: c.lost, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ color: c.onLost, fontSize: 12, fontWeight: '800' }}>{unread > 99 ? '99+' : unread}</Text>
                    </View>
                  ) : null}
                </Pressable>
              </Link>
              <Link href="/profile" asChild>
                <Pressable accessibilityRole="button" accessibilityLabel={t('profile.title')} hitSlop={8} style={{ minWidth: TAP, minHeight: TAP, alignItems: 'flex-end', justifyContent: 'center' }}>
                  <MaterialCommunityIcons name="account-circle" size={34} color={c.text} />
                </Pressable>
              </Link>
            </View>
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}
      >
        <Title>{t('home.greeting', { name: user?.name ? `, ${user.name}` : '' })}</Title>

        {user?.role === 'driver' && !user.vehicle ? (
          <Tile icon="car-info" title={t('profile.addVehicle')} subtitle={t('vehicle.hint')} onPress={() => router.push('/vehicle')} />
        ) : null}

        {user?.role === 'staff' ? (
          <Tile big icon="warehouse" title={t('station.title')} subtitle={t('station.tileHint')} onPress={() => router.push('/station')} />
        ) : null}
        <Tile big icon="magnify" title={t('home.lost')} color={c.lost} onPress={() => router.push('/lost/new')} />
        <Tile big icon="hand-extended" title={t('home.found')} onPress={() => router.push('/found/new')} />
        {claims?.length ? (
          <Tile
            icon="handshake"
            title={t('claim.listTitle')}
            subtitle={actionCount ? t('claim.needsYou', { n: actionCount }) : t('claim.count', { n: claims.length })}
            color={actionCount ? c.lost : undefined}
            onPress={() => router.push('/claims')}
          />
        ) : null}
        <Tile icon="view-grid-outline" title={t('browse.title')} subtitle={t('browse.subtitle')} onPress={() => router.push('/browse')} />
        <Tile icon="map-marker-radius" title={t('stations.title')} subtitle={t('stations.tileHint')} onPress={() => router.push('/stations')} />

        <View style={{ marginTop: space.md, gap: space.sm }}>
          <Title>{t('home.myReports')}</Title>
          {offline ? (
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <MaterialCommunityIcons name="wifi-off" size={20} color={c.textMuted} />
              <Body muted>{t('home.offline')}</Body>
            </View>
          ) : null}

          {waiting.length ? (
            <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.md, gap: space.sm, borderLeftWidth: 6, borderLeftColor: c.lost }}>
              <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                <MaterialCommunityIcons name="cloud-upload-outline" size={26} color={c.lost} />
                <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', flex: 1 }}>{t('home.waitingCount', { count: waiting.length })}</Text>
              </View>
              {reason ? <Body muted>{t(`home.waitReason.${reason}`, { defaultValue: t('home.waitReason.generic') })}</Body> : null}
              <Button icon="send" title={t('home.sendNow')} loading={sending} onPress={onSendNow} />
            </View>
          ) : null}

          {pending.map((p) => (
            <ReportCard
              key={p.clientId}
              kind={p.kind}
              category={p.payload.category}
              categoryOther={p.payload.categoryOther}
              subtitle={`${t(`trip.${p.payload.tripType}`)} · ${p.payload.route}`}
              status={p.status}
              localThumb={p.photos[0]?.thumbUri}
              onPress={p.status === 'failed' ? () => onFailed(p.clientId, p.lastError) : undefined}
            />
          ))}

          {reports.map((r) => (
            <ReportCard
              key={r.id}
              kind={r.kind}
              category={r.category}
              categoryOther={r.categoryOther}
              subtitle={`${t(`trip.${r.tripType}`)} · ${shortDate(r.kind === 'lost' ? r.lostAt : r.foundAt)}`}
              status={r.status}
              thumb={r.photos[0]?.thumbUrl}
              matchCount={r.kind === 'lost' && r.status === 'open' ? r.matchCount : 0}
              onPress={() =>
                r.kind === 'lost' && r.status === 'open' && r.matchCount
                  ? router.push({ pathname: '/matches/[lostId]', params: { lostId: r.id } })
                  : router.push({ pathname: '/report/[kind]/[id]', params: { kind: r.kind, id: r.id } })
              }
            />
          ))}

          {!pending.length && !reports.length && !loading ? (
            <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg, alignItems: 'center', gap: space.sm }}>
              <MaterialCommunityIcons name="archive-outline" size={40} color={c.textMuted} />
              <Body muted center>{t('home.noReports')}</Body>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
