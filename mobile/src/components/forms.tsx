import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { api, photoSource } from '@/lib/api';
import { CATEGORIES, CATEGORY_ICONS, MAX_PHOTOS, TRIP_ICONS, TRIP_TYPES, type Category, type TripType } from '@/lib/catalog';
import { cacheGet, cacheSet } from '@/lib/db';
import { pickPhoto, takePhoto, type LocalPhoto } from '@/lib/photos';
import { useAppearance, useTheme } from '@/lib/appearance';
import { font, radius, space, TAP } from '@/lib/theme';
import type { GeoPoint, Photo, Station } from '@/lib/types';
import { Body, Button, Label, Tile, type IconName } from './ui';

/** Small selectable pill. */
export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress: () => void; icon?: IconName }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        minHeight: 48, paddingHorizontal: space.md, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: space.xs,
        borderWidth: selected ? 2 : 1, borderColor: selected ? c.primary : c.border, backgroundColor: selected ? c.primary : c.surface,
      }}
    >
      {icon ? <MaterialCommunityIcons name={icon} size={20} color={selected ? c.onPrimary : c.text} /> : null}
      <Text style={{ color: selected ? c.onPrimary : c.text, fontSize: font.small, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;
}

/** Two-column grid of big icon buttons for picking a category (icon-led, NFR-6). */
export function CategoryGrid({ value, onChange }: { value: Category | null; onChange: (c: Category) => void }) {
  const { t } = useTranslation();
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {CATEGORIES.map((cat) => {
        const sel = value === cat;
        return (
          <Pressable
            key={cat}
            accessibilityRole="button"
            accessibilityState={{ selected: sel }}
            onPress={() => onChange(cat)}
            style={{
              width: '48%', minHeight: 96, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: space.xs, padding: space.sm,
              backgroundColor: sel ? c.primary : c.surface, borderWidth: sel ? 3 : 1, borderColor: sel ? c.primary : c.border,
            }}
          >
            <MaterialCommunityIcons name={CATEGORY_ICONS[cat]} size={36} color={sel ? c.onPrimary : c.primary} />
            <Text style={{ color: sel ? c.onPrimary : c.text, fontSize: font.small, fontWeight: '700', textAlign: 'center' }}>{t(`categories.${cat}`)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function TripTypePicker({ value, onChange }: { value: TripType | null; onChange: (t: TripType) => void }) {
  const { t } = useTranslation();
  return (
    <ChipRow>
      {TRIP_TYPES.map((tt) => (
        <Chip key={tt} icon={TRIP_ICONS[tt]} label={t(`trip.${tt}`)} selected={value === tt} onPress={() => onChange(tt)} />
      ))}
    </ChipRow>
  );
}

/** Up to 3 photos: take with the camera or choose from the gallery (FR-6, NFR-3). */
export function PhotoStrip({ photos, onChange, hint }: { photos: LocalPhoto[]; onChange: (p: LocalPhoto[]) => void; hint?: string }) {
  const { t } = useTranslation();
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const add = async (fn: () => Promise<LocalPhoto | null>) => {
    setBusy(true);
    try {
      const p = await fn();
      if (p) onChange([...photos, p]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: space.sm }}>
      <Label>{t('form.photos', { max: MAX_PHOTOS })}</Label>
      {hint ? <Body muted>{hint}</Body> : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {photos.map((p, i) => (
          <View key={p.uri}>
            <Image source={{ uri: p.thumbUri }} style={{ width: 96, height: 96, borderRadius: radius.md }} accessibilityIgnoresInvertColors />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('form.removePhoto')}
              onPress={() => onChange(photos.filter((_, j) => j !== i))}
              hitSlop={8}
              style={{ position: 'absolute', top: 4, right: 4, backgroundColor: c.bg, borderRadius: 14 }}
            >
              <MaterialCommunityIcons name="close-circle" size={28} color={c.danger} />
            </Pressable>
          </View>
        ))}
        {busy ? <ActivityIndicator color={c.primary} style={{ width: 96 }} /> : null}
      </View>
      {photos.length < MAX_PHOTOS ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button variant="outline" icon="camera" title={t('form.takePhoto')} onPress={() => add(takePhoto)} disabled={busy} /></View>
          <View style={{ flex: 1 }}><Button variant="outline" icon="image" title={t('form.gallery')} onPress={() => add(pickPhoto)} disabled={busy} /></View>
        </View>
      ) : null}
    </View>
  );
}

const DAY_OPTIONS = [0, 1, 2, 3, 4, 5, 6];
const TIME_OPTIONS = [
  { key: 'morning', hour: 8 },
  { key: 'midday', hour: 12 },
  { key: 'afternoon', hour: 15 },
  { key: 'evening', hour: 19 },
  { key: 'night', hour: 22 },
] as const;

export interface WhenValue {
  day: number | null;  // days ago
  slot: number | null; // index in TIME_OPTIONS
}

/** The chosen day and time as a Date, never in the future. Null until both are chosen. */
export function whenToDate(w: WhenValue): Date | null {
  if (w.day === null || w.slot === null) return null;
  const date = new Date();
  date.setDate(date.getDate() - w.day);
  date.setHours(TIME_OPTIONS[w.slot].hour, 0, 0, 0);
  // "Today, evening" chosen in the afternoon: use now rather than a time in the future.
  return date.getTime() > Date.now() ? new Date() : date;
}

/** Approximate date and time with big chips instead of a calendar (FR-7: "approximate date and time"). */
export function WhenPicker({ value, onChange }: { value: WhenValue; onChange: (w: WhenValue) => void }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: space.sm }}>
      <Label>{t('form.whichDay')}</Label>
      <ChipRow>
        {DAY_OPTIONS.map((d) => (
          <Chip key={d} label={d === 0 ? t('form.today') : d === 1 ? t('form.yesterday') : t('form.daysAgo', { n: d })} selected={value.day === d} onPress={() => onChange({ ...value, day: d })} />
        ))}
      </ChipRow>
      <Label>{t('form.whatTime')}</Label>
      <ChipRow>
        {TIME_OPTIONS.map((o, i) => (
          <Chip key={o.key} label={t(`form.time.${o.key}`)} selected={value.slot === i} onPress={() => onChange({ ...value, slot: i })} />
        ))}
      </ChipRow>
    </View>
  );
}

const DEFAULT_CENTER: GeoPoint = { lat: -1.9441, lng: 30.0619 }; // Kigali

function mapHtml(center: GeoPoint, marker: GeoPoint | null) {
  // OpenStreetMap tiles through Leaflet (SRS 7.1: OSM-based map). Tap to place the pin.
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0}</style></head><body><div id="m"></div><script>
var map=L.map('m').setView([${center.lat},${center.lng}],${marker ? 16 : 13});
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var mk=${marker ? `L.marker([${marker.lat},${marker.lng}]).addTo(map)` : 'null'};
map.on('click',function(e){if(mk){mk.setLatLng(e.latlng)}else{mk=L.marker(e.latlng).addTo(map)}
window.ReactNativeWebView.postMessage(JSON.stringify({lat:e.latlng.lat,lng:e.latlng.lng}))});
</script></body></html>`;
}

/** FR-8: use current location or pick on a map. Optional. */
export function LocationField({ value, onChange }: { value: GeoPoint | null; onChange: (p: GeoPoint | null) => void }) {
  const { t } = useTranslation();
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [draft, setDraft] = useState<GeoPoint | null>(null);

  async function useCurrent() {
    setBusy(true);
    setError(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setError(t('form.locationDenied'));
        return;
      }
      const pos = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      onChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      setError(t('form.locationFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: space.sm }}>
      <Label>{`${t('form.location')} (${t('common.optional')})`}</Label>
      {value ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <MaterialCommunityIcons name="map-marker-check" size={28} color={c.success} />
          <Body>{t('form.locationSet')}</Body>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={() => onChange(null)} hitSlop={8} style={{ minHeight: TAP, justifyContent: 'center' }}>
            <Text style={{ color: c.danger, fontSize: font.small, fontWeight: '600' }}>{t('form.clear')}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <View style={{ flex: 1 }}><Button variant="outline" icon="crosshairs-gps" title={t('form.useMyLocation')} onPress={useCurrent} loading={busy} /></View>
        <View style={{ flex: 1 }}><Button variant="outline" icon="map-marker-radius" title={t('form.pickOnMap')} onPress={() => { setDraft(value); setMapOpen(true); }} /></View>
      </View>
      {error ? <Body muted>{error}</Body> : null}

      <Modal visible={mapOpen} animationType="slide" onRequestClose={() => setMapOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <View style={{ padding: space.md }}><Body>{t('form.tapMap')}</Body></View>
          <WebView
            style={{ flex: 1 }}
            originWhitelist={['*']}
            source={{ html: mapHtml(value ?? DEFAULT_CENTER, value) }}
            onMessage={(e) => {
              try {
                setDraft(JSON.parse(e.nativeEvent.data));
              } catch {}
            }}
          />
          <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md }}>
            <View style={{ flex: 1 }}><Button variant="outline" title={t('common.cancel')} onPress={() => setMapOpen(false)} /></View>
            <View style={{ flex: 1 }}>
              <Button title={t('form.confirmPlace')} icon="check-circle" disabled={!draft} onPress={() => { onChange(draft); setMapOpen(false); }} />
            </View>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

/** Active handover points, nearest first. Cached so the list also works offline. */
export function useStations(near: GeoPoint | null) {
  const [stations, setStations] = useState<Station[] | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const qs = near ? `?lat=${near.lat}&lng=${near.lng}` : '';
      try {
        const r = await api<{ stations: Station[] }>(`/stations${qs}`);
        await cacheSet('stations', r.stations);
        if (alive) setStations(r.stations);
      } catch {
        if (alive) setStations((await cacheGet<Station[]>('stations')) ?? []);
      }
    })();
    return () => {
      alive = false;
    };
  }, [near?.lat, near?.lng]);
  return stations;
}

export function StationPicker({ value, onChange, near }: { value: string | null; onChange: (id: string) => void; near: GeoPoint | null }) {
  const { t } = useTranslation();
  const stations = useStations(near);
  if (!stations) return <ActivityIndicator />;
  if (!stations.length) return <Body muted>{t('form.noStations')}</Body>;
  return (
    <View style={{ gap: space.sm }}>
      {stations.map((s) => (
        <Tile
          key={s.id}
          icon="storefront-outline"
          title={s.name}
          subtitle={[s.distanceM != null ? t('form.kmAway', { km: (s.distanceM / 1000).toFixed(1) }) : null, s.hours].filter(Boolean).join(' · ') || undefined}
          selected={value === s.id}
          onPress={() => onChange(s.id)}
        />
      ))}
    </View>
  );
}

/**
 * A report photo, full size. In data-saver mode (NFR-5) only the thumbnail loads, with a tap to load the full photo.
 */
export function ItemPhoto({ photo, size }: { photo: Photo; size: number }) {
  const { t } = useTranslation();
  const c = useTheme();
  const { dataSaver } = useAppearance();
  const [full, setFull] = useState(false);
  const showFull = !!photo.url && (!dataSaver || full);
  return (
    <Pressable
      disabled={showFull || !photo.url}
      onPress={() => setFull(true)}
      accessibilityRole={showFull ? 'image' : 'button'}
      accessibilityLabel={showFull ? undefined : t('profile.loadFullPhoto')}
    >
      <RemotePhoto path={showFull ? photo.url! : photo.thumbUrl} size={size} />
      {!showFull && photo.url ? (
        <View style={{ position: 'absolute', right: 6, bottom: 6, backgroundColor: c.surface, borderRadius: 14, padding: 4 }}>
          <MaterialCommunityIcons name="magnify-plus-outline" size={20} color={c.text} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Photo from the API (needs the sign-in token). */
export function RemotePhoto({ path, size = 96 }: { path: string; size?: number }) {
  return <Image source={photoSource(path)} style={{ width: size, height: size, borderRadius: radius.md }} accessibilityIgnoresInvertColors />;
}

/** Step counter and Back / Next buttons for the multi-step forms. */
export function WizardNav({ step, total, onBack, onNext, nextLabel, nextDisabled, loading }: {
  step: number; total: number; onBack: () => void; onNext: () => void; nextLabel: string; nextDisabled?: boolean; loading?: boolean;
}) {
  const { t } = useTranslation();
  const c = useTheme();
  return (
    <View style={{ gap: space.sm, marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: space.xs, justifyContent: 'center' }} accessibilityLabel={t('form.stepOf', { step: step + 1, total })}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={{ width: i === step ? 28 : 10, height: 10, borderRadius: 5, backgroundColor: i <= step ? c.primary : c.border }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {step > 0 ? <View style={{ flex: 1 }}><Button variant="outline" icon="chevron-left" title={t('common.back')} onPress={onBack} /></View> : null}
        <View style={{ flex: 2 }}><Button title={nextLabel} icon={step === total - 1 ? 'send' : 'chevron-right'} onPress={onNext} disabled={nextDisabled} loading={loading} /></View>
      </View>
    </View>
  );
}
