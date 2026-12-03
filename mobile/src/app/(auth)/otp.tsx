import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { Body, Button, ErrorText, Field, Screen, Title } from '@/components/ui';
import { ApiError, errorKey } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { useAuth, type AuthMode } from '@/lib/auth';
import { showDialog } from '@/lib/dialog';
import { radius, space } from '@/lib/theme';

export default function Otp() {
  const { t } = useTranslation();
  const { requestOtp, verifyOtp } = useAuth();
  const c = useTheme();
  const params = useLocalSearchParams<{ phone: string; mode?: AuthMode; name?: string; resendIn?: string; devCode?: string }>();
  // Set when "Log in" was used with a number that has no account yet: ask for a name and create it.
  const [noAccount, setNoAccount] = useState(false);
  const [name, setName] = useState(params.name ?? '');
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

  async function verify(value = code, mode: AuthMode = params.mode === 'login' ? 'login' : 'signup') {
    if (value.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { existed } = await verifyOtp(params.phone, value, { mode, name });
      if (existed) showDialog({ title: t('otp.existedTitle'), message: t('otp.existedBody'), tone: 'success', icon: 'account-check' });
      // The layout's guards move the user on to role selection or home.
    } catch (e) {
      if (e instanceof ApiError && e.code === 'no_account') {
        setNoAccount(true); // keep the code: it is still valid for creating the account
      } else {
        setError(t(errorKey(e)));
        setCode('');
      }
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
      {devCode ? (
        // Only on a test server without real SMS. A real server never sends the code to the app.
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.md, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.lost }}>
          <MaterialCommunityIcons name="flask-outline" size={24} color={c.lost} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.lost, fontSize: 14, fontWeight: '800' }}>{t('otp.devOnly')}</Text>
            <Text style={{ color: c.text, fontSize: 18 }}>{t('otp.devCode', { code: devCode })}</Text>
          </View>
        </View>
      ) : null}
      {noAccount ? (
        <View style={{ gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: c.surface, borderLeftWidth: 6, borderLeftColor: c.primary }}>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{t('otp.noAccountTitle')}</Text>
          <Body muted>{t('otp.noAccountBody')}</Body>
          <Field label={t('profile.name')} value={name} onChangeText={setName} placeholder={t('profile.namePlaceholder')} autoComplete="name" />
          <Button title={t('welcome.signup')} icon="account-plus" loading={busy} disabled={name.trim().length < 2} onPress={() => verify(code, 'signup')} />
        </View>
      ) : null}
      <Field
        label={t('otp.title')}
        value={code}
        onChangeText={(v) => {
          const digits = v.replace(/\D/g, '').slice(0, 6);
          setCode(digits);
          setNoAccount(false);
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
