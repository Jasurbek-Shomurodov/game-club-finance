import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import { ProductAlsoNamed } from './ProductAlsoNamed';
import { ProductNameFields } from './ProductNameFields';
import { ProductSearchBox } from './ProductSearchBox';

/** The parts the bar's searches and the product form share (PROD-R39 to PROD-R41). */
const render = (node: ReactNode, locale: 'en' | 'ru' = 'en') => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ru}>{node}</NextIntlClientProvider>,
);
const nothing = () => undefined;

describe('ProductSearchBox', () => {
  const box = (value: string, announce?: boolean) => render(
    <ProductSearchBox value={value} onChange={nothing} placeholder="Search" count={12} total={96} announce={announce} />,
  );

  it('says how many products the query found, and nothing without one', () => {
    expect(box('cola')).toContain('>12 of 96</span>');
    for (const empty of ['', '   ']) expect(box(empty)).not.toContain('of 96');
  });

  it('announces the count, except where the page already does', () => {
    expect(box('')).toContain('role="status"');
    expect(box('cola', false)).not.toContain('role="status"');
  });
});

describe('ProductAlsoNamed', () => {
  const cola = { name: 'Snack 5', name_ru: 'Сухарики' };

  it('adds the name the search matched when another one is shown', () => {
    expect(render(<ProductAlsoNamed product={cola} query="сухар" />)).toContain('also: Сухарики');
    expect(render(<ProductAlsoNamed product={cola} query="snack" />, 'ru')).toContain('также: Snack 5');
  });

  it('draws nothing when the shown name answers the search or there is none', () => {
    expect(render(<ProductAlsoNamed product={cola} query="snack" />)).toBe('');
    expect(render(<ProductAlsoNamed product={cola} query="" />)).toBe('');
    expect(render(<ProductAlsoNamed product={cola} query="чипсы" category="Чипсы" />)).toBe('');
  });
});

describe('ProductNameFields', () => {
  const values = { name_uz: 'Koka-kola', name_ru: '', name_en: '' };
  const fields = (isOwner: boolean) => render(<ProductNameFields values={values} mainName="Coca cola" isOwner={isOwner} onChange={nothing} />);

  it('gives the owner three optional fields, an empty one hinting at the main name', () => {
    const html = fields(true);
    for (const label of ['Name in Uzbek', 'Name in Russian', 'Name in English']) expect(html).toContain(label);
    expect(html).toContain('value="Koka-kola"');
    expect(html.match(/placeholder="Coca cola"/g)).toHaveLength(3);
    expect(html).toContain(en.products.languageNamesHint);
    expect(html).not.toMatch(/ disabled=""| required=""/);
  });

  it('locks them for anyone else and says who may change them', () => {
    const html = fields(false);
    expect(html.match(/ disabled=""/g)).toHaveLength(3);
    expect(html).toContain(en.products.ownerOnlyLanguageNames);
    expect(html).not.toContain(en.products.languageNamesHint);
  });
});
