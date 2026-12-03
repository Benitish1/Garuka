import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, ErrorText, Field, Screen, Title } from '@/components/ui';
import { errorKey } from '@/lib/api';
import { useAuth, type AuthMode } from '@/lib/auth';

/** Step 1 of "Create account" (name + number) or "Log in" (number). Both then confirm the number with an SMS code. */
export default function Phone() {
  const { t } = useTranslation();
  const { requestOtp } = useAuth();
  const params = useLocalSearchParams<{ mode?: AuthMode }>();
  const mode: AuthMode = params.mode === 'login' ? 'login' : 'signup';
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = phone.replace(/\D/g, '').length >= 8 && (mode === 'login' || name.trim().length >= 2);

  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await requestOtp(phone);
      router.push({ pathname: '/otp', params: { phone, mode, name: name.trim(), resendIn: String(r.resendIn), devCode: r.devCode ?? '' } });
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t(mode === 'login' ? 'welcome.login' : 'welcome.signup') }} />
      <Title>{t(mode === 'login' ? 'phone.loginTitle' : 'phone.signupTitle')}</Title>
      <Body muted>{t('phone.hint')}</Body>
      {mode === 'signup' ? (
        <Field label={t('profile.name')} value={name} onChangeText={setName} placeholder={t('profile.namePlaceholder')} autoComplete="name" textContentType="name" autoFocus />
      ) : null}
      <Field
        label={t('phone.title')}
        value={phone}
        onChangeText={setPhone}
        placeholder={t('phone.placeholder')}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        autoFocus={mode === 'login'}
        onSubmitEditing={submit}
        style={{ fontSize: 24, letterSpacing: 1 }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title={t('phone.send')} icon="cellphone-message" onPress={submit} loading={busy} disabled={!ready} />
      <Button
        variant="outline"
        title={t(mode === 'login' ? 'phone.noAccount' : 'phone.haveAccount')}
        onPress={() => router.setParams({ mode: mode === 'login' ? 'signup' : 'login' })}
      />
    </Screen>
  );
}
