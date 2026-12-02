import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, Text, View } from 'react-native';
import { photoSource } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { CATEGORY_ICONS, type Category } from '@/lib/catalog';
import { dayDate } from '@/lib/format';
import { font, radius, space } from '@/lib/theme';
import type { Match, PublicFound } from '@/lib/types';

/** A found item as the public sees it, optionally with match strength and reasons. */
export function FoundItemCard({ item, match, onPress }: { item: PublicFound; match?: Match; onPress?: () => void }) {
  const { t } = useTranslation();
  const c = useTheme();
  const title = item.category === 'other' && item.categoryOther ? item.categoryOther : t(`categories.${item.category}`);
  const thumb = item.photos[0]?.thumbUrl;
  const strong = match?.level === 'strong';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[match ? t(`match.${match.level}`) : null, title, item.route, dayDate(item.foundOn)].filter(Boolean).join('. ')}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, padding: space.sm, borderRadius: radius.lg, backgroundColor: c.surface, opacity: pressed ? 0.85 : 1 })}
    >
      {thumb ? (
        <Image source={photoSource(thumb)} style={{ width: 80, height: 80, borderRadius: radius.md }} accessibilityIgnoresInvertColors />
      ) : (
        <View style={{ width: 80, height: 80, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
          <MaterialCommunityIcons name={item.photosHidden ? 'eye-off-outline' : (CATEGORY_ICONS[item.category as Category] ?? 'help-box')} size={36} color={c.primary} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        {match ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <MaterialCommunityIcons name={strong ? 'star-circle' : 'star-half-full'} size={18} color={strong ? c.success : c.lost} />
            <Text style={{ color: strong ? c.success : c.lost, fontSize: font.small, fontWeight: '800' }}>{t(`match.${match.level}`)} · {match.score}%</Text>
          </View>
        ) : null}
        <Text style={{ color: c.text, fontSize: font.body, fontWeight: '700' }} numberOfLines={1}>{title}</Text>
        <Text style={{ color: c.textMuted, fontSize: font.small }} numberOfLines={1}>{t(`trip.${item.tripType}`)} · {item.route}</Text>
        <Text style={{ color: c.textMuted, fontSize: font.small }}>{t('browse.foundOn', { date: dayDate(item.foundOn) })}</Text>
        {match?.reasons.length ? (
          <Text style={{ color: c.text, fontSize: font.small }} numberOfLines={2}>{match.reasons.map((r) => t(`match.reason.${r}`)).join(' · ')}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}
