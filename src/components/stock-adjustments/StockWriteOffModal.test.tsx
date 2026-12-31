import { act, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import messages from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { Product } from '@/types';

/** What the write-off dialog calls an amount (WO-R44): an ingredient's unit, pieces for everything else. */
const seen = vi.hoisted(() => ({ choose: null as unknown, stepper: null as unknown, errors: [] as unknown[] }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Modal: ({ children }: { children: ReactNode }) => children,
    Field: ({ error, children }: { error?: ReactNode; children: ReactNode }) => { if (error) seen.errors.push(error); return children; },
    Select: (props: { onChange: unknown }) => { seen.choose = props.onChange; return null; },
    Stepper: (props: unknown) => { seen.stepper = props; return null; },
    SegmentedControl: nothing, Textarea: nothing, ProductImage: nothing, Badge: nothing, Money: nothing, IconButton: nothing, Button: nothing, InlineAlert: nothing,
  };
});

import { StockWriteOffModal } from './StockWriteOffModal';

const row = (id: string, more: Partial<Product>): ClosingStockRowData => ({
  product: { id, club_id: 'c', name: id, category: null, sale_price: 0, cost_price: 10, current_stock: 800, tracks_inventory: true, low_stock_threshold: null, is_active: true, created_at: '', updated_at: '', ...more },
  previousStock: '1000', addedToday: '0', adjustmentQuantity: '-200', adjustmentReason: 'shortage', closingStock: '800', soldQuantity: '0',
});

let unmount: (() => void) | undefined;
beforeEach(async () => {
  stubFakeDom();
  Object.assign(seen, { choose: null, stepper: null, errors: [] });
  unmount = await mountFake(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
      <StockWriteOffModal open rows={[row('sugar', { is_ingredient: true, unit: 'g' }), row('cola', {})]} saving={false} canChangeRecorded={false} showCost={false} onClose={() => undefined} onSave={async () => null} />
    </NextIntlClientProvider>,
  );
});
afterEach(() => { unmount?.(); vi.unstubAllGlobals(); });

describe('StockWriteOffModal', () => {
  it.each([['sugar', 'g'], ['cola', 'pcs']])('counts %s in %s, also when only the owner may lower what is recorded', async (id, unit) => {
    expect(seen.stepper).toMatchObject({ label: 'Quantity (pcs)' });
    await act(async () => (seen.choose as (event: unknown) => void)({ target: { value: id } }));
    expect(seen.stepper).toMatchObject({ label: `Quantity (${unit})`, value: '200' });
    await act(async () => (seen.stepper as { onChange: (value: string) => void }).onChange('100'));
    expect(seen.errors.at(-1)).toContain(`A write-off of 200 ${unit} is already recorded for this product.`);
  });
});
