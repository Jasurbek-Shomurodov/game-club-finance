import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { SupportedLocale } from '@/lib/locale';
import { brandOgCard, clubOgCard, ogCardPath, parseOgCardAddress, type OgCardTranslate } from '@/lib/ogCard';
import type { PublicBrand, PublicShowcase } from '@/lib/showcase';

const MESSAGES = { ru, uz, en };
function text(locale: SupportedLocale): [OgCardTranslate, string] {
  const translate = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'publicShowcase' });
  return [(key, values) => (translate as unknown as OgCardTranslate)(key, values), MESSAGES[locale].common.currency];
}

const zone = (over: Partial<PublicShowcase['zones'][number]>) => ({ id: 'z', kind: 'pc', name: 'Standard', pc_count: 20, price_per_hour: 15000, ...over }) as PublicShowcase['zones'][number];
const square = {
  club_name: 'Pixel Gaming', branch_name: 'Square', slug: 'square', logo_url: 'https://project.supabase.co/storage/v1/object/public/showcase/c/logo.png',
  address: 'Matbuotchilar, 17', opening_hours: '24/7', games: [], offers: [],
  zones: [zone({}), zone({ name: 'VIP', pc_count: 10, price_per_hour: 25000 }), zone({ kind: 'playstation', name: 'PS5', pc_count: 4, price_per_hour: 30000 })],
} as unknown as PublicShowcase;
const algoritm = { ...square, branch_name: 'Algoritm', slug: 'algoritm', logo_url: null, address: null, opening_hours: null, zones: [zone({ pc_count: 32, price_per_hour: 12000 })] } as PublicShowcase;
const brand = { slug: 'pixel-gaming', name: 'Pixel Gaming', clubs: [square, algoritm] } as unknown as PublicBrand;

describe('link-preview card addresses', () => {
  it('names the kind, slug and language of a card', () => {
    expect(ogCardPath('club', 'square', 'uz')).toBe('/og/club/square/uz.png');
    expect(parseOgCardAddress('brand', 'pixel-gaming', 'ru.png')).toEqual({ kind: 'brand', slug: 'pixel-gaming', locale: 'ru' });
  });

  it('refuses an unknown kind, a malformed slug, an unknown language or a file that is not a png', () => {
    expect(parseOgCardAddress('page', 'square', 'ru.png')).toBeNull();
    expect(parseOgCardAddress('club', 'Square Club', 'ru.png')).toBeNull();
    expect(parseOgCardAddress('club', '..', 'ru.png')).toBeNull();
    expect(parseOgCardAddress('club', 'square', 'de.png')).toBeNull();
    expect(parseOgCardAddress('club', 'square', 'ru.jpg')).toBeNull();
    expect(parseOgCardAddress('club', 'square', 'ru')).toBeNull();
  });
});

describe('link-preview card content', () => {
  it('shows a club as its name and branch, the search phrase, address, hours, from price, PCs and consoles', () => {
    expect(clubOgCard(square, ...text('ru'))).toEqual({
      title: 'Pixel Gaming · Square',
      subtitle: 'Компьютерный клуб в Ташкенте',
      details: ['Matbuotchilar, 17', 'Работаем 24/7'],
      price: 'от 15 000 сум/ч',
      chips: ['30 ПК', '4 консоли'],
      logoUrl: square.logo_url,
    });
    expect(clubOgCard(square, ...text('uz'))).toMatchObject({
      subtitle: 'Toshkentdagi kompyuter klubi',
      details: ['Matbuotchilar, 17', 'Ish vaqti: 24/7'],
      price: "15 000 so'm/soat dan",
      chips: ['30 ta PK', '4 ta konsol'],
    });
  });

  it('leaves out what the club has not published', () => {
    const bare = { ...algoritm, branch_name: null, zones: [zone({ price_per_hour: null })] } as PublicShowcase;
    expect(clubOgCard(bare, ...text('en'))).toEqual({
      title: 'Pixel Gaming', subtitle: 'Gaming club in Tashkent', details: [], price: null, chips: ['20 PCs'], logoUrl: null,
    });
  });

  it('shows a brand as its name, the search phrase for its club count, its PCs and consoles, the lowest price and each branch', () => {
    expect(brandOgCard(brand, ...text('ru'), 'ru')).toEqual({
      title: 'Pixel Gaming',
      subtitle: 'Компьютерные клубы в Ташкенте',
      details: ['62 ПК · 4 консоли'],
      price: 'от 12 000 сум/ч',
      chips: ['Square', 'Algoritm'],
      logoUrl: square.logo_url,
    });
    const one = brandOgCard({ ...brand, clubs: [algoritm] }, ...text('uz'), 'uz');
    expect(one).toMatchObject({ subtitle: 'Toshkentdagi kompyuter klubi', details: ['32 ta PK'], chips: ['Algoritm'], logoUrl: null });
    expect(brandOgCard(brand, ...text('en'), 'en').subtitle).toBe('Gaming clubs in Tashkent');
  });
});
