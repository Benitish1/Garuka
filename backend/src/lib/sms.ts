import { config } from '../config.js';
import { maskPhone } from './phone.js';

export interface SmsProvider {
  send(to: string, message: string): Promise<void>;
}

/** Development only: prints the message instead of sending it. */
class ConsoleSms implements SmsProvider {
  async send(to: string, message: string) {
    console.log(`[SMS to ${maskPhone(to)}] ${message}`);
  }
}

/** Africa's Talking bulk SMS API (suggested in SRS section 7.2). */
class AfricasTalkingSms implements SmsProvider {
  async send(to: string, message: string) {
    const body = new URLSearchParams({ username: config.AT_USERNAME ?? '', to, message });
    if (config.AT_SENDER_ID) body.set('from', config.AT_SENDER_ID);
    const host = config.AT_USERNAME === 'sandbox' ? 'api.sandbox.africastalking.com' : 'api.africastalking.com';
    const res = await fetch(`https://${host}/version1/messaging`, {
      method: 'POST',
      headers: { apiKey: config.AT_API_KEY ?? '', Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`SMS send failed with status ${res.status}`);
  }
}

export let sms: SmsProvider = config.SMS_PROVIDER === 'africastalking' ? new AfricasTalkingSms() : new ConsoleSms();

/** Lets tests capture outgoing messages. */
export function setSmsProvider(p: SmsProvider) {
  sms = p;
}
