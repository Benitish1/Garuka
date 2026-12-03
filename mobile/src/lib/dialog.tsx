import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useState, type ComponentProps } from 'react';
import { Animated, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTheme } from './appearance';
import { font, radius, space, TAP } from './theme';

/**
 * Styled pop-ups that follow the app's theme (light/dark), replacing the plain system Alert.
 * Call `showDialog` from anywhere, even outside a component, the same way Alert.alert was used.
 */

type Icon = ComponentProps<typeof MaterialCommunityIcons>['name'];
export type DialogTone = 'info' | 'success' | 'warning' | 'danger';

export interface DialogButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

export interface DialogOptions {
  title: string;
  message?: string;
  buttons?: DialogButton[];
  tone?: DialogTone;
  icon?: Icon;
}

const TONE_ICON: Record<DialogTone, Icon> = {
  info: 'information-outline',
  success: 'check-circle-outline',
  warning: 'alert-outline',
  danger: 'alert-octagon-outline',
};

let show: ((o: DialogOptions) => void) | null = null;
const waiting: DialogOptions[] = [];

export function showDialog(o: DialogOptions) {
  if (show) show(o);
  else waiting.push(o);
}

export function DialogHost() {
  const c = useTheme();
  // Dialogs asked for before this mounted are shown first.
  const [queue, setQueue] = useState<DialogOptions[]>(() => waiting.splice(0));
  const [fade] = useState(() => new Animated.Value(0));
  const current = queue[0];

  useEffect(() => {
    show = (o) => setQueue((q) => [...q, o]);
    return () => {
      show = null;
    };
  }, []);

  useEffect(() => {
    if (current) {
      fade.setValue(0);
      Animated.spring(fade, { toValue: 1, useNativeDriver: true, friction: 8, tension: 90 }).start();
    }
  }, [current, fade]);

  if (!current) return null;

  const buttons = current.buttons?.length ? current.buttons : [{ text: 'OK' }];
  const hasDanger = buttons.some((b) => b.style === 'destructive');
  const tone: DialogTone = current.tone ?? (hasDanger ? 'danger' : 'info');
  const toneColor = { info: c.primary, success: c.success, warning: c.lost, danger: c.danger }[tone];
  const cancel = buttons.find((b) => b.style === 'cancel');
  // The main action goes first (top), cancel last, like a bottom sheet.
  const ordered = [...buttons.filter((b) => b.style !== 'cancel'), ...(cancel ? [cancel] : [])];

  const close = (b?: DialogButton) => {
    setQueue((q) => q.slice(1));
    b?.onPress?.();
  };

  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={() => close(cancel)}>
      <View style={{ flex: 1, justifyContent: 'center', padding: space.lg }}>
        <Pressable
          style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.55)' }}
          onPress={() => cancel && close(cancel)}
          accessibilityLabel={cancel?.text}
        />
        <Animated.View
          accessibilityViewIsModal
          style={{
            backgroundColor: c.bg,
            borderRadius: radius.lg + 4,
            padding: space.lg,
            gap: space.md,
            maxHeight: '85%',
            borderWidth: 1,
            borderColor: c.border,
            shadowColor: '#000',
            shadowOpacity: 0.3,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 12 },
            elevation: 16,
            opacity: fade,
            transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }],
          }}
        >
          <View style={{ alignItems: 'center', gap: space.sm }}>
            <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: toneColor }}>
              <MaterialCommunityIcons name={current.icon ?? TONE_ICON[tone]} size={34} color={toneColor} />
            </View>
            <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>{current.title}</Text>
          </View>
          {current.message ? (
            <ScrollView style={{ flexGrow: 0 }}>
              <Text style={{ color: c.textMuted, fontSize: font.body, lineHeight: 26, textAlign: 'center' }}>{current.message}</Text>
            </ScrollView>
          ) : null}
          <View style={{ gap: space.sm, marginTop: space.xs }}>
            {ordered.map((b, i) => {
              const main = b.style !== 'cancel' && i === 0;
              const danger = b.style === 'destructive';
              const bg = danger && main ? c.danger : main ? c.primary : 'transparent';
              const fg = danger && main ? c.bg : main ? c.onPrimary : danger ? c.danger : c.text;
              return (
                <Pressable
                  key={`${b.text}-${i}`}
                  accessibilityRole="button"
                  onPress={() => close(b)}
                  style={({ pressed }) => ({
                    minHeight: TAP,
                    borderRadius: radius.md,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingHorizontal: space.md,
                    backgroundColor: bg,
                    borderWidth: main ? 0 : 1.5,
                    borderColor: danger ? c.danger : c.border,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text style={{ color: fg, fontSize: font.button, fontWeight: '700' }}>{b.text}</Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}
