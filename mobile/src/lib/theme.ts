import { useColorScheme } from 'react-native';

// High-contrast palettes (NFR-7). Primary green = "found/returned", accent amber = "lost".
const light = {
  bg: '#FFFFFF',
  surface: '#F2F4F3',
  text: '#111816',
  textMuted: '#4A5551',
  border: '#C9D1CE',
  primary: '#0B6E4F',
  onPrimary: '#FFFFFF',
  lost: '#B54708',
  onLost: '#FFFFFF',
  danger: '#B42318',
  success: '#067647',
};

const dark: typeof light = {
  bg: '#0E1412',
  surface: '#1A2320',
  text: '#F1F5F3',
  textMuted: '#A9B5B0',
  border: '#34413D',
  primary: '#3DD69B',
  onPrimary: '#04140E',
  lost: '#F79009',
  onLost: '#1A0E00',
  danger: '#F97066',
  success: '#47CD89',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 };
export const radius = { md: 12, lg: 20 };
/** Minimum tap target height, larger than the 48dp guideline for easy use. */
export const TAP = 56;
export const font = { body: 18, small: 15, title: 26, button: 19 };
