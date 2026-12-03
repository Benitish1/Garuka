import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { CategoryGrid, LocationField, PhotoStrip, TripTypePicker, WhenPicker, whenToDate, WizardNav, type WhenValue } from '@/components/forms';
import { Body, Field, Label, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { showDialog } from '@/lib/dialog';
import type { Category, TripType } from '@/lib/catalog';
import { enqueue } from '@/lib/outbox';
import type { LocalPhoto } from '@/lib/photos';
import { space } from '@/lib/theme';
import type { GeoPoint } from '@/lib/types';

const STEPS = 4;

/** FR-6 to FR-10: report a lost item. Saved to the phone first, so it works offline. */
export default function NewLostReport() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  const [category, setCategory] = useState<Category | null>(null);
  const [categoryOther, setCategoryOther] = useState('');
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [marks, setMarks] = useState('');
  const [tripType, setTripType] = useState<TripType | null>(null);
  const [when, setWhen] = useState<WhenValue>({ day: null, slot: null });
  const [route, setRoute] = useState('');
  const [plate, setPlate] = useState('');
  const [location, setLocation] = useState<GeoPoint | null>(null);
  const [secret, setSecret] = useState('');

  const canNext = [
    !!category && (category !== 'other' || categoryOther.trim().length > 0),
    true,
    !!tripType && !!whenToDate(when) && route.trim().length >= 2,
    true,
  ][step];

  async function submit() {
    if (!user || !category || !tripType) return;
    setSaving(true);
    try {
      await enqueue(user.id, 'lost', {
        clientId: randomUUID(),
        category,
        categoryOther: category === 'other' ? categoryOther : null,
        description, color, brand, marks,
        tripType,
        route,
        plate,
        location,
        lostAt: whenToDate(when)!.toISOString(),
        secretDetail: secret,
      }, photos);
      showDialog({ title: t('report.savedTitle'), message: t('report.savedBody'), tone: 'success' });
      router.back();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      {step === 0 ? (
        <>
          <Title>{t('lost.whatTitle')}</Title>
          <CategoryGrid value={category} onChange={setCategory} />
          {category === 'other' ? <Field label={t('form.otherName')} value={categoryOther} onChangeText={setCategoryOther} placeholder={t('form.otherPlaceholder')} autoFocus /> : null}
        </>
      ) : null}

      {step === 1 ? (
        <>
          <Title>{t('lost.describeTitle')}</Title>
          <PhotoStrip photos={photos} onChange={setPhotos} hint={t('lost.photoHint')} />
          <Field label={t('form.color')} value={color} onChangeText={setColor} placeholder={t('form.colorPlaceholder')} />
          <Field label={t('form.brand')} value={brand} onChangeText={setBrand} placeholder={t('form.brandPlaceholder')} />
          <Field label={t('form.description')} value={description} onChangeText={setDescription} placeholder={t('lost.descriptionPlaceholder')} multiline style={{ minHeight: 96, textAlignVertical: 'top', paddingTop: space.sm }} />
          <Field label={t('form.marks')} value={marks} onChangeText={setMarks} placeholder={t('form.marksPlaceholder')} />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Title>{t('lost.tripTitle')}</Title>
          <Body muted>{t('form.transportOnly')}</Body>
          <Label>{t('form.transport')}</Label>
          <TripTypePicker value={tripType} onChange={setTripType} />
          <WhenPicker value={when} onChange={setWhen} />
          <Field label={t('form.route')} value={route} onChangeText={setRoute} placeholder={t('form.routePlaceholder')} />
          <Field label={`${t('form.plate')} (${t('common.optional')})`} value={plate} onChangeText={setPlate} placeholder={t('form.platePlaceholder')} autoCapitalize="characters" />
          <LocationField value={location} onChange={setLocation} />
        </>
      ) : null}

      {step === 3 ? (
        <>
          <Title>{t('lost.secretTitle')}</Title>
          <Body muted>{t('lost.secretHint')}</Body>
          <Field label={`${t('lost.secret')} (${t('common.optional')})`} value={secret} onChangeText={setSecret} placeholder={t('lost.secretPlaceholder')} />
          <View style={{ gap: space.xs, marginTop: space.md }}>
            <Label>{t('form.summary')}</Label>
            <Body>{category === 'other' ? categoryOther : t(`categories.${category}`)}{color ? ` · ${color}` : ''}{brand ? ` · ${brand}` : ''}</Body>
            <Body>{tripType ? t(`trip.${tripType}`) : ''} · {route}</Body>
            <Body muted>{t('form.photoCount', { n: photos.length })}</Body>
          </View>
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
