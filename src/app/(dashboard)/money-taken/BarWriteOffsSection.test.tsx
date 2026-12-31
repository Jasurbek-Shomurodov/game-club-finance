import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { monthShortageChargeTotals, type ShortageChargeTotals } from '@/lib/calculations/shortageCharges';
import { summarizeStockWriteOffs, type StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import { BarWriteOffsSection, barWriteOffChargeRow } from './BarWriteOffsSection';

const rows: StockWriteOffCountRow[] = [
  { date: '2026-12-08', product_id: 'cola', adjustment_quantity: -10, adjustment_reason: 'shortage', cost_price: 6_000, products: { name: 'Cola' } },
  { date: '2026-12-09', product_id: 'milk', adjustment_quantity: -2, adjustment_reason: 'expired', cost_price: 4_000, products: { name: 'Milk' } },
];

function render(charges: ShortageChargeTotals | null, writeOffs: StockWriteOffCountRow[] = rows, month = '2026-12', chargeCredit = 0) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <BarWriteOffsSection month={month} currentMonth="2026-12" summary={summarizeStockWriteOffs(writeOffs, new Map([['sugar', 'g']]))} charges={charges} chargeCredit={chargeCredit} />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('BarWriteOffsSection', () => {
  it('shows the owner what the charges took off bar cost, what is left in it and what staff repaid so far, each opening Write-offs this month', () => {
    // 60 000 of shortages at cost; 90 000 charged at sale price (credit capped at the cost), 25 000 of it repaid.
    const charges = monthShortageChargeTotals(60_000, [{ salaryEntryId: 'e1', amount: 90_000, chargeAmount: 90_000 }], { e1: 25_000 });
    const html = render(charges, rows, '2026-12', 60_000);
    expect(html).toContain('Shortages charged to staff');
    // Loss at cost 68 000 · Charged to staff −60 000 · Left in bar cost 8 000 · Repaid so far 25 000 of 90 000.
    for (const text of ['Charged to staff', '−60 000', 'Left in bar cost', '8 000', 'Repaid so far', '25 000', 'of 90 000 UZS charged']) expect(html).toContain(text);
    expect(html).not.toContain('Still lost');
    expect(html.match(/href="\/write-offs"/g)).toHaveLength(3);
    // The month's loss stays the write-off cost, never lowered by what was charged (OWN-R17).
    expect(html).toContain('Loss at cost');
    expect(html).toContain('68 000');
    // "All write-offs" still opens the month on Reports.
    expect(html).toContain('href="/reports?from=2026-12-01&amp;to=2026-12-31&amp;view=writeOffs"');
  });

  it('shows grams beside the pieces, and a reason that has only grams (263)', () => {
    const sugar = (reason: string) => ({ date: '2026-12-10', product_id: 'sugar', adjustment_quantity: -200, adjustment_reason: reason, cost_price: 10, products: { name: 'Sugar' } });
    const html = render(null, [rows[0], sugar('shortage'), { ...sugar('expired'), date: '2026-12-11' }]);
    expect(html).toContain('· 10 pcs + 200 g<');
    expect(html).toContain('· 200 g<');
  });

  it('opens a past month\'s charges on Reports, where Write-offs cannot go', () => {
    const charges = monthShortageChargeTotals(60_000, [{ salaryEntryId: 'e1', amount: 90_000, chargeAmount: 90_000 }], {});
    const html = render(charges, rows, '2026-11');
    expect(html).not.toContain('href="/write-offs"');
    // Three tiles and "All write-offs", all on November's write-offs.
    expect(html.match(/href="\/reports\?from=2026-11-01&amp;to=2026-11-30&amp;view=writeOffs"/g)).toHaveLength(4);
  });

  it('keeps the card without a charge row when the charges cannot be read, before 215, or with none charged', () => {
    const part = { chargeId: 'c1', batchId: 'b1', salaryEntryId: 'e1', employeeId: 'izzat', employeeName: 'Izzat', basis: 'sale' as const, units: 1, value: 9_000, amount: 9_000, chargeAmount: 9_000, entryDate: '2026-12-08', createdAt: 't' };
    const ledger = { supported: true, rows: [{ date: '2026-12-08', productId: 'cola', chargedUnits: 1, chargedValue: 9_000, chargedAmount: 9_000, charges: [part] }], recovered: { e1: 4_000 } };
    expect(barWriteOffChargeRow(ledger, false, 60_000)).toEqual({ charged: 9_000, recovered: 4_000, stillLost: 56_000 });
    expect(barWriteOffChargeRow(ledger, true, 60_000)).toBeNull();
    expect(barWriteOffChargeRow({ ...ledger, supported: false }, false, 60_000)).toBeNull();
    expect(barWriteOffChargeRow({ ...ledger, rows: [] }, false, 60_000)).toBeNull();
    // With no charge row the write-offs and their loss still show.
    const html = render(barWriteOffChargeRow(ledger, true, 60_000));
    expect(html).toContain('Loss at cost');
    expect(html).toContain('68 000');
  });

  it('shows no charge row when nothing was charged, before migration 215, or in a month without write-offs', () => {
    for (const html of [render(null), render({ charged: 0, recovered: 0, stillLost: 60_000 }), render({ charged: 5_000, recovered: 0, stillLost: 0 }, [])]) {
      expect(html).not.toContain('Shortages charged to staff');
      expect(html).not.toContain('href="/write-offs"');
    }
    expect(render(null, [])).toContain('No bar write-offs this month');
  });
});
