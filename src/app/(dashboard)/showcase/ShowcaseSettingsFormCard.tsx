'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Camera, Globe, Languages, MapPin, Phone, Sparkles, Type, type LucideIcon } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Field,
  InlineAlert,
  Input,
  SectionHeading,
  SegmentedControl,
} from '@/components/PresentationFoundation';
import { formatPhone } from '@/lib/formatters';
import {
  SHOWCASE_AMENITIES,
  SHOWCASE_LANGUAGES,
  isStockImageUrl,
  normalizeSlugInput,
  sameShowcaseSettings,
  settingsTranslationGaps,
  showcaseSettingsGaps,
  type ShowcaseLanguage,
  type ShowcaseSettingsForm,
  type ShowcaseSettingsGap,
} from '@/lib/showcase';
import { GalleryField } from './GalleryField';
import { LocalizedTextField } from './LocalizedTextField';
import { ShowcaseImageField } from './ShowcaseImageField';
import { ShowcasePreview } from './ShowcasePreview';

interface ShowcaseSettingsFormCardProps {
  clubId: string;
  clubName: string;
  clubAddress?: string | null;
  /** The form as last saved (or as a new page starts); edits are measured against it. */
  saved: ShowcaseSettingsForm;
  /** False until the club's page was saved once. */
  exists: boolean;
  published: boolean;
  settings: ShowcaseSettingsForm;
  setField: <K extends keyof ShowcaseSettingsForm>(field: K, value: ShowcaseSettingsForm[K]) => void;
  onReset: () => void;
  onSubmit: (event: React.FormEvent) => void;
  saving: boolean;
  error: string;
}

/** Where each missing item of the checklist takes the owner. */
const GAP_TARGET: Record<Exclude<ShowcaseSettingsGap, 'translations'>, string> = {
  hero_image: 'showcase-hero-image',
  hero_stock: 'showcase-hero-image',
  address: 'showcase-section-location',
  google_maps: 'showcase-google-maps',
  yandex_maps: 'showcase-yandex-maps',
  phone: 'showcase-phone',
  gallery: 'showcase-section-photos',
};

function focusTarget(id: string) {
  const element = document.getElementById(id);
  if (!element) return;
  element.scrollIntoView({ block: 'center', behavior: 'smooth' });
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.focus({ preventScroll: true });
}

