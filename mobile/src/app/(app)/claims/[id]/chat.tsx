import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body } from '@/components/ui';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { useReportAbuse } from '@/lib/claims';
import { shortDate } from '@/lib/format';
import { font, radius, space, TAP } from '@/lib/theme';
import type { ChatMessage } from '@/lib/types';

const POLL_MS = 5000;

/** FR-26: chat without sharing phone numbers. Refreshes every few seconds while open. */
export default function Chat() {
  const { t } = useTranslation();
  const c = useTheme();
  const reportAbuse = useReportAbuse();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const lastAt = useRef<string | null>(null);

  const poll = useCallback(async () => {
    const after = lastAt.current ? `?after=${encodeURIComponent(lastAt.current)}` : '';
    try {
      const r = await api<{ messages: ChatMessage[] }>(`/claims/${id}/messages${after}`);
      if (r.messages.length) {
        lastAt.current = r.messages.at(-1)!.createdAt;
        setMessages((m) => {
          const seen = new Set(m.map((x) => x.id));
          return [...m, ...r.messages.filter((x) => !seen.has(x.id))];
        });
      }
    } catch {
      // Offline: try again on the next tick.
    }
  }, [id]);

  useEffect(() => {
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => clearInterval(timer);
  }, [poll]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const r = await api<{ message: ChatMessage }>(`/claims/${id}/messages`, { method: 'POST', body: { body } });
      setText('');
      setMessages((m) => [...m, r.message]);
      lastAt.current = r.message.createdAt;
    } catch {
      // Keep the text so the user can try again.
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
        <FlatList
          data={[...messages].reverse()}
          inverted
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: space.md, gap: space.sm }}
          ListEmptyComponent={<View style={{ transform: [{ scaleY: -1 }] }}><Body muted center>{t('chat.empty')}</Body></View>}
          renderItem={({ item }) => {
            const mine = item.from === 'me';
            return (
              <Pressable
                onLongPress={mine ? undefined : () => reportAbuse('message', item.id)}
                accessibilityHint={mine ? undefined : t('chat.longPressReport')}
                style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%', backgroundColor: mine ? c.primary : c.surface, borderRadius: radius.lg, padding: space.sm }}
              >
                {!mine ? <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '700' }}>{t(`chat.from.${item.from}`)}</Text> : null}
                <Text style={{ color: mine ? c.onPrimary : c.text, fontSize: font.body }}>{item.body}</Text>
                <Text style={{ color: mine ? c.onPrimary : c.textMuted, fontSize: 12, opacity: 0.8 }}>{shortDate(item.createdAt)}</Text>
              </Pressable>
            );
          }}
        />
        <Body muted center>{t('chat.privacy')}</Body>
        <View style={{ flexDirection: 'row', gap: space.sm, padding: space.sm, alignItems: 'flex-end' }}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={t('chat.placeholder')}
            placeholderTextColor={c.textMuted}
            accessibilityLabel={t('chat.placeholder')}
            multiline
            maxLength={1000}
            style={{ flex: 1, minHeight: TAP, maxHeight: 120, borderWidth: 1.5, borderColor: c.border, borderRadius: radius.md, paddingHorizontal: space.md, paddingTop: 14, color: c.text, backgroundColor: c.surface, fontSize: font.body }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('chat.send')}
            onPress={send}
            disabled={sending || !text.trim()}
            style={{ width: TAP, height: TAP, borderRadius: TAP / 2, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', opacity: sending || !text.trim() ? 0.5 : 1 }}
          >
            <MaterialCommunityIcons name="send" size={26} color={c.onPrimary} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
