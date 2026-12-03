import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Link, router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ReportCard } from '@/components/ReportCard';
import { Body, Tile, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useClaims } from '@/lib/claims';
import { useNotifications } from '@/lib/notifications';
import { shortDate } from '@/lib/format';
import { removeFromOutbox, retryItem } from '@/lib/outbox';
import { useMyReports } from '@/lib/reports';
import { useTheme } from '@/lib/appearance';
import { radius, space, TAP } from '@/lib/theme';

export default function Home() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const c = useTheme();
  const { pending, reports, loading, offline, refresh } = useMyReports();
  const { claims, actionCount } = useClaims();
  const { unread } = useNotifications();

  function onFailed(clientId: string, error: string | null) {
    Alert.alert(t('status.failed'), t(`errors.${error}`, { defaultValue: t('errors.generic') }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('report.deleteDraft'), style: 'destructive', onPress: () => removeFromOutbox(clientId) },
      { text: t('report.retry'), onPress: () => user && retryItem(user.id, clientId) },
    ]);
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
