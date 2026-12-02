import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Link, router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, View } from 'react-native';
import { Body, Screen, Tile, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { radius, space, TAP, useTheme } from '@/lib/theme';

export default function Home() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const c = useTheme();
  const comingSoon = () => Alert.alert(t('home.comingSoon'));

  return (
    <Screen>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Link href="/profile" asChild>
              <Pressable accessibilityRole="button" accessibilityLabel={t('profile.title')} hitSlop={12} style={{ minWidth: TAP, alignItems: 'flex-end' }}>
                <MaterialCommunityIcons name="account-circle" size={34} color={c.text} />
              </Pressable>
            </Link>
          ),
        }}
      />
      <Title>{t('home.greeting', { name: user?.name ? `, ${user.name}` : '' })}</Title>

      {user?.role === 'driver' && !user.vehicle ? (
        <Tile icon="car-info" title={t('profile.addVehicle')} subtitle={t('vehicle.hint')} onPress={() => router.push('/vehicle')} />
      ) : null}

      <Tile big icon="magnify" title={t('home.lost')} color={c.lost} onPress={comingSoon} />
      <Tile big icon="hand-extended" title={t('home.found')} onPress={comingSoon} />

      <View style={{ marginTop: space.md, gap: space.sm }}>
        <Title>{t('home.myReports')}</Title>
        <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg, alignItems: 'center', gap: space.sm }}>
          <MaterialCommunityIcons name="archive-outline" size={40} color={c.textMuted} />
          <Body muted center>{t('home.noReports')}</Body>
        </View>
      </View>
    </Screen>
  );
}
