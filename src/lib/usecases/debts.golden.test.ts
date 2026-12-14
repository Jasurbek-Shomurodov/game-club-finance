import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { summarizeDebtors } from '@/lib/calculations/dashboardAttention';
import {
  calculateRemainingDebt,
  debtAgeDays,
  getDebtStatus,
  isOverdueDebtAge,
  latestPaymentDateByDebt,
  openDebtsByPerson,
  summarizeDebts,
} from '@/lib/calculations/debt';
import { buildDebtsPeriodView, debtsAddedInRange, debtsOpenOn, type DebtsPeriodFilter } from '@/lib/calculations/debtPeriod';
import { sumDebtIncome } from '@/lib/calculations/clubMoney';
import {
  buildDebtsView,
  calculateOutstandingDebtsAsOf,
  debtsOpenAsOf,
  debtsStillOwed,
  namedDebtors,
  type DashboardDebtRow,
  type LaterDebtPaymentRow,
} from '@/lib/calculations/debtsView';
import type { NewDebt } from '@/types';
import { loadDebtPaidDates, loadDebtors, loadDebtsAsOf } from './debts';

/**
 * Golden test for debts moving into one repository and one use case
 * (docs/plans/unified-repositories-use-cases.md, slice 6). The oracles are the
 * figure code as it stood at HEAD 64e4a2d, copied verbatim below: the Debts
 * page's memo chain (`DebtsPage.tsx`), the Dashboard's active debts
 * (`calculations/dashboardSnapshot.ts`, with its `debtsOpenAsOf`), the
 * Telegram report's `calculateOutstandingDebtsAsOf` (`telegram/dailyFinanceReport.ts`)
 * and `getDebtRows` (`telegram/sendDailyFinanceReport.ts`), the command
 * palette's debtors (`supabase/commandSearch.ts`) and Daily Cash's debt income
 * (`supabase/dailyCashSummary.ts`). On 300 generated ledgers every new
 * function gives what the old code gave, to the last digit.
 */

// ---- Oracles: the old code, verbatim ----------------------------------------------------------

/** DebtsPage.tsx: the headline cards, lists, person totals and ages. */
function oldDebtsPage(debts: NewDebt[], businessToday: string) {
  const unpaid = debts.filter((d) => d.status !== 'paid');
  const paid = debts.filter((d) => d.status === 'paid');
  const personTotals = openDebtsByPerson(unpaid);
  const oldestUnpaid = unpaid.reduce<NewDebt | null>((oldest, debt) => (!oldest || debt.date < oldest.date ? debt : oldest), null);
  const overdueCount = unpaid.filter((debt) => isOverdueDebtAge(debtAgeDays(debt.date, businessToday))).length;
  const { outstandingTotal, debtorCount, paidTotal } = summarizeDebts(debts);
  return {
    unpaid,
    paid,
    personTotals,
    oldestUnpaid,
    oldestAge: oldestUnpaid ? debtAgeDays(oldestUnpaid.date, businessToday) : null,
    overdueCount,
    outstandingTotal,
    debtorCount,
    paidTotal,
  };
}

/** DebtsPage.tsx: the dated card. */
function oldPeriodView(debts: NewDebt[], laterRows: LaterDebtPaymentRow[], periodFilter: DebtsPeriodFilter | null) {
  if (!periodFilter) return null;
  return periodFilter.kind === 'added'
    ? debtsAddedInRange(debts, periodFilter)
    : debtsOpenOn(debts, laterRows, periodFilter.asOf);
}

