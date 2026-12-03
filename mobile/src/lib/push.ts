import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import i18n from '@/i18n';
import { api } from './api';

/**
 * Push notifications (FR-30) through Expo Push Service, which delivers to Firebase Cloud Messaging
 * on Android. When push is not possible the server sends important updates by SMS instead (FR-31).
 *
 * Remote push does not work in Expo Go on Android (since SDK 53): it needs a development build
 * with an EAS project id and Firebase set up. See README, stage 5.
 */
export type PushStatus = 'on' | 'denied' | 'unavailable';

const TOKEN_KEY = 'garuka.pushToken';

// Show notifications that arrive while the app is open too. On Android the banner only drops
// down when sound is on.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Ask for permission (once), get this phone's push token and give it to the server. */
export async function registerForPush(): Promise<PushStatus> {
  if (Platform.OS === 'web' || (Platform.OS === 'android' && isRunningInExpoGo())) return 'unavailable';
  try {
    // Android 13+: the channel must exist before asking, or no permission prompt appears.
    await Notifications.setNotificationChannelAsync('default', {
      name: i18n.t('notifications.channel'),
      importance: AndroidImportance.HIGH,
    });
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';

    const id = projectId();
    if (!id) {
      console.warn('Push: no EAS projectId in app.json (extra.eas.projectId). Run `eas init`, see README stage 5.');
      return 'unavailable';
    }
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api('/notifications/push-token', { method: 'PUT', body: { token, platform: Platform.OS } });
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    return 'on';
  } catch (e) {
    console.warn('Push registration failed:', (e as Error).message);
    return 'unavailable';
  }
}

/** On log-out: this phone stops getting the account's notifications. Call while still signed in. */
export async function unregisterPush(): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return;
  await api('/notifications/push-token', { method: 'DELETE', body: { token } }).catch(() => {});
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** After account deletion the server already removed the token; forget it here too. */
export async function forgetPushToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}
