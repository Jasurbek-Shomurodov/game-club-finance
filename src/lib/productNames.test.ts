import { describe, expect, it } from 'vitest';
import { productDisplayName, productLanguageNames, productNameFoundBy, productSearchNames, recordedProductName } from './productNames';

const cola = { name: 'Coca cola 0,5', name_uz: 'Koka-kola 0,5', name_ru: 'Кока-кола 0,5', name_en: null };

describe('productDisplayName', () => {
  it('shows the name of the app\'s language, else the main name', () => {
    expect(productDisplayName(cola, 'uz')).toBe('Koka-kola 0,5');
    expect(productDisplayName(cola, 'ru')).toBe('Кока-кола 0,5');
    expect(productDisplayName(cola, 'en')).toBe('Coca cola 0,5');
    expect(productDisplayName(cola, 'de')).toBe('Coca cola 0,5');
  });

  it('treats a blank name, and columns that are not there yet, as no name', () => {
    expect(productDisplayName({ ...cola, name_ru: '  ' }, 'ru')).toBe('Coca cola 0,5');
    expect(productDisplayName({ name: 'Water' }, 'ru')).toBe('Water');
  });
});

describe('productSearchNames', () => {
  it('lists every written name once, the main one first', () => {
    expect(productSearchNames(cola)).toEqual(['Coca cola 0,5', 'Koka-kola 0,5', 'Кока-кола 0,5']);
    expect(productSearchNames({ name: 'Water', name_uz: 'Water', name_ru: ' ', name_en: undefined })).toEqual(['Water']);
    expect(productSearchNames({ name: '' })).toEqual([]);
  });
});

describe('recordedProductName', () => {
  it('names a record by its language names and keeps an empty main name empty', () => {
    const productNames = productLanguageNames(cola);
    expect(recordedProductName({ productName: 'Coca cola 0,5', productNames }, 'ru')).toBe('Кока-кола 0,5');
    expect(recordedProductName({ productName: 'Coca cola 0,5' }, 'ru')).toBe('Coca cola 0,5');
    expect(recordedProductName({ productName: '', productNames: productLanguageNames(null) }, 'ru')).toBe('');
  });
});

describe('productNameFoundBy', () => {
  const water = { name: 'BONAQUA', name_ru: 'Вода Бонаква', name_uz: 'Suv Bonaqua' };

  it('gives the name the search matched when it is not the one shown', () => {
    expect(productNameFoundBy(water, 'вода', 'en')).toBe('Вода Бонаква');
    expect(productNameFoundBy(water, 'water', 'en')).toBe('Suv Bonaqua');
    expect(productNameFoundBy({ name: 'Snack 5', name_ru: 'Сухарики' }, 'сухар', 'en')).toBe('Сухарики');
    // The main name counts as another one when a language name is on screen.
    expect(productNameFoundBy({ name: 'Snack 5', name_ru: 'Сухарики' }, 'snack', 'ru')).toBe('Snack 5');
  });

  it('gives nothing without a query, or when the shown name or the category answers it', () => {
    expect(productNameFoundBy(water, '  ', 'en')).toBeNull();
    expect(productNameFoundBy(water, 'вода', 'ru')).toBeNull();
    expect(productNameFoundBy(water, 'вода', 'en', 'Вода')).toBeNull();
    expect(productNameFoundBy(water, 'fanta', 'en')).toBeNull();
  });
});