/** calculations/dashboardSnapshot.ts: debtsOpenAsOf. */
function oldDebtsOpenAsOf<T extends DashboardDebtRow>(
  debts: readonly T[],
  laterPayments: readonly LaterDebtPaymentRow[],
  asOf: string,
): T[] {
  const paidLater = new Map<string, number>();
  for (const payment of laterPayments) {
    if (payment.date <= asOf) continue;
    paidLater.set(payment.debt_id, (paidLater.get(payment.debt_id) ?? 0) + Number(payment.amount ?? 0));
  }
  const seen = new Set<string>();
  const open: T[] = [];
  for (const debt of debts) {
    if (seen.has(debt.id)) continue;
    seen.add(debt.id);
    if (debt.date > asOf) continue;
    const amount = Number(debt.amount ?? 0);
    const liveRemaining = debt.status === 'paid' ? 0 : Number(debt.remaining_amount ?? 0);
    const remaining = Math.max(0, Math.min(amount, liveRemaining + (paidLater.get(debt.id) ?? 0)));
    if (remaining <= 0) continue;
    open.push({ ...debt, remaining_amount: remaining, status: getDebtStatus(amount, amount - remaining) });
  }
  return open;
}

/** calculations/dashboardSnapshot.ts: buildDashboardDataFromSnapshot's active debts. */
function oldDashboardActiveDebts(
  period: 'currentMonth' | 'lastMonth',
  payload: { debtRows: DashboardDebtRow[]; laterPaidDebts?: DashboardDebtRow[]; laterDebtPayments?: LaterDebtPaymentRow[] },
  range: { to: string },
) {
  return period === 'lastMonth'
    ? oldDebtsOpenAsOf([...payload.debtRows, ...(payload.laterPaidDebts ?? [])], payload.laterDebtPayments ?? [], range.to)
    : payload.debtRows.filter((debt) => debt.status !== 'paid');
}

interface OldReportDebtRow { id?: string; date?: string; amount?: number; remaining_amount: number; status: string }

/** telegram/dailyFinanceReport.ts: calculateOutstandingDebtsAsOf. */
function oldCalculateOutstandingDebtsAsOf(
  debtRows: OldReportDebtRow[],
  laterPaymentRows: LaterDebtPaymentRow[],
  businessDate: string,
): number {
  const laterPaidByDebt = laterPaymentRows.reduce((map, payment) => {
    if (payment.date > businessDate) {
      map.set(payment.debt_id, (map.get(payment.debt_id) ?? 0) + Number(payment.amount ?? 0));
    }
    return map;
  }, new Map<string, number>());

  return debtRows.reduce((sum, debt) => {
    if (debt.date && debt.date > businessDate) return sum;
    const liveRemaining = debt.status === 'paid' ? 0 : Number(debt.remaining_amount ?? 0);
    const outstanding = liveRemaining + (debt.id ? laterPaidByDebt.get(debt.id) ?? 0 : 0);
    const principal = debt.amount === undefined ? Number.POSITIVE_INFINITY : Number(debt.amount);
    return sum + Math.max(0, Math.min(outstanding, principal));
  }, 0);
}

/** supabase/commandSearch.ts: the debtors list. */
function oldCommandDebtors(rows: DashboardDebtRow[]) {
  return summarizeDebtors(rows)
    .filter((debtor) => debtor.name)
    .map((debtor) => ({ name: debtor.name, remaining: debtor.remaining }));
}

/** supabase/dailyCashSummary.ts: a day's debt income. */
const oldDayDebtIncome = (rows: { amount: number }[]) => rows.reduce((sum, row) => sum + Number(row.amount), 0);

// ---- Generated ledgers -----------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const NAMES = ['Ali', ' ali ', 'Bek', 'BEK', 'Аброр', 'Dilshod  Karimov', '', 'Guest'];
const iso = (day: number) => new Date(Date.UTC(2026, 8, 1 + day)).toISOString().slice(0, 10);

interface Ledger {
  debts: NewDebt[];
  payments: (LaterDebtPaymentRow & { id: string })[];
  today: string;
}

