import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/lib/appearance';
import { font, radius, space, TAP } from '@/lib/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const c = useTheme();
  const body = <View style={{ padding: space.lg, gap: space.md, flexGrow: 1 }}>{children}</View>;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {scroll ? <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">{body}</ScrollView> : body}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text accessibilityRole="header" style={{ color: c.text, fontSize: font.title, fontWeight: '700' }}>{children}</Text>;
}

export function Body({ children, muted, center }: { children: ReactNode; muted?: boolean; center?: boolean }) {
  const c = useTheme();
  return <Text style={{ color: muted ? c.textMuted : c.text, fontSize: font.body, lineHeight: 26, textAlign: center ? 'center' : 'left' }}>{children}</Text>;
}

export function Label({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={{ color: c.textMuted, fontSize: font.small, fontWeight: '600', marginBottom: space.xs }}>{children}</Text>;
}

type Variant = 'primary' | 'lost' | 'outline' | 'danger';

export function Button({ title, onPress, icon, variant = 'primary', loading, disabled }: {
  title: string; onPress: () => void; icon?: IconName; variant?: Variant; loading?: boolean; disabled?: boolean;
}) {
  const c = useTheme();
  const bg = { primary: c.primary, lost: c.lost, outline: 'transparent', danger: 'transparent' }[variant];
  const fg = { primary: c.onPrimary, lost: c.onLost, outline: c.text, danger: c.danger }[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: variant === 'danger' ? c.danger : c.border, borderWidth: variant === 'outline' || variant === 'danger' ? 1.5 : 0, opacity: off ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <MaterialCommunityIcons name={icon} size={24} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: font.button, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

/** Large icon tile: home actions, role and vehicle-type choices. Icon-led for low-literacy users. */
export function Tile({ title, subtitle, icon, onPress, selected, color, big }: {
  title: string; subtitle?: string; icon: IconName; onPress: () => void; selected?: boolean; color?: string; big?: boolean;
}) {
  const c = useTheme();
  const tint = color ?? c.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        { minHeight: big ? 140 : 88, backgroundColor: big ? tint : c.surface, borderColor: selected ? tint : c.border, borderWidth: selected ? 3 : 1, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <MaterialCommunityIcons name={icon} size={big ? 56 : 36} color={big ? (color ? c.onLost : c.onPrimary) : tint} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: big ? (color ? c.onLost : c.onPrimary) : c.text, fontSize: big ? 24 : font.body, fontWeight: '700' }}>{title}</Text>
        {subtitle ? <Text style={{ color: big ? (color ? c.onLost : c.onPrimary) : c.textMuted, fontSize: font.small, marginTop: 2 }}>{subtitle}</Text> : null}
      </View>
      {selected ? <MaterialCommunityIcons name="check-circle" size={28} color={tint} /> : null}
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const c = useTheme();
  return (
    <View>
      <Label>{label}</Label>
      <TextInput
        placeholderTextColor={c.textMuted}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }, props.style]}
      />
    </View>
  );
}

/** FR-37: a finder's confirmed returns, shown as a badge. */
export function TrustBadge({ count }: { count: number }) {
  const { t } = useTranslation();
  const c = useTheme();
  const trusted = count > 0;
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', alignSelf: 'flex-start', paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: trusted ? c.success : c.border }}>
      <MaterialCommunityIcons name={trusted ? 'shield-check' : 'shield-outline'} size={22} color={trusted ? c.success : c.textMuted} />
      <Text style={{ color: c.text, fontSize: font.small, fontWeight: '700' }}>
        {trusted ? t('trust.badge', { n: count }) : t('trust.new')}
      </Text>
    </View>
  );
}

export function ErrorText({ children }: { children?: string | null }) {
  const c = useTheme();
  if (!children) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
      <MaterialCommunityIcons name="alert-circle-outline" size={22} color={c.danger} />
      <Text style={{ color: c.danger, fontSize: font.body, flex: 1 }}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: TAP, borderRadius: radius.md, paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  tile: { borderRadius: radius.lg, padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md },
  input: { minHeight: TAP, borderWidth: 1.5, borderRadius: radius.md, paddingHorizontal: space.md, fontSize: font.body },
});
