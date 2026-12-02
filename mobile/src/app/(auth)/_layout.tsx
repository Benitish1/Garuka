import { Stack } from 'expo-router';
import { useStackOptions } from '@/components/stackOptions';

// Signed-out screens. Always start at the welcome screen.
export const unstable_settings = { anchor: 'welcome' };

export default function AuthLayout() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="phone" options={{ title: '' }} />
      <Stack.Screen name="otp" options={{ title: '' }} />
    </Stack>
  );
}
