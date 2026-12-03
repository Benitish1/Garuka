import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { CategoryGrid, LocationField, PhotoStrip, StationPicker, TripTypePicker, WhenPicker, whenToDate, WizardNav, type WhenValue } from '@/components/forms';
import { TRANSPORT_ICONS } from '@/components/transport';
import { Body, Field, Label, Screen, Tile, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { PRIVATE_PHOTO_CATEGORIES, type Category, type TripType } from '@/lib/catalog';
import { enqueue } from '@/lib/outbox';
import type { LocalPhoto } from '@/lib/photos';
import { useTheme } from '@/lib/appearance';
import { showDialog } from '@/lib/dialog';
import { space } from '@/lib/theme';
import type { GeoPoint } from '@/lib/types';

const STEPS = 3;

/** FR-11 to FR-13, Flow B: report a found item. Saved to the phone first, so it works offline. */
export default function NewFoundReport() {
  const { t } = useTranslation();
  const c = useTheme();
  const { user } = useAuth();
  const vehicle = user?.role === 'driver' ? user.vehicle : null;
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [category, setCategory] = useState<Category | null>(null);
  const [categoryOther, setCategoryOther] = useState('');
  // Flow B: drivers' vehicle is pre-filled from their profile.
  const [inMyVehicle, setInMyVehicle] = useState(!!vehicle);
  const [tripType, setTripType] = useState<TripType | null>((vehicle?.type as TripType) ?? null);
  const [when, setWhen] = useState<WhenValue>({ day: 0, slot: null });
  const [route, setRoute] = useState('');
  const [plate, setPlate] = useState('');
  const [location, setLocation] = useState<GeoPoint | null>(null);
  // Flow C / FR-14: station staff log items into their own station's inventory.
  const myStation = user?.role === 'staff' ? user.stationId : null;
  const [itemLocation, setItemLocation] = useState<'with_finder' | 'handover_point' | null>(myStation ? 'handover_point' : null);
  const [handoverStationId, setHandoverStationId] = useState<string | null>(myStation);
  const [color, setColor] = useState('');
  const [description, setDescription] = useState('');
  const [privateNote, setPrivateNote] = useState('');

  const canNext = [
    !!category && (category !== 'other' || categoryOther.trim().length > 0),
    !!tripType && !!whenToDate(when) && route.trim().length >= 2,
    itemLocation === 'with_finder' || (itemLocation === 'handover_point' && !!handoverStationId),
  ][step];

  async function submit() {
    if (!user || !category || !tripType || !itemLocation) return;
    setSaving(true);
    try {
      await enqueue(user.id, 'found', {
        clientId: randomUUID(),
        category,
        categoryOther: category === 'other' ? categoryOther : null,
        description, color,
        tripType,
        route,
        plate: inMyVehicle ? null : plate,
        useMyVehicle: inMyVehicle,
        location,
        foundAt: whenToDate(when)!.toISOString(),
        itemLocation,
        handoverStationId: itemLocation === 'handover_point' ? handoverStationId : null,
        privateNote,
      }, photos);
      showDialog({ title: t('report.savedTitle'), message: t('found.savedBody'), tone: 'success' });
      router.back();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      {step === 0 ? (
        <>
          <Title>{t('found.whatTitle')}</Title>
          <PhotoStrip photos={photos} onChange={setPhotos} hint={t('found.photoHint')} />
          <Label>{t('form.category')}</Label>
          <CategoryGrid value={category} onChange={setCategory} />
          {category === 'other' ? <Field label={t('form.otherName')} value={categoryOther} onChangeText={setCategoryOther} placeholder={t('form.otherPlaceholder')} /> : null}
          {category && PRIVATE_PHOTO_CATEGORIES.has(category) ? <Body muted>{t('found.privatePhotos')}</Body> : null}
        </>
      ) : null}

      {step === 1 ? (
        <>
          <Title>{t('found.whereTitle')}</Title>
          {vehicle ? (
            <View style={{ gap: space.sm }}>
              <Tile
                icon={TRANSPORT_ICONS[vehicle.type]}
                title={t('found.inMyVehicle', { plate: vehicle.plate })}
                selected={inMyVehicle}
                onPress={() => {
                  setInMyVehicle(true);
                  setTripType(vehicle.type as TripType);
                }}
              />
              <Tile icon="map-marker-question" title={t('found.somewhereElse')} selected={!inMyVehicle} onPress={() => setInMyVehicle(false)} />
            </View>
          ) : null}
          {!inMyVehicle ? (
            <>
              <Label>{t('form.transport')}</Label>
              <TripTypePicker value={tripType} onChange={setTripType} />
              <Field label={`${t('form.plate')} (${t('common.optional')})`} value={plate} onChangeText={setPlate} placeholder={t('form.platePlaceholder')} autoCapitalize="characters" />
            </>
          ) : null}
          <WhenPicker value={when} onChange={setWhen} />
          <Field label={t('form.route')} value={route} onChangeText={setRoute} placeholder={t('form.routePlaceholder')} />
          <LocationField value={location} onChange={setLocation} />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Title>{t('found.nowTitle')}</Title>
          <Tile icon="hand-heart" title={t('found.iHaveIt')} subtitle={t('found.iHaveItHint')} selected={itemLocation === 'with_finder'} onPress={() => setItemLocation('with_finder')} />
          <Tile icon="storefront-outline" title={t('found.leftAtPoint')} subtitle={t('found.leftAtPointHint')} selected={itemLocation === 'handover_point'} onPress={() => setItemLocation('handover_point')} />
          {itemLocation === 'handover_point' ? <StationPicker value={handoverStationId} onChange={setHandoverStationId} near={location} /> : null}

          <View style={{ height: 1, backgroundColor: c.border, marginVertical: space.sm }} />
          <Field label={`${t('form.color')} (${t('common.optional')})`} value={color} onChangeText={setColor} placeholder={t('form.colorPlaceholder')} />
          <Field label={`${t('form.description')} (${t('common.optional')})`} value={description} onChangeText={setDescription} placeholder={t('found.descriptionPlaceholder')} multiline style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: space.sm }} />
          <Field label={`${t('found.privateNote')} (${t('common.optional')})`} value={privateNote} onChangeText={setPrivateNote} placeholder={t('found.privateNotePlaceholder')} />
          <Body muted>{t('found.privateNoteHint')}</Body>
        </>
      ) : null}

      <View style={{ flex: 1 }} />
      <WizardNav
        step={step}
        total={STEPS}
        onBack={() => setStep(step - 1)}
        onNext={() => (step === STEPS - 1 ? submit() : setStep(step + 1))}
        nextLabel={step === STEPS - 1 ? t('form.submit') : t('common.continue')}
        nextDisabled={!canNext}
        loading={saving}
      />
    </Screen>
  );
}
