import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import { api, ApiError, uploadPhoto } from './api';
import { getDb } from './db';
import { deleteLocalPhoto, type LocalPhoto } from './photos';

/**
 * Offline outbox (FR-10, NFR-4, NFR-15).
 * Every new report is saved here first, then sent when there is internet.
 * The phone-made clientId makes re-sending safe: the server never creates it twice.
 * Private text (secret detail, private note) is kept in SecureStore, not in SQLite.
 */

export type ReportKind = 'lost' | 'found';

export interface OutboxItem {
  clientId: string;
  kind: ReportKind;
  payload: Record<string, any>;
  photos: LocalPhoto[];
  status: 'pending' | 'sending' | 'failed';
  lastError: string | null;
  createdAt: number;
}

const PRIVATE_FIELD: Record<ReportKind, string> = { lost: 'secretDetail', found: 'privateNote' };
const privateKey = (clientId: string) => `garuka.private.${clientId}`;

const listeners = new Set<() => void>();
export function onOutboxChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const emit = () => listeners.forEach((fn) => fn());

let sendingId: string | null = null;

export async function enqueue(userId: string, kind: ReportKind, payload: Record<string, any>, photos: LocalPhoto[]) {
  const { [PRIVATE_FIELD[kind]]: privateText, ...rest } = payload;
  if (privateText) await SecureStore.setItemAsync(privateKey(rest.clientId), String(privateText));
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO outbox (client_id, user_id, kind, payload, photos, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    rest.clientId, userId, kind, JSON.stringify(rest), JSON.stringify(photos), Date.now(),
  );
  emit();
  void syncOutbox(userId);
}

export async function listOutbox(userId: string): Promise<OutboxItem[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>('SELECT * FROM outbox WHERE user_id = ? ORDER BY created_at DESC', userId);
  return rows.map((r) => ({
    clientId: r.client_id,
    kind: r.kind,
    payload: JSON.parse(r.payload),
    photos: JSON.parse(r.photos),
    status: r.client_id === sendingId ? 'sending' : r.status,
    lastError: r.last_error,
    createdAt: r.created_at,
  }));
}

export async function removeFromOutbox(clientId: string) {
  const db = await getDb();
  const row = await db.getFirstAsync<{ photos: string }>('SELECT photos FROM outbox WHERE client_id = ?', clientId);
  if (row) (JSON.parse(row.photos) as LocalPhoto[]).forEach(deleteLocalPhoto);
  await db.runAsync('DELETE FROM outbox WHERE client_id = ?', clientId);
  await SecureStore.deleteItemAsync(privateKey(clientId));
  emit();
}

/** Put a failed item back in the queue and try again. */
export async function retryItem(userId: string, clientId: string) {
  const db = await getDb();
  await db.runAsync(`UPDATE outbox SET status = 'pending', last_error = NULL WHERE client_id = ?`, clientId);
  emit();
  void syncOutbox(userId);
}

let running: Promise<void> | null = null;

/** Send everything pending for this user. Safe to call often; only one run at a time. */
export function syncOutbox(userId: string): Promise<void> {
  if (!running) running = runSync(userId).finally(() => (running = null));
  return running;
}

async function runSync(userId: string) {
  const net = await Network.getNetworkStateAsync().catch(() => null);
  if (net && net.isConnected === false) return;
  const db = await getDb();
  const items = await db.getAllAsync<any>(`SELECT * FROM outbox WHERE user_id = ? AND status = 'pending' ORDER BY created_at`, userId);
  for (const row of items) {
    sendingId = row.client_id;
    emit();
    try {
      await sendOne(row);
      await db.runAsync('DELETE FROM outbox WHERE client_id = ?', row.client_id);
      await SecureStore.deleteItemAsync(privateKey(row.client_id));
      (JSON.parse(row.photos) as LocalPhoto[]).forEach(deleteLocalPhoto);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, 'generic');
      // No internet, server trouble, or rate limit: stop and try again later.
      if (err.status === 0 || err.status >= 500 || err.status === 429 || err.status === 401) {
        await db.runAsync('UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE client_id = ?', err.code, row.client_id);
        break;
      }
      // The server refused the report itself: keep it so the user can see it and delete it.
      await db.runAsync(`UPDATE outbox SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE client_id = ?`, err.code, row.client_id);
    } finally {
      sendingId = null;
      emit();
    }
  }
}

async function sendOne(row: any) {
  const db = await getDb();
  const kind = row.kind as ReportKind;
  const photos: LocalPhoto[] = JSON.parse(row.photos);
  // Upload photos one by one, remembering each result so a retry does not upload twice.
  for (const p of photos) {
    if (p.remoteId) continue;
    p.remoteId = (await uploadPhoto(p.uri, p.thumbUri)).id;
    await db.runAsync('UPDATE outbox SET photos = ? WHERE client_id = ?', JSON.stringify(photos), row.client_id);
  }
  const privateText = await SecureStore.getItemAsync(privateKey(row.client_id));
  const body = { ...JSON.parse(row.payload), photoIds: photos.map((p) => p.remoteId), [PRIVATE_FIELD[kind]]: privateText };
  await api(`/${kind}`, { method: 'POST', body });
}

/** Clear queued items of a user who logs out or deletes the account. */
export async function clearOutbox(userId: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<{ client_id: string }>('SELECT client_id FROM outbox WHERE user_id = ?', userId);
  for (const r of rows) await removeFromOutbox(r.client_id);
}