/** One part of the settings form: a small heading with an icon over its fields. */
function FormSection({ id, icon: Icon, title, description, children }: { id: string; icon: LucideIcon; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 space-y-4 py-5 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-700"><Icon size={16} aria-hidden="true" /></span>
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="text-sm font-semibold text-gray-950">{title}</h3>
          {description && <p className="text-xs leading-5 text-gray-500">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/**
 * The club's public page settings: one language switch for every translated
 * text (with how many texts each language still lacks), a checklist of what
 * the page is missing, the fields grouped by topic, a live preview, and a
 * sticky bar that saves.
 */
export function ShowcaseSettingsFormCard({ clubId, clubName, clubAddress, saved, exists, published, settings, setField, onReset, onSubmit, saving, error }: ShowcaseSettingsFormCardProps) {
  const t = useTranslations('showcase');
  const tc = useTranslations('common');
  const ta = useTranslations('publicShowcase.amenities');
  const [language, setLanguage] = useState<ShowcaseLanguage>('ru');
  const [uploading, setUploading] = useState(false);

  const translationGaps = settingsTranslationGaps(settings);
  const gaps = showcaseSettingsGaps(settings);
  const dirty = !sameShowcaseSettings(settings, saved);
  const stockHero = isStockImageUrl(settings.hero_image_url);

  function openGap(gap: ShowcaseSettingsGap) {
    if (gap === 'translations') {
      // Jump to the language with the most missing texts, then to the first text it lacks.
      const worst = SHOWCASE_LANGUAGES.reduce((best, code) => (translationGaps[code] > translationGaps[best] ? code : best), SHOWCASE_LANGUAGES[0]);
      setLanguage(worst);
      focusTarget('showcase-section-texts');
      return;
    }
    focusTarget(GAP_TARGET[gap]);
  }

  const localized = (props: Omit<React.ComponentProps<typeof LocalizedTextField>, 'language'>) => <LocalizedTextField {...props} language={language} />;

  return (
    <Card padding="none">
      <CardHeader>
        <SectionHeading
          title={t('pageSettings')}
          description={t('pageSettingsDescription')}
          badge={published ? <Badge variant="success">{t('published')}</Badge> : <Badge variant="neutral">{t('draft')}</Badge>}
        />
      </CardHeader>
      <CardBody>
        <form id="showcase-settings-form" onSubmit={onSubmit} noValidate>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 divide-y divide-gray-100">
              <FormSection id="showcase-section-texts" icon={Type} title={t('sectionTexts')} description={t('sectionTextsDescription')}>
                {localized({ id: 'showcase-headline', label: t('headline'), hint: t('headlineHint'), maxLength: 80, placeholder: clubName, value: settings.headline, onChange: (value) => setField('headline', value) })}
                {localized({ id: 'showcase-tagline', label: t('tagline'), hint: t('taglineHint'), multiline: true, maxLength: 240, value: settings.tagline, onChange: (value) => setField('tagline', value) })}
                {localized({ id: 'showcase-branch', label: t('branchName'), hint: t('branchNameHint'), maxLength: 40, value: settings.branch, onChange: (value) => setField('branch', value) })}
              </FormSection>

              <FormSection id="showcase-section-location" icon={MapPin} title={t('sectionLocation')} description={t('sectionLocationDescription')}>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {localized({ id: 'showcase-address-localized', label: t('address'), hint: t('addressHint'), maxLength: 160, placeholder: clubAddress ?? undefined, value: settings.address_localized, onChange: (value) => setField('address_localized', value) })}
                  {localized({ id: 'showcase-landmark', label: t('landmark'), hint: t('landmarkHint'), maxLength: 120, value: settings.landmark, onChange: (value) => setField('landmark', value) })}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={t('yandexMaps')} htmlFor="showcase-yandex-maps" hint={t('yandexMapsHint')}>
                    <Input id="showcase-yandex-maps" type="url" inputMode="url" value={settings.yandex_maps_url} maxLength={300} placeholder="yandex.uz/maps/org/…" onChange={(e) => setField('yandex_maps_url', e.target.value)} />
                  </Field>
                  <Field label={t('googleMaps')} htmlFor="showcase-google-maps" hint={t('googleMapsHint')}>
                    <Input id="showcase-google-maps" type="url" inputMode="url" value={settings.google_maps_url} maxLength={300} placeholder="maps.app.goo.gl/…" onChange={(e) => setField('google_maps_url', e.target.value)} />
                  </Field>
                </div>
                <Field label={t('openingHours')} htmlFor="showcase-hours" className="sm:max-w-xs">
                  <Input id="showcase-hours" value={settings.opening_hours} maxLength={80} placeholder={t('openingHoursPlaceholder')} onChange={(e) => setField('opening_hours', e.target.value)} />
                </Field>
              </FormSection>

              <FormSection id="showcase-section-contacts" icon={Phone} title={t('sectionContacts')} description={t('sectionContactsDescription')}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <Field label={t('phone')} htmlFor="showcase-phone">
                    <Input id="showcase-phone" type="tel" inputMode="tel" value={settings.phone} maxLength={40} placeholder="+998 90 123 45 67" onChange={(e) => setField('phone', formatPhone(e.target.value))} />
                  </Field>
                  <Field label={t('telegram')} htmlFor="showcase-telegram">
                    <Input id="showcase-telegram" value={settings.telegram_url} maxLength={200} placeholder="@gameclub" onChange={(e) => setField('telegram_url', e.target.value)} />
                  </Field>
                  <Field label={t('instagram')} htmlFor="showcase-instagram">
                    <Input id="showcase-instagram" value={settings.instagram_url} maxLength={200} placeholder="@gameclub" onChange={(e) => setField('instagram_url', e.target.value)} />
                  </Field>
                  <Field label={t('youtube')} htmlFor="showcase-youtube">
                    <Input id="showcase-youtube" value={settings.youtube_url} maxLength={200} placeholder="@gameclub" onChange={(e) => setField('youtube_url', e.target.value)} />
                  </Field>
                  <Field label={t('email')} htmlFor="showcase-email">
                    <Input id="showcase-email" type="email" inputMode="email" value={settings.email} maxLength={120} placeholder="info@gameclub.uz" onChange={(e) => setField('email', e.target.value)} />
                  </Field>
                </div>
              </FormSection>

              <FormSection id="showcase-section-photos" icon={Camera} title={t('sectionPhotos')} description={t('sectionPhotosDescription')}>
                <ShowcaseImageField
                  label={t('heroImage')}
                  inputId="showcase-hero-image"
                  clubId={clubId}
                  kind="hero"
                  aspect="wide"
                  value={settings.hero_image_url}
                  onChange={(url) => setField('hero_image_url', url)}
                  onUploadingChange={setUploading}
                />
                {stockHero && <InlineAlert variant="warning">{t('heroStockWarning')}</InlineAlert>}
                <GalleryField clubId={clubId} value={settings.gallery} onChange={(photos) => setField('gallery', photos)} onUploadingChange={setUploading} />
              </FormSection>

              <FormSection id="showcase-section-amenities" icon={Sparkles} title={t('amenities')} description={t('amenitiesHint')}>
                <fieldset className="min-w-0">
                  <legend className="sr-only">{t('amenities')}</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {SHOWCASE_AMENITIES.map((amenity) => (
                      <Checkbox
                        key={amenity}
                        id={`showcase-amenity-${amenity}`}
                        variant="card"
                        checked={settings.amenities.includes(amenity)}
                        onChange={(e) => setField('amenities', e.target.checked ? [...settings.amenities, amenity] : settings.amenities.filter((entry) => entry !== amenity))}
                        label={ta(amenity)}
                      />
                    ))}
                  </div>
                </fieldset>
              </FormSection>

              <FormSection id="showcase-section-publishing" icon={Globe} title={t('sectionPublishing')}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_16rem]">
                  <Field label={t('slug')} htmlFor="showcase-slug" required hint={t('slugHint', { path: `/club/${settings.slug || '…'}` })}>
                    <Input id="showcase-slug" value={settings.slug} maxLength={40} onChange={(e) => setField('slug', normalizeSlugInput(e.target.value))} />
                  </Field>
                  <Field label={t('brandOrder')} htmlFor="showcase-order" hint={t('brandOrderHint')}>
                    <Input id="showcase-order" inputMode="numeric" value={settings.sort_order} onChange={(e) => setField('sort_order', e.target.value.replace(/[^\d-]/g, ''))} />
                  </Field>
                </div>
                <Checkbox
                  id="showcase-published"
                  variant="card"
                  checked={settings.is_published}
                  onChange={(e) => setField('is_published', e.target.checked)}
                  label={t('publish')}
                  description={t('publishDescription')}
                />
              </FormSection>
            </div>

            {/* On a phone the preview and checklist come first; on a wide screen they ride beside the form,
                pinned just below the 3.5rem sticky top bar. On a short screen the column scrolls inside
                itself rather than running under the top bar or the sticky save bar (about 6rem). */}
            <aside className="order-first space-y-3 lg:order-none">
              <div className="space-y-3 lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-10.5rem)] lg:overflow-y-auto lg:overscroll-contain lg:[scrollbar-width:thin]">
                <ShowcasePreview form={settings} language={language} clubName={clubName} />
                {gaps.length > 0 ? (
                  <Card padding="sm" className="space-y-2">
                    <p className="micro-label">{t('gapsTitle', { count: gaps.length })}</p>
                    <ul className="space-y-1">
                      {gaps.map((gap) => (
                        <li key={gap}>
                          <Button type="button" variant="ghost" size="sm" fullWidth className="h-auto min-h-9 justify-start whitespace-normal py-1.5 text-left" onClick={() => openGap(gap)}>
                            <span className="mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500" aria-hidden="true" />
                            {gap === 'translations'
                              ? t('gap_translations', { languages: SHOWCASE_LANGUAGES.filter((code) => translationGaps[code] > 0).map((code) => code.toUpperCase()).join(', ') })
                              : t(`gap_${gap}`)}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : (
                  <InlineAlert variant="success">{t('gapsNone')}</InlineAlert>
                )}
              </div>
            </aside>
          </div>

          {error && <InlineAlert variant="danger" className="mt-4">{error}</InlineAlert>}

          {/* Always in reach: the language every translated text is edited in, and Save. */}
          <div className="sticky bottom-[calc(var(--bottom-nav,0px)+1rem)] z-20 mt-5">
            <Card padding="sm" className="flex flex-col gap-3 shadow-pop sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <Languages size={16} className="shrink-0 text-gray-500" aria-hidden="true" />
                <SegmentedControl<ShowcaseLanguage>
                  variant="soft"
                  size="sm"
                  label={t('languageSwitchForm')}
                  className="w-full sm:w-60"
                  value={language}
                  onChange={setLanguage}
                  options={SHOWCASE_LANGUAGES.map((code) => ({
                    value: code,
                    label: translationGaps[code] > 0 ? `${code.toUpperCase()} · ${translationGaps[code]}` : code.toUpperCase(),
                    icon: translationGaps[code] > 0
                      ? <span role="img" aria-label={t('languageMissingCount', { count: translationGaps[code] })} className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500" />
                      : undefined,
                  }))}
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <span className="hidden text-xs text-gray-500 sm:inline" aria-live="polite">{dirty ? t('unsavedChanges') : exists ? t('allSaved') : null}</span>
                {dirty && exists && <Button variant="outline" onClick={onReset} disabled={saving || uploading}>{t('undoChanges')}</Button>}
                <Button type="submit" loading={saving} loadingLabel={tc('saving')} disabled={uploading || (exists && !dirty)}>{tc('save')}</Button>
              </div>
            </Card>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
