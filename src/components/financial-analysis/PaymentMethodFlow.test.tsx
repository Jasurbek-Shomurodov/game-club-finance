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
const names = (qr: object) => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaymentMethodFlow rows={buildPaymentMethodFlow(ledgers(qr))} methodLabel={(method) => messages.dashboard[method]} locale="en" currency="UZS" />
    </NextIntlClientProvider>,
  );
  return [...html.matchAll(/text-gray-950">([^<]+)</g)].map(([, name]) => name);
};

it('names QR beside the method whose money includes it, 0 too, as Reports does', () => {
  expect(names({ qr_income: 616_000, qr_kind: 'auto' })).toEqual(['Cash', 'Terminal + QR Code', 'Card']);
  expect(names({ qr_income: 0, qr_kind: 'manual' })).toEqual(['Cash', 'Terminal + QR Code', 'Card']);
  // No amount among it: before the field, and not counted.
  for (const qr of [{}, { qr_income: null, qr_kind: null }, { qr_income: null, qr_kind: 'auto' }]) expect(names(qr)).toEqual(['Cash', 'Terminal', 'Card']);
});
