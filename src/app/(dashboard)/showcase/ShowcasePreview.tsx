'use client';

import { useTranslations } from 'next-intl';
import { Clock, MapPin, Phone } from 'lucide-react';
import { Badge, Card } from '@/components/PresentationFoundation';
import { pickLocalized, type LocalizedText, type ShowcaseLanguage, type ShowcaseSettingsForm } from '@/lib/showcase';

interface ShowcasePreviewProps {
  form: ShowcaseSettingsForm;
  language: ShowcaseLanguage;
  clubName: string;
}

const pick = (value: LocalizedText, language: ShowcaseLanguage) => pickLocalized(value, language, null);

/**
 * A small, live picture of the top of the public page in the language being
 * edited: hero photo, headline, branch, description, address and contacts.
 * Empty languages fall back the way visitors see them (`pickLocalized`).
 */
export function ShowcasePreview({ form, language, clubName }: ShowcasePreviewProps) {
  const t = useTranslations('showcase');
  const headline = pick(form.headline, language) ?? clubName;
  const tagline = pick(form.tagline, language);
  const branch = pick(form.branch, language);
  const address = pick(form.address_localized, language);
  const landmark = pick(form.landmark, language);

  return (
    <Card padding="none" className="overflow-hidden" aria-label={t('previewTitle')}>
      <div className="relative aspect-[16/10] bg-gray-900">
        {form.hero_image_url.trim() && (
          // Owner-supplied links may point at any host, so next/image's allow-list does not fit.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={form.hero_image_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-70" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" aria-hidden="true" />
        <div className="absolute inset-x-0 bottom-0 space-y-1.5 p-4 text-white">
          {branch && <span className="inline-block rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-semibold">{branch}</span>}
          <p lang={language} className="display-tight text-lg leading-tight">{headline}</p>
          {tagline && <p lang={language} className="line-clamp-3 text-xs leading-5 text-white/85">{tagline}</p>}
        </div>
      </div>
      <div className="space-y-2 p-4 text-xs text-gray-600">
        <div className="flex items-center justify-between gap-2">
          <span className="micro-label">{t('previewTitle')}</span>
          <Badge variant="outline" size="sm">{language.toUpperCase()}</Badge>
        </div>
        <p className="flex items-start gap-2">
          <MapPin size={14} className="mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />
          <span lang={language} className={address ? undefined : 'text-warning-700'}>
            {address ?? t('previewNoAddress')}
            {landmark && <span className="block text-gray-500">{landmark}</span>}
          </span>
        </p>
        {form.opening_hours.trim() && (
          <p className="flex items-center gap-2"><Clock size={14} className="shrink-0 text-gray-400" aria-hidden="true" />{form.opening_hours}</p>
        )}
        {form.phone.trim() && (
          <p className="flex items-center gap-2"><Phone size={14} className="shrink-0 text-gray-400" aria-hidden="true" />{form.phone}</p>
        )}
      </div>
    </Card>
  );
}
