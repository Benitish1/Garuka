import { notifyUnclaimed } from '../routes/station.js';
import { deliverPending, pruneNotifications, remindHandovers } from './notify.js';

const DELIVER_EVERY_MS = 30_000;
const HOUSEKEEPING_EVERY_MS = 60 * 60_000;

/**
 * Background worker (stands in for a job queue at MVP scale):
 *   every 30 s  send waiting push/SMS notifications (FR-30, FR-31)
 *   every hour  handover reminders (FR-30), unclaimed items at stations (FR-34), old notifications clean-up (NFR-12)
 */
export function startWorker() {
  const log = (what: string) => (e: Error) => console.error(`${what} failed:`, e.message);
  const deliver = () => void deliverPending().catch(log('Notification delivery'));
  const housekeeping = () =>
    void (async () => {
      await remindHandovers().catch(log('Handover reminders'));
      await notifyUnclaimed().catch(log('Unclaimed items check'));
      await pruneNotifications().catch(log('Notification clean-up'));
      deliver();
    })();
  housekeeping();
  const a = setInterval(deliver, DELIVER_EVERY_MS);
  const b = setInterval(housekeeping, HOUSEKEEPING_EVERY_MS);
  return () => {
    clearInterval(a);
    clearInterval(b);
  };
}
