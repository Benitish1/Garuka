import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackOptions } from '@/components/stackOptions';

// Signed-in screens. Always start at home.
export const unstable_settings = { anchor: 'index' };

export default function AppLayout() {
  const { t } = useTranslation();
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="index" options={{ title: t('appName') }} />
      <Stack.Screen name="vehicle" options={{ title: t('vehicle.title') }} />
      <Stack.Screen name="profile" options={{ title: t('profile.title') }} />
      <Stack.Screen name="lost/new" options={{ title: t('home.lost') }} />
      <Stack.Screen name="found/new" options={{ title: t('home.found') }} />
      <Stack.Screen name="report/[kind]/[id]" options={{ title: '' }} />
      <Stack.Screen name="matches/[lostId]" options={{ title: t('match.screenTitle') }} />
      <Stack.Screen name="item/[id]" options={{ title: t('kind.found') }} />
      <Stack.Screen name="browse" options={{ title: t('browse.title') }} />
      <Stack.Screen name="claims/index" options={{ title: t('claim.listTitle') }} />
      <Stack.Screen name="claims/new" options={{ title: t('claim.newTitle') }} />
      <Stack.Screen name="claims/[id]/index" options={{ title: '' }} />
      <Stack.Screen name="claims/[id]/chat" options={{ title: t('claim.chat') }} />
      <Stack.Screen name="notifications" options={{ title: t('notifications.title') }} />
      <Stack.Screen name="station" options={{ title: t('station.title') }} />
      <Stack.Screen name="stations" options={{ title: t('stations.title') }} />
    </Stack>
  );
}