function ledger(seed: number): Ledger {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const count = Math.floor(next() * 14);
  const debts: NewDebt[] = [];
  const payments: Ledger['payments'] = [];
  for (let index = 0; index < count; index += 1) {
    const amount = Math.round(next() * 40) * 25_000 + (next() < 0.1 ? 0.5 : 0);
    const date = iso(Math.floor(next() * 90));
    let paid = 0;
    for (let p = Math.floor(next() * 3); p > 0 && paid < amount; p -= 1) {
      const part = Math.min(amount - paid, Math.round(next() * 20) * 25_000 || 25_000);
      paid += part;
      payments.push({ id: `p${index}-${p}`, debt_id: `d${index}`, date: iso(Math.min(119, Math.floor(next() * 120))), amount: part });
    }
    // A stored balance out of step now and then, as a hand-edited old row could be.
    const remaining = next() < 0.05 ? amount - paid + 1 : amount - paid;
    debts.push({
      id: `d${index}`, club_id: 'club', person_name: pick(NAMES), date, amount, paid_amount: paid,
      remaining_amount: remaining, category: 'other', comment: null,
      status: paid >= amount ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      created_by: null, created_at: `${date}T10:00:00Z`, updated_at: `${date}T10:00:00Z`,
    });
  }
  // Read newest first, as the page reads them.
  debts.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return { debts, payments, today: iso(60 + Math.floor(next() * 60)) };
}

const LEDGERS = Array.from({ length: 300 }, (_, seed) => ledger(seed + 1));

describe('debts: the new code gives what the old code gave (300 generated ledgers)', () => {
  it("the Debts page's cards, lists, person totals and ages (buildDebtsView)", () => {
    for (const { debts, today } of LEDGERS) {
      const old = oldDebtsPage(debts, today);
      const view = buildDebtsView(debts, { today });
      expect({
        unpaid: view.unpaid,
        paid: view.paid,
        personTotals: view.personTotals,
        oldestUnpaid: view.oldestUnpaid,
        oldestAge: view.oldestAgeDays,
        overdueCount: view.overdueCount,
        ...view.summary,
      }).toEqual(old);
    }
  });

  it("the Debts page's dated card (buildDebtsPeriodView), added and open on a day", () => {
    for (const { debts, payments, today } of LEDGERS) {
      const filters: (DebtsPeriodFilter | null)[] = [null, { kind: 'added', from: iso(20), to: iso(50) }, { kind: 'openOn', asOf: iso(40) }, { kind: 'openOn', asOf: today }];
      for (const filter of filters) {
        const later = filter?.kind === 'openOn' ? payments.filter((payment) => payment.date > filter.asOf) : [];
        expect(buildDebtsPeriodView(debts, later, filter)).toEqual(oldPeriodView(debts, later, filter));
      }
    }
  });

  it("the Dashboard's active debts, this month and a past one (debtsStillOwed)", () => {
    for (const { debts, payments } of LEDGERS) {
      const monthEnd = iso(45);
      const later = payments.filter((payment) => payment.date > monthEnd);
      const laterIds = new Set(later.map((payment) => payment.debt_id));
      const payload = {
        // The snapshot holds every debt still open and the period's debts.
        debtRows: debts.filter((debt) => debt.status !== 'paid' || debt.date >= iso(30)),
        laterPaidDebts: debts.filter((debt) => debt.status === 'paid' && debt.date <= monthEnd && laterIds.has(debt.id)),
        laterDebtPayments: later,
      };
      expect(debtsStillOwed(payload.debtRows)).toEqual(oldDashboardActiveDebts('currentMonth', payload, { to: monthEnd }));
      expect(debtsStillOwed([...payload.debtRows, ...payload.laterPaidDebts], { day: monthEnd, laterPayments: later }))
        .toEqual(oldDashboardActiveDebts('lastMonth', payload, { to: monthEnd }));
      expect(debtsOpenAsOf(debts, payments, monthEnd)).toEqual(oldDebtsOpenAsOf(debts, payments, monthEnd));
    }
  });

  it("the Telegram report's active debts (calculateOutstandingDebtsAsOf), repeated rows and rows without an id too", () => {
    for (const { debts, payments, today } of LEDGERS) {
      const noId: OldReportDebtRow = { remaining_amount: 70_000, status: 'unpaid' };
      const rows: OldReportDebtRow[] = [...debts, ...debts.slice(0, 2), noId];
      for (const day of [iso(10), iso(45), today]) {
        // Decision D7 (14 Dec 2026): a repeated row counts once, so the old code is given each debt once;
        // a row without an id cannot be matched and still counts.
        expect(calculateOutstandingDebtsAsOf(rows, payments, day)).toBe(oldCalculateOutstandingDebtsAsOf([...debts, noId], payments, day));
        expect(calculateOutstandingDebtsAsOf(rows, payments, day))
          .toBe(debtsOpenAsOf(debts, payments, day).reduce((sum, debt) => sum + debt.remaining_amount, 0) + 70_000);
      }
    }
  });

  it("the command palette's debtors (namedDebtors) and Daily Cash's debt income (sumDebtIncome)", () => {
    for (const { debts } of LEDGERS) {
      const open = debts.filter((debt) => debt.status !== 'paid');
      expect(namedDebtors(open)).toEqual(oldCommandDebtors(open));
      expect(sumDebtIncome(debts)).toBe(oldDayDebtIncome(debts));
    }
  });

  it("the paid list's settled dates (loadDebtPaidDates)", async () => {
    for (const { payments } of LEDGERS.slice(0, 50)) {
      const rows = [...payments].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
      const db = answering(() => ({ data: rows, error: null }));
      await expect(loadDebtPaidDates(db, 'club')).resolves.toEqual(latestPaymentDateByDebt(rows));
    }
  });
});

