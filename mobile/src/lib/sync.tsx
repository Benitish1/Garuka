import * as Network from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from './auth';
import { syncOutbox } from './outbox';

const RETRY_MS = 60_000;

/** Sends queued reports at start-up, when the connection comes back, when the app returns, and every minute. */
export function OutboxSync() {
  const { user } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    const run = () => void syncOutbox(userId);
    run();
    const net = Network.addNetworkStateListener((s) => {
      if (s.isConnected) run();
    });
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    const timer = setInterval(run, RETRY_MS);
    return () => {
      net.remove();
      app.remove();
      clearInterval(timer);
    };
  }, [userId]);

  return null;
}
