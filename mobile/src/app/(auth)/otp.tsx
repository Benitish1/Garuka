import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, ErrorText, Field, Screen, Title } from '@/components/ui';
import { errorKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function Otp() {
  const { t } = useTranslation();
  const { requestOtp, verifyOtp } = useAuth();
  const params = useLocalSearchParams<{ phone: string; resendIn?: string; devCode?: string }>();
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState(params.devCode || '');
  const [wait, setWait] = useState(Number(params.resendIn ?? 60));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function verify(value = code) {
    if (value.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await verifyOtp(params.phone, value);
      // The layout's guards move the user on to role selection or home.
    } catch (e) {
      setError(t(errorKey(e)));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    try {
      const r = await requestOtp(params.phone);
      setWait(r.resendIn);
      setDevCode(r.devCode ?? '');
    } catch (e) {
      setError(t(errorKey(e)));
    }
  }

  return (
    <Screen>
      <Title>{t('otp.title')}</Title>
      <Body muted>{t('otp.hint', { phone: params.phone })}</Body>
      {devCode ? <Body muted>{t('otp.devCode', { code: devCode })}</Body> : null}
      <Field
        label={t('otp.title')}
        value={code}
        onChangeText={(v) => {
          const digits = v.replace(/\D/g, '').slice(0, 6);
          setCode(digits);
          if (digits.length === 6) verify(digits);
        }}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        autoFocus
        maxLength={6}
        style={{ fontSize: 32, letterSpacing: 12, textAlign: 'center' }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title={t('otp.verify')} icon="check-circle" onPress={() => verify()} loading={busy} disabled={code.length !== 6} />
      <Button variant="outline" title={wait > 0 ? t('otp.resendIn', { seconds: wait }) : t('otp.resend')} onPress={resend} disabled={wait > 0} />
      <Button variant="outline" title={t('otp.changeNumber')} onPress={() => router.back()} />
    </Screen>
  );
}
