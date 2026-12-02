import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { Body, Screen, Title } from '@/components/ui';
import { photoSource } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { useClaims } from '@/lib/claims';
import { font, radius, space } from '@/lib/theme';
import type { ClaimSummary } from '@/lib/types';

function ClaimRow({ c }: { c: ClaimSummary }) {
  const { t } = useTranslation();
  const th = useTheme();
  const title = c.category === 'other' && c.categoryOther ? c.categoryOther : t(`categories.${c.category}`);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/claims/[id]', params: { id: c.id } })}
      style={({ pressed }) => ({
        flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.sm, borderRadius: radius.lg, backgroundColor: th.surface,
        borderLeftWidth: 6, borderLeftColor: c.needsAction ? th.lost : th.border, opacity: pressed ? 0.85 : 1,
      })}
    >
      {c.thumb ? (
        <Image source={photoSource(c.thumb)} style={{ width: 56, height: 56, borderRadius: radius.md }} accessibilityIgnoresInvertColors />
      ) : (
        <MaterialCommunityIcons name={CATEGORY_ICONS[c.category as Category] ?? 'help-box'} size={40} color={th.primary} style={{ width: 56, textAlign: 'center' }} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: th.textMuted, fontSize: 13, fontWeight: '800', textTransform: 'uppercase' }}>{t(`claim.roleLabel.${c.role}`)}</Text>
        <Text style={{ color: th.text, fontSize: font.body, fontWeight: '700' }}>{title}</Text>
        <Text style={{ color: th.textMuted, fontSize: font.small }}>{t(`claim.status.${c.status}`)}</Text>
        {c.needsAction ? <Text style={{ color: th.lost, fontSize: font.small, fontWeight: '800' }}>{t(`claim.action.${c.needsAction}`)}</Text> : null}
      </View>
      <MaterialCommunityIcons name="chevron-right" size={24} color={th.textMuted} />
    </Pressable>
  );
}

export default function ClaimsList() {
  const { t } = useTranslation();
  const { claims } = useClaims();
  return (
    <Screen>
      <Title>{t('claim.listTitle')}</Title>
      {!claims ? <ActivityIndicator size="large" /> : null}
      {claims?.length === 0 ? <Body muted>{t('claim.none')}</Body> : null}
      {claims?.map((c) => <ClaimRow key={c.id} c={c} />)}
    </Screen>
  );
}
