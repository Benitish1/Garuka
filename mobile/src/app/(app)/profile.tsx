import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { TRANSPORT_ICONS } from '@/components/transport';
import { Body, Button, ErrorText, Field, Label, Screen, Tile, TrustBadge } from '@/components/ui';
import { currentLanguage, LANGUAGES } from '@/i18n';
import { Chip, ChipRow } from '@/components/forms';
import { errorKey } from '@/lib/api';
import { showDialog } from '@/lib/dialog';
import { useAppearance, type ThemePref } from '@/lib/appearance';
import { useAuth } from '@/lib/auth';
import { space } from '@/lib/theme';

export default function Profile() {
  const { t } = useTranslation();
  const { user, updateUser, chooseLanguage, logout, deleteAccount } = useAuth();
  const { pref, setPref, dataSaver, setDataSaver } = useAppearance();
  const [name, setName] = useState(user?.name ?? '');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete() {
    showDialog({
      title: t('profile.deleteConfirmTitle'),
      message: t('profile.deleteConfirm'),
      icon: 'account-remove-outline',
      buttons: [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('profile.deleteYes'), style: 'destructive', onPress: () => run(deleteAccount) },
      ],
    });
  }

  return (
    <Screen>
      <Field
        label={t('profile.name')}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setSaved(false);
        }}
        placeholder={t('profile.namePlaceholder')}
        onEndEditing={() =>
          name.trim() !== (user.name ?? '') &&
          run(async () => {
            await updateUser('/me', 'PATCH', { name: name.trim() || null });
            setSaved(true);
          })
        }
      />
      {saved ? <Body muted>{t('profile.saved')}</Body> : null}

      <View>
        <Label>{t('profile.phone')}</Label>
        <Body>{user.phone}</Body>
        <Body muted>{t('profile.phonePrivate')}</Body>
      </View>

      <View>
        <Label>{t('profile.role')}</Label>
        <Body>{user.role ? t(`roles.${user.role}`) : '-'}</Body>
      </View>

      {user.role === 'driver' ? (
        <View style={{ gap: space.sm }}>
          <Label>{t('profile.vehicle')}</Label>
          <Tile
            icon={user.vehicle ? TRANSPORT_ICONS[user.vehicle.type] : 'car-info'}
            title={user.vehicle ? user.vehicle.plate : t('profile.addVehicle')}
            subtitle={user.vehicle ? [t(`transport.${user.vehicle.type}`), user.vehicle.company].filter(Boolean).join(' · ') : undefined}
            onPress={() => router.push('/vehicle')}
          />
        </View>
      ) : null}

      {user.role === 'driver' || user.trustScore > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>{t('trust.title')}</Label>
          <TrustBadge count={user.trustScore} />
          <Body muted>{t('trust.hint')}</Body>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>{t('profile.language')}</Label>
        {LANGUAGES.map((l) => (
          <Tile key={l.code} icon="translate" title={l.label} selected={currentLanguage() === l.code} onPress={() => run(() => chooseLanguage(l.code))} />
        ))}
      </View>

      <View style={{ gap: space.sm }}>
        <Label>{t('profile.appearance')}</Label>
        <ChipRow>
          {(['system', 'light', 'dark'] as ThemePref[]).map((m) => (
            <Chip key={m} icon={m === 'system' ? 'cellphone-cog' : m === 'light' ? 'white-balance-sunny' : 'weather-night'} label={t(`profile.theme.${m}`)} selected={pref === m} onPress={() => setPref(m)} />
          ))}
        </ChipRow>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>{t('profile.dataSaver')}</Label>
        <Tile
          icon={dataSaver ? 'signal-cellular-1' : 'signal-cellular-3'}
          title={dataSaver ? t('profile.dataSaverOn') : t('profile.dataSaverOff')}
          subtitle={t('profile.dataSaverHint')}
          selected={dataSaver}
          onPress={() => setDataSaver(!dataSaver)}
        />
      </View>

      <ErrorText>{error}</ErrorText>
      <View style={{ gap: space.sm, marginTop: space.lg }}>
        <Button variant="outline" icon="logout" title={t('profile.logout')} onPress={() => run(logout)} disabled={busy} />
        <Button variant="danger" icon="delete-outline" title={t('profile.delete')} onPress={confirmDelete} disabled={busy} />
      </View>
    </Screen>
  );
}