// ---- The Telegram read: old getDebtRows (with its later-payments read) against loadDebtsAsOf ----

type Result = { data: unknown[] | null; error: unknown };
type Call = [string, unknown[]];

/** A client that answers each read by its filters and logs the reads in order. */
function answering(answer: (calls: Call[], table: string) => Result, log: string[] = []) {
  return {
    from: vi.fn((table: string) => {
      const calls: Call[] = [];
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'neq', 'gt', 'gte', 'lte', 'in', 'order', 'returns']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
      }
      chain.range = (...args: unknown[]) => {
        calls.push(['range', args]);
        log.push(`${table} ${JSON.stringify(calls)}`);
        return Promise.resolve(answer(calls, table));
      };
      return chain;
    }),
  } as unknown as SupabaseClient;
}

/** sendDailyFinanceReport.ts: the later payments and `getDebtRows`, verbatim but for the client's `fetchAllRows` import. */
async function oldTelegramDebts(supabase: SupabaseClient, clubId: string, businessDate: string, windowFrom: string) {
  const { fetchAllRows } = await import('@/lib/supabase/pagination');
  async function getDebtRows(laterPaidDebtIds: string[]): Promise<{ data: OldReportDebtRow[] | null; error: unknown }> {
    const debts = () => supabase
      .from('new_debts')
      .select('id,date,amount,remaining_amount,status')
      .eq('club_id', clubId)
      .lte('date', businessDate);
    const paged = (query: ReturnType<typeof debts>) =>
      fetchAllRows<OldReportDebtRow>(() => query.order('id', { ascending: true }) as never);
    const results = await Promise.all([
      paged(debts().gte('date', windowFrom)),
      paged(debts().neq('status', 'paid')),
      ...(laterPaidDebtIds.length > 0 ? [paged(debts().in('id', laterPaidDebtIds))] : []),
    ]);
    const error = results.find((result) => result.error)?.error ?? null;
    if (error) return { data: null, error };
    const byId = new Map<string, OldReportDebtRow>();
    for (const result of results) {
      for (const row of result.data ?? []) if (row.id) byId.set(row.id, row);
    }
    return { data: Array.from(byId.values()), error: null };
  }
  const later = await fetchAllRows<LaterDebtPaymentRow>(() =>
    supabase
      .from('debt_payments')
      .select('id,debt_id,date,amount')
      .eq('club_id', clubId)
      .gt('date', businessDate)
      .order('date', { ascending: true })
      .order('id', { ascending: true }),
  );
  const debts = later.error
    ? { data: null, error: later.error }
    : await getDebtRows(Array.from(new Set((later.data ?? []).map((payment) => payment.debt_id))));
  return { later, debts };
}

