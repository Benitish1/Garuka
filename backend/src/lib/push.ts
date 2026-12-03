import { config } from '../config.js';

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
}

/** One result per message, in the same order. */
export interface PushTicket {
  ok: boolean;
  /** e.g. DeviceNotRegistered: the token is dead and should be removed. */
  error?: string;
}

export interface PushProvider {
  /** Throws when the whole request fails (network, 5xx), so the caller can retry later. */
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

/** Development only: prints the notification instead of sending it. */
class ConsolePush implements PushProvider {
  async send(messages: PushMessage[]) {
    for (const m of messages) console.log(`[PUSH to ${m.to.slice(0, 26)}…] ${m.title}: ${m.body}`);
    return messages.map(() => ({ ok: true }));
  }
}

/**
 * Expo Push Service (approved for stage 5). Expo hands Android messages to Firebase Cloud Messaging
 * (SRS 7.1) using the FCM key uploaded to the Expo project, and iOS messages to APNs.
 * https://docs.expo.dev/push-notifications/sending-notifications/
 */
class ExpoPush implements PushProvider {
  async send(messages: PushMessage[]) {
    const tickets: PushTicket[] = [];
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100).map((m) => ({ ...m, sound: 'default', priority: 'high', channelId: 'default' }));
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(config.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${config.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(chunk),
      });
      if (!res.ok) throw new Error(`Push send failed with status ${res.status}`);
      const { data } = (await res.json()) as { data: { status: string; details?: { error?: string } }[] };
      for (const t of data) tickets.push(t.status === 'ok' ? { ok: true } : { ok: false, error: t.details?.error ?? 'unknown' });
    }
    return tickets;
  }
}

export let push: PushProvider = config.PUSH_PROVIDER === 'expo' ? new ExpoPush() : new ConsolePush();

/** Lets tests capture outgoing notifications. */
export function setPushProvider(p: PushProvider) {
  push = p;
}

/** The token format Expo's getExpoPushTokenAsync returns. */
export const EXPO_TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/;
