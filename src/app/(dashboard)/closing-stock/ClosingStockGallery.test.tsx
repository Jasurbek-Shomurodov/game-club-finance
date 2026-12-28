import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { summarizeStockRow, summarizeStockRows, sumStockUnitsLeft } from '@/lib/calculations/stock';
import { closingStockRowTotalsInput, type ClosingStockRowData } from '@/lib/closingStock';
import type { TappableCardProps } from '@/components/PresentationFoundation';
import type { StepperProps } from '@/components/PresentationFoundation/Stepper';
import { groupByCategory } from '@/lib/productSections';
import type { Product, Promotion } from '@/types';
import {
  ClosingStockGallery,
  ClosingStockGallerySkeleton,
  preventNonSignedIntegerNumberInput,
  type ClosingStockGalleryProps,
} from './ClosingStockGallery';

// The repo has no DOM test environment: what a tap does is read from the handlers the real controls were given.
const drawn = vi.hoisted(() => ({ taps: [] as unknown[], steppers: [] as unknown[] }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const foundation = await original<typeof import('@/components/PresentationFoundation')>();
  return {
    ...foundation,
    TappableSurface: (props: Parameters<typeof foundation.TappableSurface>[0]) => {
      drawn.taps.push(props);
      return <foundation.TappableSurface {...props} />;
    },
    Stepper: (props: Parameters<typeof foundation.Stepper>[0]) => {
      drawn.steppers.push(props);
      return <foundation.Stepper {...props} />;
    },
  };
});
afterEach(() => { drawn.taps.length = 0; drawn.steppers.length = 0; });

const DATE = '2026-12-23';

