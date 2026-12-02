import i18n from '@/i18n';

/** Short date such as "3 Dec, 14:00". Month names come from the translation files, not the device. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  const month = i18n.t(`months.${d.getMonth()}`);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${month}, ${hh}:${mm}`;
}

/** Day only, from "YYYY-MM-DD": "3 Dec". */
export function dayDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${d} ${i18n.t(`months.${m - 1}`)}`;
}
