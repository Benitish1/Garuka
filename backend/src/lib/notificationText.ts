/**
 * Push and SMS text for each notification type, in the reader's language (NFR-8).
 * The app builds its own in-app text from the same type + data (mobile/src/i18n).
 *
 * Texts never name the item, the other person or a message's content: a push banner or an SMS
 * can be read by anyone holding the phone. The details are in the app, behind sign-in.
 *
 * Kinyarwanda texts are drafts and need review by a native speaker.
 */
export const NOTIFICATION_TYPES = [
  'match_new',
  'claim_new',
  'claim_question',
  'claim_answer',
  'claim_approved',
  'claim_wrong',
  'claim_locked',
  'claim_rejected',
  'claim_withdrawn',
  'handover_proposed',
  'handover_accepted',
  'handover_reminder',
  'item_returned',
  'message',
  'report_removed',
  'items_unclaimed',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

type Data = { count?: number; attemptsLeft?: number; days?: number };
type Texts = Record<NotificationType, (d: Data) => string>;

const en: Texts = {
  match_new: (d) =>
    (d.count ?? 1) > 1
      ? `${d.count} possible matches were found for your lost item. Open Garuka to check them.`
      : 'A possible match was found for your lost item. Open Garuka to check it.',
  claim_new: () => 'Someone says an item you found is theirs. Open Garuka to check their claim.',
  claim_question: () => 'You have a question to answer about your claim. Open Garuka to answer it.',
  claim_answer: () => 'The owner answered your question. Open Garuka to check the answer.',
  claim_approved: () => 'Your claim was approved! Open Garuka to arrange the handover.',
  claim_wrong: (d) => `Your answer was not accepted. Wrong answers left: ${d.attemptsLeft ?? 0}.`,
  claim_locked: () => 'Your claim was locked after too many wrong answers. Staff will review it.',
  claim_rejected: () => 'Your claim was not accepted.',
  claim_withdrawn: () => 'The owner withdrew their claim.',
  handover_proposed: () => 'A handover point was proposed. Open Garuka to accept it.',
  handover_accepted: () => 'The handover point was accepted. Open Garuka for the details.',
  handover_reminder: () => 'Your item handover is not finished yet. Open Garuka to complete it.',
  item_returned: () => 'The item was handed over. Thank you for using Garuka!',
  message: () => 'You have a new message about a claim. Open Garuka to read it.',
  report_removed: () => 'One of your reports was removed by Garuka for breaking the rules.',
  items_unclaimed: (d) => `Items at your station have been unclaimed for ${d.days ?? 60} days: ${d.count ?? 1}. Open Garuka to dispose of or donate them.`,
};

const rw: Texts = {
  match_new: (d) =>
    (d.count ?? 1) > 1
      ? `Hari ibintu ${d.count} byabonetse bishobora kuba icyo wataye. Fungura Garuka ubirebe.`
      : 'Hari ikintu cyabonetse gishobora kuba icyo wataye. Fungura Garuka ukirebe.',
  claim_new: () => 'Hari umuntu uvuga ko ikintu wabonye ari icye. Fungura Garuka urebe icyo asaba.',
  claim_question: () => 'Ufite ikibazo ugomba gusubiza ku kintu wasabye. Fungura Garuka usubize.',
  claim_answer: () => 'Nyiracyo yasubije ikibazo cyawe. Fungura Garuka ugenzure igisubizo.',
  claim_approved: () => 'Igisabwa cyawe cyemejwe! Fungura Garuka mutegure uko gisubizwa.',
  claim_wrong: (d) => `Igisubizo cyawe nticyemewe. Ibisubizo bitari byo bisigaye: ${d.attemptsLeft ?? 0}.`,
  claim_locked: () => 'Igisabwa cyawe cyahagaritswe kubera ibisubizo byinshi bitari byo. Abakozi bazagisuzuma.',
  claim_rejected: () => 'Igisabwa cyawe ntikyemewe.',
  claim_withdrawn: () => 'Nyiracyo yakuyeho igisabwa cye.',
  handover_proposed: () => 'Hasabwe aho ikintu gisubirizwa. Fungura Garuka ubyemeze.',
  handover_accepted: () => 'Aho ikintu gisubirizwa hemejwe. Fungura Garuka urebe ibisobanuro.',
  handover_reminder: () => 'Gusubiza ikintu ntibirarangira. Fungura Garuka ubirangize.',
  item_returned: () => 'Ikintu cyasubijwe nyiracyo. Murakoze gukoresha Garuka!',
  message: () => 'Ufite ubutumwa bushya ku gisabwa. Fungura Garuka ubusome.',
  report_removed: () => 'Imwe muri raporo zawe yakuweho na Garuka kubera kutubahiriza amategeko.',
  items_unclaimed: (d) => `Ibintu biri kuri sitasiyo yawe bimaze iminsi ${d.days ?? 60} nta wubisaba: ${d.count ?? 1}. Fungura Garuka ubyiteho.`,
};

const TEXTS: Record<string, Texts> = { en, rw };

export function notificationText(type: NotificationType, data: Data, language: string): string {
  return (TEXTS[language] ?? en)[type](data);
}
