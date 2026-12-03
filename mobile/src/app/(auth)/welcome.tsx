import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, Tile, Title } from '@/components/ui';
import { currentLanguage, LANGUAGES } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/appearance';
import { space } from '@/lib/theme';

export default function Welcome() {
  const { t, i18n } = useTranslation();
  const { chooseLanguage } = useAuth();
  const c = useTheme();
  const selected = currentLanguage();

  async function go(mode: 'signup' | 'login') {
    await chooseLanguage(currentLanguage());
    router.push({ pathname: '/phone', params: { mode } });
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, padding: space.lg, gap: space.md }}>
      <View style={{ alignItems: 'center', gap: space.sm, marginTop: space.xl, marginBottom: space.lg }}>
        <MaterialCommunityIcons name="hand-extended" size={72} color={c.primary} />
        <Title>{t('appName')}</Title>
        <Body muted center>{t('tagline')}</Body>
      </View>
      <Body>{t('welcome.chooseLanguage')}</Body>
      {LANGUAGES.map((l) => (
        <Tile key={l.code} icon="translate" title={l.label} selected={selected === l.code} onPress={() => i18n.changeLanguage(l.code)} />
      ))}
      <View style={{ flex: 1 }} />
      <Button title={t('welcome.signup')} icon="account-plus" onPress={() => go('signup')} />
      <Button variant="outline" title={t('welcome.login')} icon="login" onPress={() => go('login')} />
    </SafeAreaView>
  );
}
