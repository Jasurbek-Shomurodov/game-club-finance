import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { OwnerProfitCarryover, OwnerReserveEntry, OwnerReserveWithdrawal, OwnerWithdrawal } from '@/types';
import type { CashShortageSummary } from '@/lib/calculations/cashShortages';
import type { InvestmentRow } from '@/lib/calculations/ownerProfitSnapshot';
import { reserveWithdrawnForMonth } from '@/lib/calculations/ownerReserve';
import {
  WithdrawalHistory,
  buildHistoryRows,
  groupHistoryRowsByCategory,
  historyCategoryFigures,
  linkedHistoryRows,
  type HistoryCategoryData,
  type HistoryRow,
  type ListRow,
} from './WithdrawalHistory';

const withdrawal = (id: string, source: OwnerWithdrawal['source'], amount: number): OwnerWithdrawal => ({
  id, club_id: 'club', period_month: '2026-11-01', source, payment_method: source === 'game_club' ? 'cash' : null,
  amount, comment: null, created_by: 'u', created_at: '2026-11-10T10:00:00Z', updated_at: '2026-11-10T10:00:00Z',
});

const deposit = (id: string, source: OwnerReserveEntry['source'], amount: number): OwnerReserveEntry => ({
  id, club_id: 'club', kind: 'deposit', period_month: '2026-11-01', source, payment_method: source === 'game_club' ? 'cash' : null,
  amount, comment: null, collection_date: null, entry_date: '2026-11-12', created_by: 'u', created_at: '2026-11-12T10:00:00Z',
} as OwnerReserveEntry);

const withdrawals = [withdrawal('w1', 'game_club', 1_000_000), withdrawal('w2', 'bar', 400_000)];
const investments: InvestmentRow[] = [
  { date: '2026-11-05', amount: 300_000, payment_source: 'game_club' },
  { date: '2026-11-06', amount: 70_000, payment_source: 'bar' },
];
const reserveEntries = [deposit('r1', 'game_club', 250_000), deposit('r2', 'bar', 40_000)];
const shortage: CashShortageSummary = {
  shortage: {
    id: 's1', club_id: 'club', date: '2026-08-14', payment_source: 'game_club', payment_method: 'cash', amount: 55_000,
    reason: 'unknown', employee_id: null, comment: 'till short', created_by: 'u', created_at: '2026-08-14T10:00:00Z',
  },
  recovered: 0,
  lost: 55_000,
};
const rows: HistoryRow[] = withdrawals.map((item) => ({ kind: 'withdrawal', id: item.id, month: '2026-11', withdrawal: item }));

function render(historyRows: HistoryRow[] = rows, shortages?: CashShortageSummary[], reserveWithdrawals: OwnerReserveWithdrawal[] = []) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WithdrawalHistory
          rows={historyRows}
          currentMonth="2026-11"
          withdrawals={withdrawals}
          reserveWithdrawals={reserveWithdrawals}
          investments={investments}
          reserveEntries={reserveEntries}
          shortages={shortages}
          isOwner={false}
          deletingId={null}
          deleteDisabled={false}
          methodLabel={(method) => method}
          deleteLabel={(row) => row.id}
          onDelete={() => undefined}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('WithdrawalHistory under "All"', () => {
  it('adds only what was withdrawn across Game Club and Bar; invested and reserved stay per side', () => {
    const html = render();
    // Withdrawn is the one combined figure.
    expect(html).toContain('1 400 000');
    // Each side's own invested and reserved figures.
    for (const figure of ['300 000', '70 000', '250 000', '40 000']) expect(html).toContain(figure);
    // Never the two sides added together.
    expect(html).not.toContain('370 000');
    expect(html).not.toContain('290 000');
  });
});

