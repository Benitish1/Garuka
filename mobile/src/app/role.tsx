import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorText, Screen, Tile, Title } from '@/components/ui';
import { errorKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function RoleSelect() {
  const { t } = useTranslation();
  const { updateUser } = useAuth();
  const [error, setError] = useState<string | null>(null);

  async function choose(role: 'passenger' | 'driver') {
    setError(null);
    try {
      await updateUser('/me/role', 'PUT', { role });
      // Guards in the layout now show the home screen; drivers are prompted there for vehicle details.
    } catch (e) {
      setError(t(errorKey(e)));
    }
  }

  return (
    <Screen>
      <Title>{t('role.title')}</Title>
      <Tile icon="account" title={t('role.passenger')} subtitle={t('role.passengerHint')} onPress={() => choose('passenger')} />
      <Tile icon="steering" title={t('role.driver')} subtitle={t('role.driverHint')} onPress={() => choose('driver')} />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
