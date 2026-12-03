import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { ItemPhoto, StationPicker } from '@/components/forms';
import { Body, Button, ErrorText, Label, Screen, Title } from '@/components/ui';
import { api, errorKey } from '@/lib/api';
import { showDialog } from '@/lib/dialog';
import { useAuth } from '@/lib/auth';
import { cacheGet } from '@/lib/db';
import { shortDate } from '@/lib/format';
import { space } from '@/lib/theme';
import type { Report } from '@/lib/types';

function Row({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View>
      <Label>{label}</Label>
      <Body>{value}</Body>
    </View>
  );
}

export default function ReportDetail() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { kind, id } = useLocalSearchParams<{ kind: 'lost' | 'found'; id: string }>();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [choosingStation, setChoosingStation] = useState(false);
  const [stationId, setStationId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setReport((await api<{ report: Report }>(`/${kind}/${id}`)).report);
    } catch (e) {
      // Offline: show the copy from the last refresh of "My reports".
      const cached = (await cacheGet<Report[]>(`reports.${user?.id}`))?.find((r) => r.id === id);
      if (cached) setReport(cached);
      else setError(t(errorKey(e)));
    }
  }, [kind, id, user?.id, t]);

  useEffect(() => {
    // State is set only after the request returns, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function patch(body: object) {
    setBusy(true);
    setError(null);
    try {
      setReport((await api<{ report: Report }>(`/${kind}/${id}`, { method: 'PATCH', body })).report);
      setChoosingStation(false);
    } catch (e) {
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  function confirmClose() {
    showDialog({
      title: t('report.closeTitle'),
      message: t(kind === 'lost' ? 'report.closeLostBody' : 'report.closeFoundBody'),
      icon: 'archive-outline',
      buttons: [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('report.close'), style: 'destructive', onPress: () => patch({ status: 'closed' }) },
      ],
    });
  }

  if (!report) {
    return (
      <Screen>
        {error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator size="large" />}
      </Screen>
    );
  }

  const title = report.category === 'other' && report.categoryOther ? report.categoryOther : t(`categories.${report.category}`);

  return (
    <Screen>
      <Stack.Screen options={{ title: t(`kind.${report.kind}`) }} />
      <Title>{title}</Title>
      <Body muted>{t(`status.${report.status}`)}</Body>
      {report.kind === 'lost' && report.status === 'open' ? (
        <Button
          icon="star-circle"
          title={report.matchCount ? t('match.see', { n: report.matchCount }) : t('match.seeNone')}
          onPress={() => router.push({ pathname: '/matches/[lostId]', params: { lostId: report.id } })}
        />
      ) : null}

      {report.photos.length ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space.sm }}>
          {report.photos.map((p) => <ItemPhoto key={p.id} photo={p} size={160} />)}
        </ScrollView>
      ) : null}

      <Row label={t('form.color')} value={report.color} />
      <Row label={t('form.brand')} value={report.brand} />
      <Row label={t('form.description')} value={report.description} />
      {report.kind === 'lost' ? <Row label={t('form.marks')} value={report.marks} /> : null}
      <Row label={t('form.transport')} value={t(`trip.${report.tripType}`)} />
      <Row label={t('form.route')} value={report.route} />
      <Row label={t('form.plate')} value={report.plate} />
      <Row label={t('report.when')} value={shortDate(report.kind === 'lost' ? report.lostAt : report.foundAt)} />
      {report.location ? <Row label={t('form.location')} value={t('form.locationSet')} /> : null}

      {report.kind === 'found' ? (
        <>
          <Row label={t('found.foundAtStation')} value={report.station?.name} />
          <Row label={t('found.itemNow')} value={report.itemLocation === 'with_finder' ? t('found.iHaveIt') : report.handoverStation?.name} />
          <Row label={t('found.privateNote')} value={report.privateNote} />
        </>
      ) : null}

      {report.kind === 'lost' && report.secretDetail ? (
        <View>
          <Label>{t('lost.secret')}</Label>
          <Pressable accessibilityRole="button" onPress={() => setShowSecret(!showSecret)} style={{ minHeight: 48, justifyContent: 'center' }}>
            <Body>{showSecret ? report.secretDetail : t('report.tapToShow')}</Body>
          </Pressable>
          <Body muted>{t('lost.secretPrivate')}</Body>
        </View>
      ) : null}

      <ErrorText>{error}</ErrorText>

      {report.kind === 'found' && report.status === 'open' && report.itemLocation === 'with_finder' ? (
        choosingStation ? (
          <View style={{ gap: space.sm }}>
            <Label>{t('found.leftAtPoint')}</Label>
            <StationPicker value={stationId} onChange={setStationId} near={report.location} />
            <Button title={t('common.save')} icon="check-circle" disabled={!stationId} loading={busy} onPress={() => patch({ itemLocation: 'handover_point', handoverStationId: stationId })} />
          </View>
        ) : (
          <Button variant="outline" icon="storefront-outline" title={t('found.leftAtPoint')} onPress={() => setChoosingStation(true)} />
        )
      ) : null}

      {report.status === 'open' ? (
        <Button variant="danger" icon="archive-outline" title={t(report.kind === 'lost' ? 'report.closeLost' : 'report.close')} onPress={confirmClose} disabled={busy} />
      ) : null}
      {report.status === 'removed' ? <Body muted>{t('report.removedBody')}</Body> : null}
      {report.status === 'closed' ? (
        <Button variant="outline" icon="restore" title={t('report.reopen')} onPress={() => patch({ status: 'open' })} loading={busy} />
      ) : null}
    </Screen>
  );
}
