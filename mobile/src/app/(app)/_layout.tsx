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
    </Stack>
  );
}
