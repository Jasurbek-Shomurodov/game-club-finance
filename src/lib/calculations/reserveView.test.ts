import { describe, expect, it } from 'vitest';
import { dollarsForMonth, type MoneyExchangeRow } from './moneyExchanges';
import {
  dollarReserveEntries,
  reserveBalances,
  reserveHoldingsOn,
  reserveMonthMoves,
  reserveSumsHeld,
  type ReserveLedgerEntry,
  type ReservePaidExpense,
} from './ownerReserve';
import { buildReserveView, type ReserveViewLedgers } from './reserveView';
import type { OwnerReserveWithdrawal } from '@/types';

/**
 * Golden test for the reserve's figures moving into one use case
 * (docs/plans/unified-repositories-use-cases.md, slice 4a). Each oracle below
 * is the expression a surface computed itself on 13 December 2026 (HEAD
 * 88fa849), copied verbatim with its variable names bound to the ledgers:
 * `buildReserveView` must give every one of them, to the last bit.
 */

type Ledgers = ReserveViewLedgers & {
  reserveEntries: ReserveLedgerEntry[];
  reserveExpenses: ReservePaidExpense[];
  exchangeRows: MoneyExchangeRow[];
  dollarExpenses: { id: string; date: string; amount: number; payment_method: 'usd'; usd_amount: number; usd_rate: number }[];
  reserveWithdrawals: OwnerReserveWithdrawal[];
};

// --- The oracles: verbatim copies of the old surface code. ---

/** DashboardPage.tsx: the Reserve card's figure and its note, for the picked month. */
function oldDashboard(reserveData: Ledgers, month: string, reserveDate: string) {
  const reserveHoldings = reserveHoldingsOn(reserveData, reserveDate);
  const reserveMoves = reserveMonthMoves(reserveData.reserveEntries, reserveData.reserveExpenses, month, reserveDate, reserveData.reserveWithdrawals);
  return { reserveHoldings, reserveMoves };
}

/** ReservePage.tsx: its balances, UZS account and USD account. */
function oldReservePage({ reserveEntries, reserveExpenses, exchangeRows, dollarExpenses, reserveWithdrawals }: Ledgers, businessToday: string) {
  const currentMonth = businessToday.slice(0, 7);
  const balances = reserveBalances(reserveEntries, reserveExpenses, reserveWithdrawals);
  const dollarsHeld = dollarsForMonth(exchangeRows, currentMonth, dollarExpenses).heldUsd;
  const sumsHeld = reserveSumsHeld(balances);
  return { balances, dollarsHeld, sumsHeld };
}

/** MoneyTakenPage.tsx: Owner Profit's Reserve card. */
function oldOwnerProfitCard({ reserveEntries, reserveExpenses, exchangeRows, dollarExpenses, reserveWithdrawals }: Ledgers, businessToday: string) {
  const currentMonth = businessToday.slice(0, 7);
  const reserveHeld = reserveBalances(reserveEntries, reserveExpenses, reserveWithdrawals);
  const dollarsHeldNow = dollarsForMonth(exchangeRows, currentMonth, dollarExpenses).heldUsd;
  return { sums: reserveSumsHeld(reserveHeld), dollars: dollarsHeldNow };
}

/** assistant/loaders.ts: the outlook's reserveSums. */
function oldAssistant(data: Ledgers) {
  return reserveSumsHeld(reserveBalances(data.reserveEntries, data.reserveExpenses, data.reserveWithdrawals));
}

/** sendDailyFinanceReport.ts `getMoneyWhereaboutsRows`: the reserve's holdings at the end of the report date. */
function oldTelegram(reserve: Ledgers, businessDate: string) {
  return reserveHoldingsOn(reserve, businessDate);
}

// --- Ledgers to compare on. ---

