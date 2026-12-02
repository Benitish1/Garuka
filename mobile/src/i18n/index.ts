import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import rw from './locales/rw.json';

/**
 * To add a language: create locales/<code>.json with the same keys as en.json,
 * import it here, and add it to LANGUAGES. Missing keys fall back to English.
 * The backend list (SUPPORTED_LANGUAGES in backend/src/routes/me.ts) must match.
 */
export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'rw', label: 'Ikinyarwanda' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

const STORAGE_KEY = 'garuka.language';

function isSupported(code: string | null | undefined): code is LanguageCode {
  return LANGUAGES.some((l) => l.code === code);
}

const deviceLanguage = getLocales()[0]?.languageCode;

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, rw: { translation: rw } },
  lng: isSupported(deviceLanguage) ? deviceLanguage : 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

/** Restores the language the user picked last time, if any. */
export async function loadSavedLanguage(): Promise<boolean> {
  const saved = await SecureStore.getItemAsync(STORAGE_KEY);
  if (isSupported(saved)) {
    await i18n.changeLanguage(saved);
    return true;
  }
  return false;
}

export async function setLanguage(code: LanguageCode) {
  await i18n.changeLanguage(code);
  await SecureStore.setItemAsync(STORAGE_KEY, code);
}

export function currentLanguage(): LanguageCode {
  return isSupported(i18n.language) ? i18n.language : 'en';
}

export default i18n;