describe('WithdrawalHistory months', () => {
  it('lists a month that has only investments and reserve entries, with those entries', () => {
    // No withdrawals or carryovers at all: November still gets its month group.
    const html = render([]);
    expect(html).not.toContain('No profit has been withdrawn yet.');
    expect(html).toContain('aria-label="November 2026"');
    expect(html).toContain('4 entries');
  });

  it('puts investments and shortages in their date month and reserve entries in their profit month', () => {
    const linked = linkedHistoryRows(
      [{ date: '2026-10-31', amount: '5000', payment_source: null }],
      [{ ...deposit('r9', 'bar', 10), period_month: '2026-09-01', entry_date: '2026-10-02' }],
      [shortage],
    );
    expect(linked).toEqual([
      { kind: 'investment', id: 'investment:0', month: '2026-10', date: '2026-10-31', source: 'game_club', amount: 5000 },
      expect.objectContaining({ kind: 'reserve', id: 'r9', month: '2026-09' }),
      expect.objectContaining({ kind: 'shortage', id: 's1', month: '2026-08' }),
    ]);
  });

  it('shows the month shortage per side only when shortages are loaded', () => {
    expect(render([])).not.toContain('Shortage');
    const html = render([], [{ ...shortage, shortage: { ...shortage.shortage, date: '2026-11-03' } }]);
    expect(html).toContain('Shortage');
    expect(html).toContain('55 000');
    expect(html).toContain('5 entries');
  });
});

describe('WithdrawalHistory reserve withdrawals (218)', () => {
  const fromReserve: OwnerReserveWithdrawal = {
    id: 'rw1', club_id: 'club', amount: 1_200_000, comment: 'took it home today', taken_on: '2026-11-20',
    period_month: '2026-11-01', created_by: 'u', created_at: '2026-11-20T10:00:00Z',
  };
  const withReserveRow: HistoryRow[] = [...rows, { kind: 'reserveWithdrawal', id: 'rw1', month: '2026-11', withdrawal: fromReserve }];

  it('counts them by the day taken', () => {
    expect(reserveWithdrawnForMonth([fromReserve], '2026-11')).toBe(1_200_000);
    expect(reserveWithdrawnForMonth([fromReserve], '2026-10')).toBe(0);
  });

  it('shows the month\'s "From reserve" apart and keeps it out of what was withdrawn', () => {
    const html = render(withReserveRow, undefined, [fromReserve]);
    expect(html).toContain('From reserve');
    expect(html).toContain('1 200 000');
    expect(html).toContain('1 400 000');
    expect(html).not.toContain('2 600 000');
    // Listed in its month beside the two withdrawals and four linked entries.
    expect(html).toContain('7 entries');
  });

  it('shows no "From reserve" line when nothing was taken from the reserve', () => {
    expect(render()).not.toContain('From reserve');
  });
});