function telegramAnswers({ debts, payments }: Ledger, failing?: 'later' | 'open') {
  return (calls: Call[], table: string): Result => {
    const has = (method: string) => calls.some(([name]) => name === method);
    const arg = (method: string) => calls.find(([name]) => name === method)?.[1][1];
    if (table === 'debt_payments') {
      if (failing === 'later') return { data: null, error: { message: 'later payments unavailable' } };
      return { data: payments.filter((payment) => payment.date > String(arg('gt'))), error: null };
    }
    if (failing === 'open' && has('neq')) return { data: null, error: { message: 'open debts unavailable' } };
    const through = String(arg('lte'));
    let rows = debts.filter((debt) => debt.date <= through);
    if (has('gte')) rows = rows.filter((debt) => debt.date >= String(arg('gte')));
    if (has('neq')) rows = rows.filter((debt) => debt.status !== 'paid');
    if (has('in')) rows = rows.filter((debt) => (arg('in') as string[]).includes(debt.id));
    return { data: rows.map(({ id, date, amount, remaining_amount, status }) => ({ id, date, amount, remaining_amount, status })), error: null };
  };
}

describe("the Telegram report's debt read: loadDebtsAsOf against the old getDebtRows", () => {
  it('makes the same reads, in the same order, and gives the same rows and figure', async () => {
    for (const data of LEDGERS.slice(0, 120)) {
      for (const [asOf, addedFrom] of [[iso(45), iso(14)], [data.today, iso(30)]]) {
        const oldLog: string[] = [];
        const newLog: string[] = [];
        const old = await oldTelegramDebts(answering(telegramAnswers(data), oldLog), 'club', asOf, addedFrom);
        const next = await loadDebtsAsOf(answering(telegramAnswers(data), newLog), 'club', { asOf, addedFrom });
        expect(newLog).toEqual(oldLog);
        expect(next).toEqual({ data: { debts: old.debts.data, laterPayments: old.later.data }, error: null });
        expect(calculateOutstandingDebtsAsOf(next.data!.debts, next.data!.laterPayments, asOf))
          .toBe(oldCalculateOutstandingDebtsAsOf(old.debts.data!, old.later.data!, asOf));
      }
    }
  });

  it('gives the failing read\'s error as it came, as the old code did', async () => {
    const data = LEDGERS[5];
    for (const failing of ['later', 'open'] as const) {
      const old = await oldTelegramDebts(answering(telegramAnswers(data, failing)), 'club', iso(45), iso(14));
      const next = await loadDebtsAsOf(answering(telegramAnswers(data, failing)), 'club', { asOf: iso(45), addedFrom: iso(14) });
      expect(next).toEqual({ data: null, error: old.later.error ?? old.debts.error });
    }
  });
});

describe("the command palette's debtors: loadDebtors", () => {
  it('lists who still owes, and nothing (null) when the read fails', async () => {
    const open = LEDGERS[7].debts.filter((debt) => debt.status !== 'paid');
    await expect(loadDebtors(answering(() => ({ data: open, error: null })), 'club')).resolves.toEqual(oldCommandDebtors(open));
    await expect(loadDebtors(answering(() => ({ data: null, error: { message: 'denied' } })), 'club')).resolves.toBeNull();
  });
});

describe('calculateRemainingDebt stays the one remaining rule (the assistant and the page)', () => {
  it('matches the page outstanding total on every ledger', () => {
    for (const { debts } of LEDGERS) {
      const assistant = debts.filter((debt) => debt.status !== 'paid')
        .reduce((sum, debt) => sum + calculateRemainingDebt(Number(debt.amount), Number(debt.paid_amount)), 0);
      expect(assistant).toBe(buildDebtsView(debts, { today: '2026-12-01' }).summary.outstandingTotal);
    }
  });
});
