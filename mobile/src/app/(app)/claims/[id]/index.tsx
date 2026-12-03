import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Chip, ChipRow, ItemPhoto, RemotePhoto, StationPicker } from '@/components/forms';
import { Body, Button, ErrorText, Field, Label, Screen, Title, TrustBadge } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { useTheme } from '@/lib/appearance';
import { showDialog } from '@/lib/dialog';
import { useReportAbuse } from '@/lib/claims';
import { shortDate } from '@/lib/format';
import { font, radius, space, TAP } from '@/lib/theme';
import type { Claim } from '@/lib/types';

const QUESTION_KEYS = ['lockScreen', 'inside', 'mark', 'name', 'case'] as const;

function Card({ children, tone }: { children: ReactNode; tone?: 'action' | 'success' | 'danger' }) {
  const c = useTheme();
  const border = tone === 'action' ? c.lost : tone === 'success' ? c.success : tone === 'danger' ? c.danger : c.border;
  return <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.md, gap: space.sm, borderWidth: tone ? 2 : 1, borderColor: border }}>{children}</View>;
}

function Line({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View>
      <Label>{label}</Label>
      <Body>{value}</Body>
    </View>
  );
}

/** FR-21 to FR-28: one claim, seen by the owner or by the finder/station staff. */
export default function ClaimScreen() {
  const { t } = useTranslation();
  const th = useTheme();
  const reportAbuse = useReportAbuse();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [claim, setClaim] = useState<Claim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [code, setCode] = useState('');
  const [picking, setPicking] = useState(false);
  const [stationId, setStationId] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      setClaim((await api<{ claim: Claim }>(`/claims/${id}`)).claim);
    } catch (e) {
      setError(t(errorKey(e)));
    }
  }, [id, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function act(path: string, body?: object, method = 'POST') {
    setBusy(true);
    setError(null);
    try {
      setClaim((await api<{ claim: Claim }>(`/claims/${id}${path}`, { method, body: body ?? {} })).claim);
      setText('');
      setPicking(false);
      return true;
    } catch (e) {
      setError(t(errorKey(e)));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!claim) return <Screen>{error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator size="large" />}</Screen>;

  const owner = claim.role === 'owner';
  const lastQ = claim.questions.at(-1);
  const h = claim.handover;
  const approved = claim.status === 'approved';
  const itemTitle = claim.found.category === 'other' && claim.found.categoryOther ? claim.found.categoryOther : t(`categories.${claim.found.category}`);

  const confirm = (title: string, body: string, onOk: () => void) =>
    showDialog({ title, message: body, tone: 'warning', buttons: [{ text: t('common.cancel'), style: 'cancel' }, { text: t('common.continue'), onPress: onOk }] });

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: t(`claim.roleLabel.${claim.role}`),
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel={t('flag.title')} hitSlop={12} onPress={() => reportAbuse('claim', claim.id)} style={{ minWidth: TAP, alignItems: 'flex-end' }}>
              <MaterialCommunityIcons name="flag-outline" size={28} color={th.text} />
            </Pressable>
          ),
        }}
      />
      <Title>{itemTitle}</Title>
      <Body muted>{t(`claim.status.${claim.status}`)}</Body>
      {claim.finderTrust != null ? <TrustBadge count={claim.finderTrust} /> : null}
      <ErrorText>{error}</ErrorText>

      {/* ---------- Final states ---------- */}
      {claim.status === 'returned' ? (
        <Card tone="success">
          <MaterialCommunityIcons name="check-decagram" size={48} color={th.success} />
          <Body>{t(owner ? 'claim.returnedOwner' : 'claim.returnedFinder')}</Body>
        </Card>
      ) : null}
      {claim.status === 'locked' ? <Card tone="danger"><Body>{t('claim.lockedBody')}</Body></Card> : null}
      {claim.status === 'rejected' ? <Card tone="danger"><Body>{t(claim.rejectReason === 'item_returned' ? 'claim.rejectedReturned' : 'claim.rejectedBody')}</Body></Card> : null}
      {claim.status === 'withdrawn' ? <Card><Body>{t('claim.withdrawnBody')}</Body></Card> : null}

      {/* ---------- Verification (pending) ---------- */}
      {claim.status === 'pending' && owner ? (
        <Card tone={claim.needsAction ? 'action' : undefined}>
          {lastQ && !lastQ.answeredAt ? (
            <>
              <Label>{t('claim.questionForYou')}</Label>
              <Text style={{ color: th.text, fontSize: 22, fontWeight: '700' }}>{lastQ.question}</Text>
              <Field label={t('claim.yourAnswer')} value={text} onChangeText={setText} />
              <Button title={t('claim.sendAnswer')} icon="send" onPress={() => act('/answer', { answer: text })} disabled={!text.trim()} loading={busy} />
            </>
          ) : (
            <Body>{lastQ && !lastQ.verdict ? t('claim.waitingVerdict') : t('claim.waitingQuestion')}</Body>
          )}
          <Body muted>{t('claim.attemptsLeft', { n: claim.attemptsLeft })}</Body>
        </Card>
      ) : null}

      {claim.status === 'pending' && !owner ? (
        <Card tone={claim.needsAction ? 'action' : undefined}>
          {claim.needsAction === 'ask_question' ? (
            <>
              <Label>{t('claim.askTitle')}</Label>
              <Body muted>{t('claim.askHint')}</Body>
              <ChipRow>
                {QUESTION_KEYS.map((k) => <Chip key={k} label={t(`claim.q.${k}`)} onPress={() => setText(t(`claim.q.${k}`))} />)}
              </ChipRow>
              <Field label={t('claim.question')} value={text} onChangeText={setText} multiline />
              <Button title={t('claim.sendQuestion')} icon="send" onPress={() => act('/questions', { question: text })} disabled={text.trim().length < 3} loading={busy} />
            </>
          ) : null}
          {claim.needsAction === 'check_answer' && lastQ ? (
            <>
              <Label>{lastQ.question}</Label>
              <Text style={{ color: th.text, fontSize: 22, fontWeight: '700' }}>“{lastQ.answer}”</Text>
              <Body muted>{t('claim.checkHint')}</Body>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <View style={{ flex: 1 }}><Button variant="danger" icon="close" title={t('claim.wrong')} onPress={() => act('/verify', { verdict: 'incorrect' })} loading={busy} /></View>
                <View style={{ flex: 1 }}><Button icon="check" title={t('claim.right')} onPress={() => confirm(t('claim.approveTitle'), t('claim.approveBody'), () => act('/verify', { verdict: 'correct' }))} loading={busy} /></View>
              </View>
            </>
          ) : null}
          {!claim.needsAction ? <Body>{t('claim.waitingAnswer')}</Body> : null}
          <Body muted>{t('claim.attemptsLeft', { n: claim.attemptsLeft })}</Body>
        </Card>
      ) : null}

      {/* ---------- Handover (approved) ---------- */}
      {approved && owner && h?.code ? (
        <Card tone="success">
          <Label>{t('claim.codeTitle')}</Label>
          <Text accessibilityLabel={h.code.split('').join(' ')} style={{ color: th.text, fontSize: 44, fontWeight: '800', letterSpacing: 8, textAlign: 'center' }}>{h.code}</Text>
          <Body muted>{t('claim.codeHint')}</Body>
        </Card>
      ) : null}

      {approved && h ? (
        <Card tone={claim.needsAction === 'choose_handover' || claim.needsAction === 'accept_handover' ? 'action' : undefined}>
          <Label>{t('claim.handoverTitle')}</Label>
          {h.station ? (
            <>
              <Text style={{ color: th.text, fontSize: font.body, fontWeight: '700' }}>{h.station.name}</Text>
              {h.station.hours ? <Body muted>{h.station.hours}</Body> : null}
              {h.station.contact ? <Body muted>{h.station.contact}</Body> : null}
              {h.note ? <Body>{h.note}</Body> : null}
              <Body muted>{h.accepted ? t('claim.handoverAgreed') : h.proposedByMe ? t('claim.handoverWaiting') : t('claim.handoverProposed')}</Body>
              {!h.accepted && !h.proposedByMe ? <Button icon="check" title={t('claim.acceptPlace')} onPress={() => act('/handover/accept')} loading={busy} /> : null}
            </>
          ) : (
            <Body>{t('claim.handoverNone')}</Body>
          )}
          {claim.found.itemLocation === 'with_finder' ? (
            picking ? (
              <>
                <Body muted>{t('claim.safePlaceHint')}</Body>
                <StationPicker value={stationId} onChange={setStationId} near={null} />
                <Field label={`${t('claim.whenWhere')} (${t('common.optional')})`} value={note} onChangeText={setNote} placeholder={t('claim.whenWherePlaceholder')} />
                <Button title={t('claim.proposePlace')} icon="send" disabled={!stationId} loading={busy} onPress={() => act('/handover', { stationId, note }, 'PUT')} />
              </>
            ) : (
              <Button variant="outline" icon="map-marker-radius" title={h.station ? t('claim.changePlace') : t('claim.choosePlace')} onPress={() => setPicking(true)} />
            )
          ) : null}
        </Card>
      ) : null}

      {approved ? (
        <Button variant="outline" icon="message-text-outline" title={t('claim.chat')} onPress={() => router.push({ pathname: '/claims/[id]/chat', params: { id: claim.id } })} />
      ) : null}

      {approved && claim.phone.available ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Body>{t('claim.sharePhone')}</Body>
              <Body muted>{t('claim.sharePhoneHint')}</Body>
            </View>
            <Switch value={claim.phone.iShare} onValueChange={(v) => void act('/share-phone', { share: v })} accessibilityLabel={t('claim.sharePhone')} />
          </View>
          {claim.phone.otherPhone ? (
            <Button icon="phone" title={t('claim.call', { phone: claim.phone.otherPhone })} onPress={() => Linking.openURL(`tel:${claim.phone.otherPhone}`)} />
          ) : (
            <Body muted>{claim.phone.otherShares ? t('claim.otherSharesWaitingYou') : t('claim.otherNotSharing')}</Body>
          )}
        </Card>
      ) : null}

      {approved && owner ? (
        <Button icon="check-decagram" title={t('claim.received')} loading={busy} onPress={() => confirm(t('claim.receivedTitle'), t('claim.receivedBody'), () => act('/confirm-handover'))} />
      ) : null}

      {approved && !owner ? (
        <Card>
          <Label>{t('claim.enterCode')}</Label>
          <Body muted>{t('claim.enterCodeHint')}</Body>
          <Field label={t('claim.enterCode')} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6} style={{ fontSize: 28, letterSpacing: 8, textAlign: 'center' }} />
          <Button icon="handshake" title={t('claim.confirmHandover')} disabled={code.length !== 6} loading={busy} onPress={() => act('/confirm-handover', { code })} />
        </Card>
      ) : null}

      {/* ---------- The two descriptions ---------- */}
      {!owner ? (
        <Card>
          <Label>{t('claim.ownerSays')}</Label>
          {claim.lost.secretDetail ? (
            <View style={{ backgroundColor: th.bg, borderRadius: radius.md, padding: space.sm }}>
              <Label>{t('lost.secret')}</Label>
              <Body>{claim.lost.secretDetail}</Body>
              <Body muted>{t('claim.secretCompare')}</Body>
            </View>
          ) : null}
          <Line label={t('form.color')} value={claim.lost.color} />
          <Line label={t('form.brand')} value={claim.lost.brand} />
          <Line label={t('form.description')} value={claim.lost.description} />
          <Line label={t('form.marks')} value={claim.lost.marks} />
          <Line label={t('form.route')} value={`${t(`trip.${claim.lost.tripType}`)} · ${claim.lost.route}`} />
          <Line label={t('report.when')} value={shortDate(claim.lost.lostAt)} />
          {claim.lost.photos.length ? (
            <ScrollView horizontal contentContainerStyle={{ gap: space.sm }}>
              {claim.lost.photos.map((p) => <RemotePhoto key={p.id} path={p.thumbUrl} size={96} />)}
            </ScrollView>
          ) : null}
          {claim.found.privateNote ? <Line label={t('found.privateNote')} value={claim.found.privateNote} /> : null}
        </Card>
      ) : null}

      {owner && (approved || claim.status === 'returned') ? (
        <Card>
          <Label>{t('claim.itemDetails')}</Label>
          {claim.found.photos?.length ? (
            <ScrollView horizontal contentContainerStyle={{ gap: space.sm }}>
              {claim.found.photos.map((p) => <ItemPhoto key={p.id} photo={p} size={140} />)}
            </ScrollView>
          ) : null}
          <Line label={t('form.color')} value={claim.found.color} />
          <Line label={t('form.brand')} value={claim.found.brand} />
          <Line label={t('form.description')} value={claim.found.description} />
        </Card>
      ) : null}

      {owner && (claim.status === 'pending' || approved) ? (
        <Button variant="danger" icon="close" title={t('claim.withdraw')} onPress={() => confirm(t('claim.withdrawTitle'), t('claim.withdrawBody'), () => act('/withdraw'))} disabled={busy} />
      ) : null}
      {!owner && claim.status === 'pending' ? (
        <Button variant="danger" icon="close" title={t('claim.reject')} onPress={() => confirm(t('claim.rejectTitle'), t('claim.rejectBody'), () => act('/reject'))} disabled={busy} />
      ) : null}
    </Screen>
  );
}
