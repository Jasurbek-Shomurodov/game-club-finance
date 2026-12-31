import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { barDeliveryTexts } from './barDeliveryNotice';
import { buildBarDeliverySvg, renderBarDeliveryPng, type BarDeliveryImageInput } from './barDeliveryImage';

const line = (name: string, quantity: number, unitCost: number) => ({ productId: name, name, quantity, unitCost });
const input = (lines: BarDeliveryImageInput['lines'], more: Partial<BarDeliveryImageInput> = {}): BarDeliveryImageInput => ({
  clubLabel: 'Square', date: '2026-12-29', paymentMethod: 'cash', fromCollected: false, lines, ...more,
});

describe('the image of a bar delivery', () => {
  it('shows every product with its price and total, the sum, the branch, the date and what paid', () => {
    const svg = buildBarDeliverySvg(input([line('Coca-Cola 0,5 л', 24, 8500.5), line('Snickers', 12, 7000)]));
    for (const text of ['ЗАКУПКА БАРА', 'Square · 29 декабря 2026', 'ОПЛАЧЕНО ИЗ', 'Касса бара', 'Наличные', '2 товара · 36 шт.', 'Coca-Cola 0,5 л', '24 шт. × 8 500,5 UZS', '204 012 UZS', 'Snickers', '84 000 UZS', '288 012<tspan']) expect(svg).toContain(text);
    expect(buildBarDeliverySvg(input([line('Cola', 1, 1)], { fromCollected: true, clubLabel: null }))).toContain('Собранные деньги бара');
  });

  it('escapes product names', () => {
    const svg = buildBarDeliverySvg(input([line('<b>"Tom & Jerry\'s"</b>', 1, 1)]));
    expect(svg).toContain('&lt;b&gt;&quot;Tom &amp; Jerry&apos;s&quot;&lt;/b&gt;');
    expect(svg).not.toContain('<b>');
  });

  it('keeps a name in its column: whole while it fits, shorter beside a longer price or in wider letters', () => {
    const shown = (name: string, quantity = 24, cost = 8500) => {
      const svg = buildBarDeliverySvg(input([line(name, quantity, cost)]));
      return /clip-path="url\(#name0\)">([^<]*)</.exec(svg)![1];
    };
    expect(shown('Чипсы Lays сметана и зелень 140 г')).toBe('Чипсы Lays сметана и зелень 140 г');
    const [narrow, wide, crowded, emoji] = [shown('т'.repeat(90)), shown('Щ'.repeat(90)), shown('Щ'.repeat(90), 1_000_000, 999_999_999), shown('🍫'.repeat(90))];
    for (const text of [narrow, wide, crowded, emoji]) expect(text).toMatch(/.…$/u);
    expect(wide.length).toBeLessThan(narrow.length);
    expect(crowded.length).toBeLessThan(wide.length);
  });

  it('leaves the space between a very wide name and the price empty', async () => {
    const row = (name: string) => input([line(name, 1_000_000, 999_999_999)]);
    // Where the name's column ends; the price starts at least a gap after it.
    const [, x, y, width] = /<clipPath id="name0"><rect x="(\d+)" y="(\d+)" width="(\d+)"/.exec(buildBarDeliverySvg(row('x')))!.map(Number);
    const strip = async (name: string) => sharp(await renderBarDeliveryPng(row(name))).extract({ left: x + width + 1, top: y + 4, width: 20, height: 50 }).raw().toBuffer();
    const empty = await strip('.');
    // The second is wider than the width table takes it for: only the clip keeps it out.
    for (const name of ['Щ'.repeat(90), '🍫ﷺ'.repeat(90)]) expect((await strip(name)).equals(empty)).toBe(true);
  });

  it('draws 40 products on one image Telegram accepts', async () => {
    const lines = Array.from({ length: 40 }, (_, n) => line(`Товар ${n + 1}`, n + 1, 1000));
    const svg = buildBarDeliverySvg(input(lines));
    for (const { name } of lines) expect(svg).toContain(`>${name}<`);
    const { format, width = 0, height = 0 } = await sharp(await renderBarDeliveryPng(input(lines))).metadata();
    expect(format).toBe('png');
    // Telegram: width and height together at most 10 000, at most 20 times as long as wide.
    expect(width + height).toBeLessThan(10_000);
    expect(height / width).toBeLessThan(20);
  });
});

it('counts an ingredient in its own unit, apart from the pieces, on the image and in the text (263)', () => {
  const delivery = input([line('Cola', 24, 8500), { ...line('Сахар', 1000, 12.5), unit: 'g' }]);
  const svg = buildBarDeliverySvg(delivery);
  for (const text of ['2 товара · 24 шт. + 1 000 г', '1 000 г × 12,5 UZS', '24 шт. × 8 500 UZS']) expect(svg.replace(/\u00a0/g, ' ')).toContain(text);
  const { caption, text } = barDeliveryTexts(delivery, 'Jasur', null);
  expect(caption.replace(/\u00a0/g, ' ')).toContain('🧾 2 товара · 24 шт. + 1 000 г');
  expect(text.replace(/\u00a0/g, ' ')).toContain('🔹 Сахар: 1 000 г × 12,5 UZS = 12 500 UZS');
});
