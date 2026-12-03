import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Chip, ChipRow, useStations } from '@/components/forms';
import { Body, Screen } from '@/components/ui';
import { useTheme } from '@/lib/appearance';
import { font, radius, space, TAP } from '@/lib/theme';
import type { GeoPoint, Station } from '@/lib/types';

const KIND_ICON = { station: 'bus-stop', partner_shop: 'storefront-outline', police_post: 'police-badge-outline' } as const;
const KIGALI: GeoPoint = { lat: -1.9441, lng: 30.0619 };

/**
 * All handover points on an OpenStreetMap map (SRS 7.1). Station data goes in as JSON and names are
 * set with textContent, so a station name can never inject script into the page.
 */
function mapHtml(stations: Station[], center: GeoPoint) {
  const data = JSON.stringify(stations.map((s) => ({ n: s.name, h: s.hours ?? '', lat: s.lat, lng: s.lng }))).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0}</style></head><body><div id="m"></div><script>
var map=L.map('m').setView([${center.lat},${center.lng}],13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var pts=${data};var b=[];
pts.forEach(function(p){var d=document.createElement('div');var s=document.createElement('strong');s.textContent=p.n;d.appendChild(s);
if(p.h){d.appendChild(document.createElement('br'));d.appendChild(document.createTextNode(p.h));}
L.marker([p.lat,p.lng]).addTo(map).bindPopup(d);b.push([p.lat,p.lng]);});
if(b.length>1)map.fitBounds(b,{padding:[30,30],maxZoom:15});else if(b.length)map.setView(b[0],15);
</script></body></html>`;
}

function openDirections(s: Station) {
  const label = encodeURIComponent(s.name);
  const url = Platform.OS === 'ios' ? `maps:?q=${label}&ll=${s.lat},${s.lng}` : `geo:${s.lat},${s.lng}?q=${s.lat},${s.lng}(${label})`;
  Linking.openURL(url).catch(() => Linking.openURL(`https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=17/${s.lat}/${s.lng}`));
}

function StationRow({ s }: { s: Station }) {
  const { t } = useTranslation();
  const c = useTheme();
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.md, gap: space.xs }}>
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
        <MaterialCommunityIcons name={KIND_ICON[s.kind as keyof typeof KIND_ICON] ?? 'map-marker'} size={28} color={c.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: font.body, fontWeight: '700' }}>{s.name}</Text>
          <Text style={{ color: c.textMuted, fontSize: font.small }}>
            {[t(`stations.kind.${s.kind}`), s.distanceM != null ? t('form.kmAway', { km: (s.distanceM / 1000).toFixed(1) }) : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>
      {s.hours ? <Body muted>{`${t('stations.hours')}: ${s.hours}`}</Body> : null}
      <View style={{ flexDirection: 'row', gap: space.lg }}>
        <Pressable accessibilityRole="link" onPress={() => openDirections(s)} hitSlop={8} style={{ minHeight: TAP, flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <MaterialCommunityIcons name="directions" size={22} color={c.primary} />
          <Text style={{ color: c.primary, fontSize: font.small, fontWeight: '700' }}>{t('stations.directions')}</Text>
        </Pressable>
        {s.contact ? (
          <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`tel:${s.contact!.replace(/[^\d+]/g, '')}`)} hitSlop={8} style={{ minHeight: TAP, flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <MaterialCommunityIcons name="phone" size={22} color={c.primary} />
            <Text style={{ color: c.primary, fontSize: font.small, fontWeight: '700' }}>{s.contact}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** Screen 11: handover points, as a list (nearest first) or on a map. */
export default function HandoverPoints() {
  const { t } = useTranslation();
  const [near, setNear] = useState<GeoPoint | null>(null);
  const [view, setView] = useState<'list' | 'map'>('list');
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const stations = useStations(near);

  async function nearMe() {
    setLocating(true);
    setLocError(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return setLocError(t('form.locationDenied'));
      const pos = (await Location.getLastKnownPositionAsync({ maxAge: 300_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      setNear({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      setLocError(t('form.locationFailed'));
    } finally {
      setLocating(false);
    }
  }

  return (
    <Screen scroll={view === 'list'}>
      <Body muted>{t('stations.hint')}</Body>
      <ChipRow>
        <Chip icon="format-list-bulleted" label={t('stations.list')} selected={view === 'list'} onPress={() => setView('list')} />
        <Chip icon="map" label={t('stations.map')} selected={view === 'map'} onPress={() => setView('map')} />
        <Chip icon="crosshairs-gps" label={locating ? t('common.loading') : t('stations.nearMe')} selected={!!near} onPress={nearMe} />
      </ChipRow>
      {locError ? <Body muted>{locError}</Body> : null}
      {!stations ? <ActivityIndicator size="large" /> : null}
      {stations && !stations.length ? <Body muted>{t('form.noStations')}</Body> : null}
      {stations?.length && view === 'map' ? (
        <View style={{ flex: 1, minHeight: 360, borderRadius: radius.lg, overflow: 'hidden' }}>
          <WebView style={{ flex: 1 }} originWhitelist={['*']} source={{ html: mapHtml(stations, near ?? KIGALI) }} />
        </View>
      ) : null}
      {view === 'list' ? stations?.map((s) => <StationRow key={s.id} s={s} />) : null}
    </Screen>
  );
}
