import { config } from '../config.js';

/**
 * Normalise a phone number to E.164 (+250788123456).
 * Accepts "+250 788 123 456", "250788123456" and local "0788123456" (uses DEFAULT_COUNTRY_CODE).
 * Returns null when the result is not a plausible number.
 */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = config.DEFAULT_COUNTRY_CODE + digits.slice(1);
  if (!/^\d{8,15}$/.test(digits)) return null;
  return '+' + digits;
}

/** "+250788123456" -> "+250 *** *** 456", safe to show in logs. */
export function maskPhone(e164: string): string {
  return e164.slice(0, 4) + ' *** *** ' + e164.slice(-3);
}
