import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { TRANSPORT_ICONS } from '@/components/transport';
import { Body, Button, ErrorText, Field, Label, Screen, Tile } from '@/components/ui';
import { errorKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { space } from '@/lib/theme';
import { VEHICLE_TYPES, type TransportType } from '@/lib/types';

export default function VehicleScreen() {
  const { t } = useTranslation();
  const { user, updateUser } = useAuth();
  const [plate, setPlate] = useState(user?.vehicle?.plate ?? '');
  const [type, setType] = useState<TransportType | null>(user?.vehicle?.type ?? null);
  const [company, setCompany] = useState(user?.vehicle?.company ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!type) return;
    setBusy(true);
    setError(null);
    try {
      await updateUser('/me/vehicle', 'PUT', { plate, type, company: company.trim() || null });
      router.back();
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Body muted>{t('vehicle.hint')}</Body>
      <Field label={t('vehicle.plate')} value={plate} onChangeText={setPlate} placeholder={t('vehicle.platePlaceholder')} autoCapitalize="characters" autoCorrect={false} />
      <View style={{ gap: space.sm }}>
        <Label>{t('vehicle.type')}</Label>
        {VEHICLE_TYPES.map((vt) => (
          <Tile key={vt} icon={TRANSPORT_ICONS[vt]} title={t(`transport.${vt}`)} selected={type === vt} onPress={() => setType(vt)} />
        ))}
      </View>
      <Field label={`${t('vehicle.company')} (${t('common.optional')})`} value={company} onChangeText={setCompany} placeholder={t('vehicle.companyPlaceholder')} />
      <ErrorText>{error}</ErrorText>
      <Button title={t('common.save')} icon="check-circle" onPress={save} loading={busy} disabled={plate.trim().length < 2 || !type} />
    </Screen>
  );
}
