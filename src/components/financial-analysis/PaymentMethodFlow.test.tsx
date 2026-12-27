import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it } from 'vitest';
import { buildPaymentMethodFlow, type AnalysisLedgers } from '@/lib/calculations/financialAnalysis';
import messages from '@/messages/en.json';
import { PaymentMethodFlow } from './AnalysisPanels';

const ledgers = (qr: object): AnalysisLedgers => ({
  cashRows: [{ date: '2026-12-27', cash_income: 100_000, terminal_income: 50_000, card_income: 7_000, ...qr }],
  stockRows: [], purchaseRows: [], expenseRows: [], debtRows: [], debtPaymentRows: [],
} as unknown as AnalysisLedgers);
const render = (qr: object) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>
    <PaymentMethodFlow rows={buildPaymentMethodFlow(ledgers(qr))} methodLabel={(method) => messages.dashboard[method]} locale="en" currency="UZS" />
  </NextIntlClientProvider>,
);
const names = (qr: object) => [...render(qr).matchAll(/text-gray-950">([^<]+)</g)].map(([, name]) => name);
/** Each bar as a screen reader says it. */
const bars = (qr: object) => [...render(qr).matchAll(/aria-label="([^"]+)"/g)].map(([, label]) => label.replace(/\s/g, ' '));

it('names QR beside the method whose money includes it, 0 too, as Reports does', () => {
  expect(names({ qr_income: 616_000, qr_kind: 'auto' })).toEqual(['Cash', 'Terminal + QR Code', 'Card']);
  expect(names({ qr_income: 0, qr_kind: 'manual' })).toEqual(['Cash', 'Terminal + QR Code', 'Card']);
  // No amount among it: before the field, and not counted.
  for (const qr of [{}, { qr_income: null, qr_kind: null }, { qr_income: null, qr_kind: 'auto' }]) expect(names(qr)).toEqual(['Cash', 'Terminal', 'Card']);
});

it('draws what came in by Terminal and by QR as two bars, what was spent and is left as one', () => {
  expect(bars({ qr_income: 616_000, qr_kind: 'auto' })).toEqual([
    'Money in: 100 000 UZS', 'Spent: 0 UZS',
    'Money in · Terminal: 50 000 UZS', 'Money in · QR Code: 616 000 UZS', 'Spent: 0 UZS',
    'Money in: 7 000 UZS', 'Spent: 0 UZS',
  ]);
  expect(render({ qr_income: 616_000, qr_kind: 'auto' }).replace(/\s/g, ' ')).toContain('>666 000 <');
  expect(bars({ qr_income: 0, qr_kind: 'manual' })).toContain('Money in · QR Code: 0 UZS');
  expect(bars({})).toEqual(['Money in: 100 000 UZS', 'Spent: 0 UZS', 'Money in: 50 000 UZS', 'Spent: 0 UZS', 'Money in: 7 000 UZS', 'Spent: 0 UZS']);
});