function product(overrides: Partial<Product>): Product {
  return {
    id: 'cola',
    club_id: 'club-1',
    name: 'Coca-Cola 0,5',
    category: 'Газировка и соки',
    sale_price: 12_000,
    cost_price: 7_500,
    current_stock: 0,
    tracks_inventory: true,
    low_stock_threshold: null,
    sort_order: null,
    is_active: true,
    is_deleted: false,
    created_at: '2026-06-01T00:00:00.000Z',
    updated_at: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

function row(overrides: Partial<ClosingStockRowData>): ClosingStockRowData {
  return {
    product: product({}),
    previousStock: '60',
    addedToday: '10',
    closingStock: '65',
    soldQuantity: '5',
    adjustmentQuantity: '0',
    adjustmentReason: '',
    giveawayQuantity: '0',
    promotionId: null,
    ...overrides,
  };
}

const cola = row({});
const water = row({ product: product({ id: 'water', name: 'Hydrolife 0.5', category: 'Вода', sale_price: 5_000, cost_price: 2_000 }), previousStock: '3', addedToday: '0', closingStock: '2', soldQuantity: '1' });
const empty = row({ product: product({ id: 'fanta', name: 'Fanta 0.5' }), previousStock: '4', addedToday: '0', closingStock: '0', soldQuantity: '4' });
const hotDog = row({ product: product({ id: 'hot-dog', name: 'Хот-дог', category: 'Горячая еда', sale_price: 20_000, cost_price: 11_000, tracks_inventory: false }), previousStock: '0', addedToday: '0', closingStock: '0', soldQuantity: '3' });

const rowSummary = (item: ClosingStockRowData) => summarizeStockRow(closingStockRowTotalsInput(item));
const rowStockValue = (item: ClosingStockRowData) => Number(item.closingStock) * item.product.cost_price;

function sectionsOf(rows: ClosingStockRowData[]) {
  return groupByCategory(rows, (item) => item.product.category).map((section) => {
    const inputs = section.items.map((item) => closingStockRowTotalsInput(item));
    return { ...section, totals: summarizeStockRows(inputs), unitsLeft: sumStockUnitsLeft(inputs) };
  });
}

function render(rows: ClosingStockRowData[], overrides: Partial<ClosingStockGalleryProps> = {}, locale = 'en') {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <ClosingStockGallery
        sections={sectionsOf(rows)}
        showSectionHeaders
        rowNumberById={new Map(rows.map((item, index) => [item.product.id, index + 1]))}
        totals={summarizeStockRows(rows.map((item) => closingStockRowTotalsInput(item)))}
        totalCount={rows.length}
        rowSummary={rowSummary}
        rowStockValue={rowStockValue}
        promotions={[]}
        promotionsFailed={false}
        date={DATE}
        canSave
        usesSoldEntry={false}
        isOwner
        busy={false}
        inputsDisabled={false}
        invalidProductId={null}
        onClosingStockChange={noop}
        onClosingStockStep={noop}
        onSoldQuantityChange={noop}
        onSoldQuantityStep={noop}
        onGiveawayChange={noop}
        onPromotionChange={noop}
        onOpenProduct={noop}
        onViewWriteOff={noop}
        {...overrides}
      />
    </NextIntlClientProvider>,
  );
}

/** The markup of one product's card. */
function cardOf(html: string, name: string) {
  const card = html.split('<li ').find((part) => part.includes(`title="${name}"`));
  if (!card) throw new Error(`No card for ${name}`);
  return card.slice(0, card.indexOf('</li>'));
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

describe('ClosingStockGallery', () => {
  const all = [cola, water, empty, hotDog];

  it('groups the cards by category, in the table\'s section order, each block under a header with its figures', () => {
    const html = render(all);
    const order = ['Вода', 'Газировка и соки', 'Горячая еда'].map((category) => html.indexOf(`aria-label="${category}"`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // Газировка и соки: cola sold 5 at 12 000, Fanta sold 4 at 12 000; 65 colas left at 7 500.
    const soda = html.slice(order[1], order[2]);
    expect(text(soda)).toContain('Sold Qty 9');
    expect(text(soda)).toContain('Bar Income 108 000');
    expect(text(soda)).toContain('Bar Profit 40 500');
    expect(text(soda)).toContain('Stock Value 487 500');
    expect(text(soda)).toContain('Left 65');
  });

  it('keeps the header of the one category in view and drops it for a club with no categories', () => {
    expect(render([water])).toContain('aria-label="Вода"');
    const plain = render([row({ product: product({ category: null }) })], { showSectionHeaders: false });
    expect(plain).not.toContain('Uncategorized');
    expect(plain).toContain('aria-label="Products"');
  });

  it('gives the count field the table\'s accessible name in closing entry and shows the sold quantity beside it', () => {
    const card = cardOf(render(all), 'Coca-Cola 0,5');
    expect(card).toContain('aria-label="Closing Stock · Coca-Cola 0,5"');
    expect(card).toContain('value="65"');
    expect(card).not.toContain('aria-label="Sold Qty · Coca-Cola 0,5"');
    expect(text(card)).toContain('Opening 60');
    expect(text(card)).toContain('Added +10');
    expect(text(card)).toContain('Sold 5');
    expect(text(card)).toContain('Cost: 7 500');
    expect(text(card)).toContain('Value: 487 500');
    expect(text(card)).toContain('Bar Income 60 000');
    expect(text(card)).toContain('Bar Profit 22 500');
  });

  it('enters the sold quantity instead where the club counts what sold, and shows the closing beside it', () => {
    const card = cardOf(render(all, { usesSoldEntry: true }), 'Coca-Cola 0,5');
    expect(card).toContain('aria-label="Sold Qty · Coca-Cola 0,5"');
    expect(card).not.toContain('aria-label="Closing Stock · Coca-Cola 0,5"');
    expect(text(card)).toContain('Closing 65');
  });

  it('always enters the sold quantity of a made-to-order product and shows no stock for it', () => {
    const card = cardOf(render(all), 'Хот-дог');
    expect(card).toContain('aria-label="Sold Qty · Хот-дог"');
    expect(card).toContain('Made to order');
    expect(card).toContain('Not included in stock value');
    expect(card).not.toContain(' left<');
    expect(text(card)).not.toContain('Opening');
  });

  it('grays out a product with none left, its controls untouched, and nothing else', () => {
    const html = render(all);
    const soldOut = cardOf(html, 'Fanta 0.5');
    expect(soldOut).toContain('data-sold-out="true"');
    expect(soldOut).toContain('grayscale');
    expect(soldOut).toContain('aria-label="Closing Stock · Fanta 0.5"');
    expect(soldOut).not.toMatch(/<input[^>]*disabled=""/);
    // Still in stock, made to order, and not counted yet.
    const uncounted = render([row({ closingStock: '' })]);
    for (const card of [cardOf(html, 'Coca-Cola 0,5'), cardOf(html, 'Hydrolife 0.5'), cardOf(html, 'Хот-дог'), cardOf(uncounted, 'Coca-Cola 0,5')]) {
      expect(card).not.toContain('data-sold-out');
      expect(card).not.toContain('grayscale');
    }
  });

  it('marks what is left on the picture: danger at none, warning at 1 to 3, plain above', () => {
    const html = render(all);
    expect(cardOf(html, 'Fanta 0.5')).toMatch(/bg-danger-50[^>]*>0 left</);
    expect(cardOf(html, 'Hydrolife 0.5')).toMatch(/bg-warning-50[^>]*>2 left</);
    expect(cardOf(html, 'Coca-Cola 0,5')).toMatch(/border-gray-200 bg-surface[^>]*>65 left</);
    // Nothing is left to show until a count is typed.
    expect(cardOf(render([row({ closingStock: '' })]), 'Coca-Cola 0,5')).not.toContain(' left<');
  });

  it('draws each product by its kind while the library holds no picture of it', () => {
    const html = render(all);
    expect(cardOf(html, 'Hydrolife 0.5')).toContain('data-product-image="water"');
    expect(cardOf(html, 'Coca-Cola 0,5')).toContain('data-product-image="soda"');
    expect(cardOf(html, 'Хот-дог')).toContain('data-product-image="hotFood"');
  });

  it('turns every card into plain numbers when the day is read-only', () => {
    const html = render(all, { canSave: false });
    expect(html).not.toContain('<input');
    const card = cardOf(html, 'Coca-Cola 0,5');
    expect(text(card)).toContain('Closing 65');
    expect(text(card)).toContain('Sold 5');
  });

  it('keeps an inactive product read-only on an editable day', () => {
    const html = render([cola, row({ product: product({ id: 'old', name: 'Old soda', is_active: false }) })]);
    expect(cardOf(html, 'Old soda')).not.toContain('<input');
    expect(cardOf(html, 'Coca-Cola 0,5')).toContain('<input');
  });

  it('offers the free units field only where the table does, with the table\'s names', () => {
    const promotion: Promotion = {
      id: 'promo-1', club_id: 'club-1', product_id: 'cola', name: 'Night pack', free_quantity: 1, min_spend: 100_000,
      starts_on: '2026-12-01', ends_on: null, is_active: true, created_by: null, created_at: '', updated_at: '',
    };
    const second: Promotion = { ...promotion, id: 'promo-2', name: 'Birthday' };
    const html = render([row({ giveawayQuantity: '2', promotionId: 'promo-1' }), water], { promotions: [promotion, second] });
    const card = cardOf(html, 'Coca-Cola 0,5');
    expect(card).toContain('aria-label="Free (promo) · Coca-Cola 0,5"');
    expect(card).toContain('aria-label="Promotion · Coca-Cola 0,5"');
    expect(card).toContain('Birthday, Night pack');
    expect(cardOf(html, 'Hydrolife 0.5')).not.toContain('Free (promo)');
    // A failed promotions read leaves the units enterable on every card.
    expect(cardOf(render([water], { promotionsFailed: true }), 'Hydrolife 0.5')).toContain('aria-label="Free (promo) · Hydrolife 0.5"');
  });

  it('shows write-off and correction badges to the owner only, the write-off as a button', () => {
    const shortage = row({ adjustmentQuantity: '-2', adjustmentReason: 'shortage: counted twice' });
    const correction = row({ product: product({ id: 'fanta', name: 'Fanta 0.5' }), adjustmentQuantity: '3', adjustmentReason: 'correction' });
    const owner = render([shortage, correction]);
    expect(cardOf(owner, 'Coca-Cola 0,5')).toMatch(/<button[^>]*><span[^>]*>(?:<svg[\s\S]*?<\/svg>)?Shortage −2/);
    expect(cardOf(owner, 'Fanta 0.5')).toContain('Correction +3');
    // Its one tap target is the picture and name (CLS-R62); the shortage's card has the badge as a second.
    expect(cardOf(owner, 'Fanta 0.5').match(/class="tappable /g)).toHaveLength(1);
    expect(cardOf(owner, 'Coca-Cola 0,5').match(/class="tappable /g)).toHaveLength(2);
    const admin = render([shortage, correction], { isOwner: false });
    expect(admin).not.toContain('Shortage');
    expect(admin).not.toContain('Correction');
  });

  it('makes the picture and the name one button that opens the product, with the count control outside it', () => {
    const card = cardOf(render(all), 'Coca-Cola 0,5');
    const button = card.slice(card.indexOf('<button'), card.indexOf('</button>'));
    expect(button).toContain('aria-label="Open Coca-Cola 0,5"');
    expect(button).toContain('data-product-image="soda"');
    expect(button).toContain('title="Coca-Cola 0,5"');
    expect(button).not.toContain('<input');
    expect(button).not.toContain('12 000');
    // A read-only day opens its products too.
    expect(cardOf(render(all, { canSave: false }), 'Coca-Cola 0,5')).toContain('aria-label="Open Coca-Cola 0,5"');
  });

  it('opens the tapped product, and only changes the count from the count control', () => {
    const onOpenProduct = vi.fn();
    const onClosingStockStep = vi.fn();
    const onClosingStockChange = vi.fn();
    render([cola, water], { onOpenProduct, onClosingStockStep, onClosingStockChange });
    const [waterTap, colaTap] = drawn.taps as TappableCardProps[];
    const [, colaStepper] = drawn.steppers as StepperProps[];

    colaStepper.onStep(1);
    colaStepper.onChange('40');
    expect(onClosingStockStep).toHaveBeenCalledWith('cola', 1);
    expect(onClosingStockChange).toHaveBeenCalledWith('cola', '40');
    expect(onOpenProduct).not.toHaveBeenCalled();

    colaTap.onClick?.();
    waterTap.onClick?.();
    expect(onOpenProduct.mock.calls).toEqual([['cola'], ['water']]);
    expect(onClosingStockStep).toHaveBeenCalledTimes(1);
    expect(onClosingStockChange).toHaveBeenCalledTimes(1);
  });

  it('warns when a saved day\'s added units differ from its purchases', () => {
    const card = cardOf(render([row({ hasPurchaseMismatch: true, purchaseQuantity: 12 })]), 'Coca-Cola 0,5');
    expect(card).toContain('Purchases: 12');
  });

  it('rings the card a failed save points at and marks its field invalid', () => {
    const html = render(all, { invalidProductId: 'cola' });
    const card = cardOf(html, 'Coca-Cola 0,5');
    expect(card).toContain('border-danger-400 ring-2');
    expect(card).toContain('aria-invalid="true"');
    expect(cardOf(html, 'Hydrolife 0.5')).not.toContain('border-danger-400 ring-2');
  });

  it('dims the cards and disables every field during a silent reload', () => {
    const html = render(all, { busy: true, inputsDisabled: true });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('opacity-70');
    expect(html.match(/<input[^>]*>/g)?.every((input) => input.includes('disabled'))).toBe(true);
  });

  it('ends with the totals of the rows in view, the table footer\'s figures', () => {
    const html = render(all);
    const foot = text(html.slice(html.lastIndexOf('Total (4 products)')));
    // Sold 5 + 1 + 4 + 3; income 60 000 + 5 000 + 48 000 + 60 000; value 487 500 + 4 000.
    expect(foot).toContain('Stock Value 491 500');
    expect(foot).toContain('Opening Stock 67');
    expect(foot).toContain('Added Today 10');
    expect(foot).toContain('Free (promo) 0');
    expect(foot).toContain('Sold Qty 13');
    expect(foot).toContain('Bar Income 173 000');
    expect(foot).toContain('Bar Profit 70 500');
  });

  it('numbers the cards as the table numbers its rows', () => {
    const html = render(all, { rowNumberById: new Map([['cola', 7], ['water', 1], ['fanta', 8], ['hot-dog', 12]]) });
    expect(cardOf(html, 'Coca-Cola 0,5')).toMatch(/>7<\/span>/);
    expect(cardOf(html, 'Хот-дог')).toMatch(/>12<\/span>/);
  });
});

describe('ClosingStockGallerySkeleton', () => {
  it('shimmers as a header over a grid of cards with a square picture each', () => {
    const html = renderToStaticMarkup(<ClosingStockGallerySkeleton cards={6} />);
    expect(html).toMatch(/^<div aria-hidden="true"/);
    expect(html.match(/aspect-square/g)).toHaveLength(6);
    expect(html).toContain('class="skeleton ');
    expect(html).not.toContain('animate-pulse');
  });
});

describe('preventNonSignedIntegerNumberInput', () => {
  it('blocks the keys a whole number never takes and lets digits through', () => {
    const pressed = (key: string) => {
      let blocked = false;
      preventNonSignedIntegerNumberInput({ key, preventDefault: () => { blocked = true; } });
      return blocked;
    };
    for (const key of ['.', ',', 'e', 'E', '+']) expect(pressed(key), key).toBe(true);
    for (const key of ['1', '0', 'Backspace', 'Tab']) expect(pressed(key), key).toBe(false);
  });
});

describe('a card\'s name (CLS-R63)', () => {
  const named = row({ product: product({ name: 'bez gaz 0.5', name_ru: 'Сникерс', category: null }) });

  it('is the one of the app\'s language, on its controls too, with the picture of the main name', () => {
    const html = render([named], {}, 'ru');
    expect(html).toContain('>Сникерс</span>');
    expect(html).not.toContain('bez gaz 0.5</span>');
    expect(html).toContain('data-product-image="picture"');
    expect(drawn.steppers).toContainEqual(expect.objectContaining({ label: expect.stringContaining('Сникерс') }));
  });

  it('says which other name the search found it by', () => {
    const rusk = row({ product: product({ name: 'Snack 5', name_ru: 'Сухарики' }) });
    expect(render([rusk], { query: 'сухар' })).toContain('also: Сухарики');
    expect(render([rusk], { query: 'snack' })).not.toContain('also:');
    expect(render([rusk])).not.toContain('also:');
  });
});
