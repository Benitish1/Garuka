import { useTranslation } from 'react-i18next';
import { useTheme } from '@/lib/appearance';

/** Header styling shared by every Stack in the app. */
export function useStackOptions() {
  const { t } = useTranslation();
  const c = useTheme();
  return {
    headerStyle: { backgroundColor: c.bg },
    headerTintColor: c.text,
    headerShadowVisible: false,
    contentStyle: { backgroundColor: c.bg },
    headerBackTitle: t('common.back'),
  };
}
