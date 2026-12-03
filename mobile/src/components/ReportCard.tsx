import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, Text, View } from 'react-native';
import { photoSource } from '@/lib/api';
import { CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { useTheme } from '@/lib/appearance';
import { font, radius, space } from '@/lib/theme';

export type CardStatus = 'pending' | 'sending' | 'failed' | 'open' | 'returned' | 'closed' | 'removed';

const STATUS_ICON = {
  pending: 'cloud-upload-outline',
  sending: 'progress-upload',
  failed: 'alert-circle-outline',
  open: 'magnify',
  returned: 'check-decagram',
  closed: 'archive-outline',
  removed: 'cancel',
} as const;

export function ReportCard({ kind, category, categoryOther, subtitle, status, thumb, localThumb, matchCount, onPress }: {
  kind: 'lost' | 'found';
  category: string;
  categoryOther?: string | null;
  subtitle: string;
  status: CardStatus;
  thumb?: string;
  localThumb?: string;
  matchCount?: number;
  onPress?: () => void;
}) {
  const { t } = useTranslation();
  const c = useTheme();
  const tint = kind === 'lost' ? c.lost : c.primary;
  const statusColor = status === 'failed' || status === 'removed' ? c.danger : status === 'returned' ? c.success : c.textMuted;
  const title = category === 'other' && categoryOther ? categoryOther : t(`categories.${category}`);
  const image = localThumb ? { uri: localThumb } : thumb ? photoSource(thumb) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t(`kind.${kind}`)}: ${title}. ${t(`status.${status}`)}`}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.sm, borderRadius: radius.lg,
        backgroundColor: c.surface, borderLeftWidth: 6, borderLeftColor: tint, opacity: pressed ? 0.85 : 1,
      })}
    >
      {image ? (
        <Image source={image} style={{ width: 64, height: 64, borderRadius: radius.md }} accessibilityIgnoresInvertColors />
      ) : (
        <View style={{ width: 64, height: 64, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
          <MaterialCommunityIcons name={CATEGORY_ICONS[category as Category] ?? 'help-box'} size={36} color={tint} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: tint, fontSize: 13, fontWeight: '800', textTransform: 'uppercase' }}>{t(`kind.${kind}`)}</Text>
        <Text style={{ color: c.text, fontSize: font.body, fontWeight: '700' }} numberOfLines={1}>{title}</Text>
        <Text style={{ color: c.textMuted, fontSize: font.small }} numberOfLines={1}>{subtitle}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <MaterialCommunityIcons name={STATUS_ICON[status]} size={16} color={statusColor} />
          <Text style={{ color: statusColor, fontSize: font.small, fontWeight: '600' }}>{t(`status.${status}`)}</Text>
        </View>
        {matchCount ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <MaterialCommunityIcons name="star-circle" size={16} color={c.success} />
            <Text style={{ color: c.success, fontSize: font.small, fontWeight: '800' }}>{t('match.count', { n: matchCount })}</Text>
          </View>
        ) : null}
      </View>
      {onPress ? <MaterialCommunityIcons name="chevron-right" size={24} color={c.textMuted} /> : null}
    </Pressable>
  );
}
