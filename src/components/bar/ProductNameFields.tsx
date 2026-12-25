'use client';

import { useTranslations } from 'next-intl';
import { Lock } from 'lucide-react';
import { Field, Input } from '@/components/PresentationFoundation';
import { PRODUCT_NAME_FIELDS, type ProductNameField } from '@/lib/productNames';

const LABELS = { name_uz: 'nameUz', name_ru: 'nameRu', name_en: 'nameEn' } as const satisfies Record<ProductNameField, string>;

export interface ProductNameFieldsProps {
  values: Record<ProductNameField, string>;
  /** The main name, shown faintly in an empty field: it is what that language gets. */
  mainName: string;
  /** Only the owner writes these names (235); everyone else sees them locked, as the cost price is. */
  isOwner: boolean;
  onChange: (field: ProductNameField, value: string) => void;
}

/** The product's optional name in each app language, under its main name in the product form. */
export function ProductNameFields({ values, mainName, isOwner, onChange }: ProductNameFieldsProps) {
  const t = useTranslations('products');
  return (
    <div role="group" aria-label={t('languageNames')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {PRODUCT_NAME_FIELDS.map((field) => (
          <Field
            key={field}
            label={t(LABELS[field])}
            htmlFor={`product-${field}`}
            labelAddon={!isOwner ? <Lock size={12} className="text-gray-400" aria-hidden="true" /> : undefined}
          >
            <Input
              id={`product-${field}`}
              type="text"
              maxLength={120}
              value={values[field]}
              placeholder={mainName}
              disabled={!isOwner}
              onChange={(event) => onChange(field, event.target.value)}
            />
          </Field>
        ))}
      </div>
      <p className="mt-1.5 text-xs leading-5 text-gray-500">{t(isOwner ? 'languageNamesHint' : 'ownerOnlyLanguageNames')}</p>
    </div>
  );
}
