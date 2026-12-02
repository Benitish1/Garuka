import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import { palettes, type Theme } from './theme';

/** NFR-7: light and dark mode. "system" follows the phone's setting. */
export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'garuka.theme';

interface Ctx {
  pref: ThemePref;
  setPref(p: ThemePref): void;
}

const AppearanceContext = createContext<Ctx>({ pref: 'system', setPref: () => {} });

function applyNative(p: ThemePref) {
  // Also switch native parts (alerts, keyboard, date pickers) to match.
  Appearance.setColorScheme(p === 'system' ? 'auto' : p);
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>('system');

  useEffect(() => {
    SecureStore.getItemAsync(KEY).then((v) => {
      if (v === 'light' || v === 'dark') {
        setPrefState(v);
        applyNative(v);
      }
    });
  }, []);

  const setPref = (p: ThemePref) => {
    setPrefState(p);
    applyNative(p);
    void SecureStore.setItemAsync(KEY, p);
  };

  return <AppearanceContext.Provider value={{ pref, setPref }}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  return useContext(AppearanceContext);
}

/** The colours to use right now. */
export function useTheme(): Theme {
  const { pref } = useContext(AppearanceContext);
  const system = useColorScheme();
  const scheme = pref === 'system' ? system : pref;
  return scheme === 'dark' ? palettes.dark : palettes.light;
}

export function useIsDark(): boolean {
  return useTheme() === palettes.dark;
}