describe('WithdrawalHistory categories inside an open month', () => {
  const carry: OwnerProfitCarryover = {
    id: 'c1', club_id: 'club', from_month: '2026-11-01', to_month: '2026-12-01', source: 'bar', payment_method: null,
    amount: 90_000, comment: null, created_by: 'u', created_at: '2026-11-30T10:00:00Z',
  };
  const fromReserve: OwnerReserveWithdrawal = {
    id: 'rw1', club_id: 'club', amount: 1_200_000, comment: null, taken_on: '2026-11-20',
    period_month: '2026-11-01', created_by: 'u', created_at: '2026-11-20T10:00:00Z',
  };
  const monthShortage: CashShortageSummary = { ...shortage, shortage: { ...shortage.shortage, date: '2026-11-03' } };
  const returned: OwnerReserveEntry = { ...deposit('r3', 'game_club', 50_000), kind: 'return' } as OwnerReserveEntry;
  const data: HistoryCategoryData = {
    withdrawals,
    reserveWithdrawals: [fromReserve],
    carryovers: [carry],
    investments,
    reserveEntries: [...reserveEntries, returned],
    shortages: [monthShortage],
  };
  const linked = linkedHistoryRows(investments, data.reserveEntries, data.shortages);
  // Mixed the way the month list sorts them: by date, not by category.
  const monthRows: ListRow[] = [
    linked[0],
    rows[0],
    { kind: 'carryover', id: 'c1', month: '2026-11', carryover: carry },
    linked[2],
    { kind: 'reserveWithdrawal', id: 'rw1', month: '2026-11', withdrawal: fromReserve },
    linked[5],
    rows[1],
    linked[1],
    linked[3],
    linked[4],
  ];

  it('groups a month\'s rows in the fixed category order, keeping row order and leaving empty categories out', () => {
    const groups = groupHistoryRowsByCategory(monthRows);
    expect(groups.map((group) => group.category)).toEqual(['withdrawal', 'reserveWithdrawal', 'carryover', 'reserve', 'investment', 'shortage']);
    expect(groups.map((group) => group.rows.length)).toEqual([2, 1, 1, 3, 2, 1]);
    expect(groups[0].rows.map((row) => row.id)).toEqual(['w1', 'w2']);
    expect(groups[4].rows).toEqual([linked[0], linked[1]]);
    expect(groupHistoryRowsByCategory([rows[1], linked[0]]).map((group) => group.category)).toEqual(['withdrawal', 'investment']);
    expect(groupHistoryRowsByCategory([])).toEqual([]);
  });

  it('gives each category one figure per side with entries, never Game Club and Bar added together', () => {
    const figures = (category: Parameters<typeof historyCategoryFigures>[0], shown: readonly ListRow[]) => historyCategoryFigures(
      category, '2026-11', shown, data,
    );
    const groups = Object.fromEntries(groupHistoryRowsByCategory(monthRows).map((group) => [group.category, group.rows]));
    expect(figures('withdrawal', groups.withdrawal)).toEqual([{ side: 'game_club', amount: 1_000_000 }, { side: 'bar', amount: 400_000 }]);
    expect(figures('investment', groups.investment)).toEqual([{ side: 'game_club', amount: 300_000 }, { side: 'bar', amount: 70_000 }]);
    // Reserve is net: the Game Club's 50 000 return comes off its 250 000 deposit.
    expect(figures('reserve', groups.reserve)).toEqual([{ side: 'game_club', amount: 200_000 }, { side: 'bar', amount: 40_000 }]);
    // Only the sides that have entries in the category.
    expect(figures('carryover', groups.carryover)).toEqual([{ side: 'bar', amount: 90_000 }]);
    expect(figures('shortage', groups.shortage)).toEqual([{ side: 'game_club', amount: 55_000 }]);
    // Reserve withdrawals belong to no side: one figure.
    expect(figures('reserveWithdrawal', groups.reserveWithdrawal)).toEqual([{ side: null, amount: 1_200_000 }]);
    // Under one side's filter only that side's rows are shown, so only its figure.
    expect(figures('withdrawal', [rows[1]])).toEqual([{ side: 'bar', amount: 400_000 }]);
  });

  it('starts every month and category collapsed', () => {
    const html = render([...rows, { kind: 'carryover', id: 'c1', month: '2026-11', carryover: carry }]);
    expect(html).not.toContain('Moved to next month');
    expect(html).not.toContain('aria-expanded="true"');
  });
});

describe('buildHistoryRows', () => {
  it('puts each entry in its month, newest month and newest entry first', () => {
    const october = { ...withdrawal('w0', 'game_club', 5), period_month: '2026-10-01', created_at: '2026-11-02T10:00:00Z' };
    const later = { ...withdrawal('w3', 'bar', 7), created_at: '2026-11-11T10:00:00Z' };
    const carried: OwnerProfitCarryover = {
      id: 'c1', club_id: 'club', from_month: '2026-10-01', to_month: '2026-11-01', source: 'bar', payment_method: null,
      amount: 9, comment: null, created_by: 'u', created_at: '2026-10-31T10:00:00Z',
    };
    // Taken in December for no month's profit: listed in December.
    const fromReserve: OwnerReserveWithdrawal = {
      id: 'rw1', club_id: 'club', amount: 3, comment: null, taken_on: '2026-12-01',
      period_month: '2026-11-01', created_by: 'u', created_at: '2026-12-01T10:00:00Z',
    };
    const built = buildHistoryRows([october, withdrawals[0], later], [carried], [fromReserve]);
    expect(built.map((row) => [row.kind, row.id, row.month])).toEqual([
      ['reserveWithdrawal', 'rw1', '2026-12'],
      ['withdrawal', 'w3', '2026-11'],
      ['withdrawal', 'w1', '2026-11'],
      ['withdrawal', 'w0', '2026-10'],
      ['carryover', 'c1', '2026-10'],
    ]);
  });
});