/** A small seeded generator, so a failure names the ledgers that broke and repeats. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (max: number) => Math.floor(next() * (max + 1));
  const pick = <T,>(items: readonly T[]): T => items[int(items.length - 1)];
  return { next, int, pick };
}

/** Days over three months, the 1st and the last day of each among them. */
const DAYS = ['2026-09-01', '2026-09-17', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-15', '2026-10-31', '2026-11-01', '2026-11-12', '2026-11-30'];
const at = (date: string) => `${date}T09:00:00Z`;

/**
 * Generated ledgers as the repository returns them: deposits and returns on
 * both sides (some recorded before 162, with no entry date), dollars bought
 * and sold (which the repository turns into USD-account entries), purchases
 * on both sides at fractional amounts, USD-account purchases and what the
 * owner took home.
 */
function generatedLedgers(seed: number): Ledgers {
  const g = generator(seed);
  const amount = () => (g.int(3) === 0 ? g.int(900_000) + 0.5 : g.int(900) * 1_000);
  const entries: ReserveLedgerEntry[] = Array.from({ length: g.int(8) }, (_, i) => {
    const date = g.pick(DAYS);
    const source = g.pick(['game_club', 'bar'] as const);
    return {
      id: `r${i}`, club_id: 'club', kind: g.pick(['deposit', 'deposit', 'return'] as const), period_month: `${date.slice(0, 7)}-01`, source,
      payment_method: source === 'bar' ? null : g.pick(['cash', 'terminal', 'card', 'playstation'] as const), amount: amount(), comment: null,
      collection_date: null, entry_date: g.int(4) === 0 ? null : date, created_by: 'u', created_at: at(g.pick(DAYS)),
    };
  });
  const exchangeRows: MoneyExchangeRow[] = Array.from({ length: g.int(4) }, (_, i) => {
    const bought = g.int(2) > 0;
    const usd = g.int(300) + (g.int(1) ? 0.25 : 0);
    const rate = 12_000 + g.int(800);
    return {
      id: `x${i}`, date: g.pick(DAYS), from_method: bought ? 'cash' : 'usd', to_method: bought ? 'usd' : g.pick(['cash', 'card'] as const),
      from_amount: bought ? usd * rate : usd, to_amount: bought ? usd : usd * rate, rate, created_at: at('2026-09-01'),
    };
  });
  const dollarExpenses = Array.from({ length: g.int(3) }, (_, i) => {
    const usd = g.int(40) + 1;
    return { id: `d${i}`, date: g.pick(DAYS), amount: usd * 12_500, payment_method: 'usd' as const, usd_amount: usd, usd_rate: 12_500 };
  });
  const reserveExpenses: ReservePaidExpense[] = [
    ...Array.from({ length: g.int(5) }, (_, i): ReservePaidExpense => {
      const date = g.pick(DAYS);
      return {
        id: `e${i}`, date, amount: amount(), payment_source: g.pick(['game_club', 'bar', null] as const),
        payment_method: g.pick(['cash', 'terminal', 'card', 'playstation', 'bank'] as const), category: 'equipment', comment: null, created_at: at(date),
      };
    }),
    // The repository reads dollar expenses as reserve purchases too (143).
    ...dollarExpenses.map((row): ReservePaidExpense => ({
      id: row.id, date: row.date, amount: row.amount, payment_source: 'game_club', payment_method: 'usd', category: 'equipment',
      comment: null, created_at: at(row.date), usd_amount: row.usd_amount, usd_rate: row.usd_rate,
    })),
  ];
  const reserveWithdrawals: OwnerReserveWithdrawal[] = Array.from({ length: g.int(2) }, (_, i) => {
    const takenOn = g.pick(DAYS);
    return { id: `w${i}`, club_id: 'club', amount: g.int(200) * 1_000, comment: null, taken_on: takenOn, period_month: `${takenOn.slice(0, 7)}-01`, created_by: 'u', created_at: at(takenOn) };
  });
  return {
    reserveEntries: [...entries, ...dollarReserveEntries(exchangeRows, 'club')],
    reserveExpenses,
    exchangeRows,
    dollarExpenses,
    reserveWithdrawals,
    reserveSupported: true,
  };
}

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
/** The day the surfaces count at: a month's first and last day, and one inside it. */
const AS_OF = ['2026-10-01', '2026-10-15', '2026-10-31', '2026-11-30'];

describe('golden: buildReserveView returns what each surface computed', () => {
  it.each(AS_OF)('on 300 generated ledgers, at %s', (asOf) => {
    for (const seed of SEEDS) {
      const ledgers = generatedLedgers(seed);
      const view = buildReserveView(ledgers, { asOf });
      const month = asOf.slice(0, 7);
      const context = `seed ${seed}`;

      const dashboard = oldDashboard(ledgers, month, asOf);
      expect(view.on, context).toStrictEqual(dashboard.reserveHoldings);
      expect(view.monthMoves, context).toStrictEqual(dashboard.reserveMoves);

      const reservePage = oldReservePage(ledgers, asOf);
      expect(view.balances, context).toStrictEqual(reservePage.balances);
      expect(Object.is(view.sumsHeld, reservePage.sumsHeld), context).toBe(true);
      expect(Object.is(view.dollarsHeld, reservePage.dollarsHeld), context).toBe(true);

      const card = oldOwnerProfitCard(ledgers, asOf);
      expect([view.sumsHeld, view.dollarsHeld], context).toStrictEqual([card.sums, card.dollars]);

      expect(Object.is(view.sumsHeld, oldAssistant(ledgers)), context).toBe(true);
      expect(view.on, context).toStrictEqual(oldTelegram(ledgers, asOf));
    }
  });

  it('keeps the ledgers it was built from and the day, and says whether the reserve exists', () => {
    const ledgers = generatedLedgers(7);
    const view = buildReserveView(ledgers, { asOf: '2026-11-30' });
    expect(view.ledgers).toBe(ledgers);
    expect(view.asOf).toBe('2026-11-30');
    expect(view.supported).toBe(true);
    expect(buildReserveView({ ...ledgers, reserveSupported: false }, { asOf: '2026-11-30' }).supported).toBe(false);
  });

  it('the UZS account over every row equals the one at the end of a day once no row is dated after that day', () => {
    // The Reserve page, Owner Profit and the assistant count every row read; the Dashboard and Telegram count
    // through the day. The ledgers are read through the business today, so on it the two are one figure.
    for (const seed of SEEDS) {
      const view = buildReserveView(generatedLedgers(seed), { asOf: DAYS[DAYS.length - 1] });
      expect(view.sumsHeld, `seed ${seed}`).toBe(view.on.sums);
      expect(view.dollarsHeld, `seed ${seed}`).toBe(view.on.usd);
    }
  });

  it('counts a row dated after the day in the UZS account over every row, never in the day\'s figure', () => {
    const ledgers: Ledgers = {
      ...generatedLedgers(1),
      reserveEntries: [{ id: 'later', club_id: 'club', kind: 'deposit', period_month: '2026-12-01', source: 'bar', payment_method: null, amount: 1_000, comment: null, collection_date: null, entry_date: '2026-12-02', created_by: 'u', created_at: at('2026-12-02') }],
      reserveExpenses: [],
      reserveWithdrawals: [],
    };
    const view = buildReserveView(ledgers, { asOf: '2026-11-30' });
    expect(view.sumsHeld - view.on.sums).toBe(1_000);
  });
});
