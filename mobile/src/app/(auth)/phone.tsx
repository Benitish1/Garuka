import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, ErrorText, Field, Screen, Title } from '@/components/ui';
import { errorKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function Phone() {
  const { t } = useTranslation();
  const { requestOtp } = useAuth();
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await requestOtp(phone);
      router.push({ pathname: '/otp', params: { phone, resendIn: String(r.resendIn), devCode: r.devCode ?? '' } });
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Title>{t('phone.title')}</Title>
      <Body muted>{t('phone.hint')}</Body>
      <Field
        label={t('phone.title')}
        value={phone}
        onChangeText={setPhone}
        placeholder={t('phone.placeholder')}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        autoFocus
        onSubmitEditing={submit}
        style={{ fontSize: 24, letterSpacing: 1 }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title={t('phone.send')} icon="cellphone-message" onPress={submit} loading={busy} disabled={phone.replace(/\D/g, '').length < 8} />
    </Screen>
  );
}
