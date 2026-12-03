import '@/i18n';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useStackOptions } from '@/components/stackOptions';
import { AppearanceProvider, useIsDark } from '@/lib/appearance';
import { AuthProvider, useAuth } from '@/lib/auth';
import { DialogHost } from '@/lib/dialog';
import { NotificationsProvider } from '@/lib/notifications';
import { OutboxSync } from '@/lib/sync';

// Keep the native splash screen up while the saved session loads.
SplashScreen.preventAutoHideAsync();

function SplashController() {
  const { ready } = useAuth();
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  return null;
}

/**
 * The Stack must render on the very first render: Expo Router seeds the navigation state
 * up front, so the root layout must never return something else (like a spinner) first.
 *
 * Exactly one entry below is unlocked at any time, so Expo Router always knows where to go:
 * signed out -> (auth) group (starts at welcome), no role yet -> role, otherwise -> (app) group (starts at home).
 */
function RootStack() {
  const { user } = useAuth();
  const signedIn = !!user;
  const hasRole = !!user?.role;

  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !hasRole}>
        <Stack.Screen name="role" options={{ title: '' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && hasRole}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

function ThemedStatusBar() {
  return <StatusBar style={useIsDark() ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppearanceProvider>
        <AuthProvider>
          <SplashController />
          <OutboxSync />
          <ThemedStatusBar />
          <NotificationsProvider>
            <RootStack />
          </NotificationsProvider>
          <DialogHost />
        </AuthProvider>
      </AppearanceProvider>
    </SafeAreaProvider>
  );
}
