import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { random } from './__tests__/paymentDaySteps';
import { calculateAvailableMoneyByMonth } from './availableMoney';
import { buildDashboardDaySummary } from './dashboardDay';
import { calculateDashboardTotals, calculateGameClubDayByPaymentMethod, calculateGameClubMoneyLeftByPaymentMethod, type DailyCashRow, type ExpenseRow } from './dashboardMetrics';
import { dayWithout } from './dayExclusion';
import { entryIncomeParts, entryMethodGroups } from './entryReserve';
import { buildDailyAnalysis, buildMonthlyAnalysis, buildPaymentMethodFlow, type AnalysisLedgers } from './financialAnalysis';
import { buildGameClubMoneyDetailRows } from './moneyDetails';
import { buildMoneyReport } from './moneyReport';
import { dailyCashMonthGlance } from './pageGlance';
import { isQrUncounted, methodNameWithQr, QR_MONEY_METHOD, qrIncomeOf, qrMoneyOf, SHOWN_METHODS, shownMethodMoney, splitQrFlow, sumQrIncome } from './qrMoney';
import { activityForPaymentMethods, activityUsesPaymentMethod, paymentMethodDayFigures, rowsForPaymentMethods } from './reportPaymentMethodFilter';

describe('whose money left QR money is', () => {
  it('is the same in the database and the app', () => {
    const sql = readFileSync('migrations/244_qr_income_in_totals.sql', 'utf8');
    expect(sql.match(/function public\.qr_money_method\(\)[^$]*\$\$ select '(\w+)'::text \$\$/)?.[1]).toBe(QR_MONEY_METHOD);
  });

  it('is one method\'s, the whole amount', () => {
    const shares = ['cash', 'terminal', 'card', 'playstation', 'usd'].map((method) => qrMoneyOf(method, 500));
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(500);
    expect(qrMoneyOf(QR_MONEY_METHOD, 500)).toBe(500);
    expect([qrMoneyOf(QR_MONEY_METHOD, null), qrMoneyOf(QR_MONEY_METHOD, undefined)]).toEqual([0, 0]);
  });

  it('is said in that method\'s name, also for 0, and nowhere before the field', () => {
    expect(methodNameWithQr('terminal', 'Terminal', 'QR code', 0)).toBe('Terminal + QR code');
    expect(methodNameWithQr('terminal', 'Terminal', 'QR code', undefined)).toBe('Terminal');
    expect(methodNameWithQr('terminal', 'Terminal', 'QR code', null)).toBe('Terminal');
    expect(methodNameWithQr('cash', 'Cash', 'QR code', 500)).toBe('Cash');
  });
});

describe('money listed by method', () => {
  const day = { cash: 1_368_000, terminal: 898_500, card: 0, playstation: 5_000 };

  it('has QR right after the method that holds it, which is without it; together they are what it was', () => {
    expect(SHOWN_METHODS).toEqual(['cash', 'terminal', 'qr', 'card', 'playstation']);
    // Square, 26 December 2026.
    expect(SHOWN_METHODS.map((method) => shownMethodMoney({ ...day, qr: 778_500 }, method))).toEqual([1_368_000, 120_000, 778_500, 0, 5_000]);
  });

  it('is as it was without a QR amount, and with one of 0', () => {
    for (const money of [day, { ...day, qr: 0 }]) expect(SHOWN_METHODS.map((method) => shownMethodMoney(money, method))).toEqual([1_368_000, 898_500, 0, 0, 5_000]);
  });

  it('leaves what the method paid on the method, below 0 when it paid more than its own', () => {
    expect(shownMethodMoney({ ...day, terminal: 500_000, qr: 778_500 }, 'terminal')).toBe(-278_500);
    expect(splitQrFlow({ moneyIn: 898_500, moneyOut: 300_000, exchanged: -50_000, net: 548_500 }, 778_500)).toEqual({
      own: { moneyIn: 120_000, moneyOut: 300_000, exchanged: -50_000, net: -230_000 },
      qr: { moneyIn: 778_500, moneyOut: 0, exchanged: 0, net: 778_500 },
    });
    expect(splitQrFlow({ moneyIn: 100, moneyOut: 0, net: 100 }, 0)).toEqual({ own: { moneyIn: 100, moneyOut: 0, net: 100 }, qr: { moneyIn: 0, moneyOut: 0, net: 0 } });
  });
});

describe('a day\'s QR amount', () => {
  it('is nothing before the field, and not 0 while its payments are not counted', () => {
    expect([{}, { qr_income: null, qr_kind: null }, { qr_income: null, qr_kind: 'auto' as const }].map((row) => [qrIncomeOf(row), isQrUncounted(row)])).toEqual([[null, false], [null, false], [null, true]]);
    expect([{ qr_income: '1500.00', qr_kind: 'auto' as const }, { qr_income: 0, qr_kind: 'manual' as const }].map((row) => [qrIncomeOf(row), isQrUncounted(row)])).toEqual([[1500, false], [0, false]]);
  });

  it('adds up over the days that have one, and is null when none has', () => {
    expect(sumQrIncome([{}, { qr_income: null, qr_kind: 'auto' }])).toBeNull();
    expect(sumQrIncome([{}, { qr_income: 0, qr_kind: 'manual' }])).toBe(0);
    expect(sumQrIncome([{ qr_income: '10' }, { qr_income: 5 }, { qr_income: null }])).toBe(15);
  });
});

/**
 * The field only says apart what was in Terminal before, so every total of a
 * ledger with QR amounts is the total of the same ledger with those amounts in
 * Terminal. A formula that misses QR, or counts it twice, fails here.
 */
interface Entry extends DailyCashRow { playstation_income: number; id: string; created_at: string; comment: string | null }
const DAYS = Array.from({ length: 42 }, (_, place) => new Date(Date.UTC(2026, 10, 20 + place)).toISOString().slice(0, 10));

function ledger(seed: number) {
  const next = random(seed);
  const sum = () => (next(5) === 0 ? 0 : next(900) * 1_000);
  const cashRows: Entry[] = DAYS.filter(() => next(9) !== 0).map((date, place) => ({
    id: `entry-${place}`, date, created_at: `${date}T18:00:00Z`, comment: null,
    cash_income: sum(), terminal_income: sum(), card_income: sum(), playstation_income: sum(),
    // Before the field, typed or counted, and a day whose payments are not counted.
    ...(date < '2026-12-01' ? { qr_income: null, qr_kind: null } : next(8) === 0 ? { qr_income: null, qr_kind: 'auto' as const } : { qr_income: sum(), qr_kind: next(2) === 0 ? 'auto' as const : 'manual' as const }),
  }));
  const expenseRows: ExpenseRow[] = DAYS.flatMap((date, place) => (next(3) === 0 ? [] : [{
    id: `expense-${place}`, date, amount: 1_000 * (1 + next(200)), category: 'supplies', comment: null, created_at: `${date}T12:00:00Z`,
    payment_method: ['cash', 'terminal', 'card', 'playstation'][next(4)], payment_source: 'game_club' as const, paid_from_collected: next(6) === 0,
  }]));
  const debtPaymentRows = DAYS.flatMap((date, place) => (next(5) === 0 ? [{ id: `payment-${place}`, date, amount: 1_000 * (1 + next(50)), payment_method: ['cash', 'terminal', 'card'][next(3)] }] : []));
  return { cashRows, expenseRows, debtPaymentRows };
}
type Ledger = ReturnType<typeof ledger>;
const inTerminal = (rows: Ledger): Ledger => ({
  ...rows,
  cashRows: rows.cashRows.map((row) => ({ ...row, terminal_income: row.terminal_income + Number(row.qr_income ?? 0), qr_income: null, qr_kind: null })),
});
const QR_KEYS = new Set(['qr', 'qrIncome', 'qrCollected']);
/** The answer without the figures that only name the QR part; `put` adds them to Terminal where the answer shows it apart. */
function plain(value: unknown): unknown {
  if (value instanceof Map) return new Map([...value].map(([key, item]) => [key, plain(item)]));
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !QR_KEYS.has(key)).map(([key, item]) => [key, plain(item)]));
}
const analysis = (rows: Ledger): AnalysisLedgers => ({ ...rows, stockRows: [], purchaseRows: [], debtRows: [] });
const range = { from: DAYS[0], to: DAYS.at(-1)! };

describe.each([1, 2, 3, 4, 5, 6, 7, 8])('every total of ledger %i is the one with the same money in Terminal', (seed) => {
  const now = ledger(seed);
  const old = inTerminal(now);
  const qr = sumQrIncome(now.cashRows)!;

  it('money left by method, by day and by month', () => {
    expect(qr).toBeGreaterThan(0);
    const each = (rows: Ledger) => [
      calculateGameClubMoneyLeftByPaymentMethod(rows.cashRows, rows.expenseRows, rows.debtPaymentRows),
      DAYS.map((date) => calculateGameClubDayByPaymentMethod(date, rows.cashRows, rows.expenseRows, rows.debtPaymentRows)),
      calculateAvailableMoneyByMonth({ ...rows, stockRows: [], purchaseRows: [] }),
      buildPaymentMethodFlow(analysis(rows)),
      buildDailyAnalysis(range, analysis(rows)),
      buildMonthlyAnalysis(range.to, analysis(rows)),
    ];
    expect(plain(each(now))).toEqual(plain(each(old)));
  });

  it('the Dashboard\'s, which names Terminal and QR apart', () => {
    const totals = (rows: Ledger) => calculateDashboardTotals(rows.cashRows, [], [], rows.expenseRows, [], [], rows.debtPaymentRows);
    const { qrIncome, ...shown } = totals(now);
    expect(qrIncome).toBe(qr);
    expect({ ...shown, terminalIncome: shown.terminalIncome + qrIncome! }).toEqual(totals(old));
    for (const date of DAYS) {
      const day = (rows: Ledger) => buildDashboardDaySummary(analysis(rows), date);
      const { gameClub: { qr: dayQr = 0, ...gameClub }, ...rest } = day(now);
      expect({ ...rest, gameClub: { ...gameClub, terminal: gameClub.terminal + dayQr } }).toEqual(day(old));
    }
  });

  it('Reports\', by day, entry and method', () => {
    const report = (rows: Ledger) => buildMoneyReport(rows.cashRows, rows.expenseRows, rows.debtPaymentRows);
    const [shown, before] = [report(now), report(old)];
    expect(shown.paymentMethods[QR_MONEY_METHOD].qrCollected).toBe(qr);
    expect(shown.days.reduce((sum, day) => sum + (day.qr ?? 0), 0)).toBe(qr);
    // An entry lists Terminal and QR apart, and together they are the old Terminal.
    const together = { ...shown, days: shown.days.map((day) => ({
      ...day,
      activities: day.activities.map((activity) => (activity.paymentBreakdown
        ? { ...activity, paymentBreakdown: { ...activity.paymentBreakdown, terminal: activity.paymentBreakdown.terminal + (activity.paymentBreakdown.qr ?? 0) } }
        : activity)),
    })) };
    expect(plain(together)).toEqual(plain(before));
    // What a collect takes of an entry, and the Terminal filter.
    const entries = (from: typeof shown) => from.days.flatMap((day) => day.activities.filter((activity) => activity.paymentBreakdown));
    expect(entries(shown).map(entryIncomeParts)).toEqual(entries(before).map(entryIncomeParts));
    // The sheet's rows of a method add up to what it was, with QR on a row of its own.
    const sheet = (from: typeof shown) => entries(from).map(({ paymentBreakdown }) => entryMethodGroups(paymentBreakdown));
    const sums = (from: typeof shown) => sheet(from).map((groups) => groups.map(({ method, rows }) => [method, rows.reduce((sum, row) => sum + row.amount, 0)]));
    expect(sums(shown)).toEqual(sums(before));
    expect(sheet(shown).flat(2).flatMap(({ rows }) => rows).filter(({ method }) => method === 'qr').reduce((sum, { amount }) => sum + amount, 0)).toBe(qr);
    for (const methods of [['terminal'], ['cash'], ['terminal', 'playstation']] as const) {
      expect(entries(shown).map((activity) => activityUsesPaymentMethod(activity, methods))).toEqual(entries(before).map((activity) => activityUsesPaymentMethod(activity, methods)));
      expect(entries(shown).map((activity) => activityForPaymentMethods(activity, methods).amount)).toEqual(entries(before).map((activity) => activityForPaymentMethods(activity, methods).amount));
      const figures = ({ cashRows, expenseRows, debtPaymentRows }: Ledger) => {
        const rows = rowsForPaymentMethods({ cash: cashRows, expenses: expenseRows, debtPayments: debtPaymentRows, exchanges: [] }, methods);
        return paymentMethodDayFigures(buildMoneyReport(rows.cash, rows.expenses, rows.debtPayments), methods);
      };
      expect(plain(figures(now))).toEqual(plain(figures(old)));
    }
    // A day without one of its entries.
    const date = now.cashRows.at(-1)!.date;
    const without = (rows: Ledger) => dayWithout({ cash: rows.cashRows, expenses: rows.expenseRows, debtPayments: rows.debtPaymentRows, exchanges: [] }, date, new Set());
    expect(without(now).total).toBe(without(old).total);
  });

  it('Money details and the Daily Cash month', () => {
    const rows = ({ cashRows, debtPaymentRows, expenseRows }: Ledger) => buildGameClubMoneyDetailRows(cashRows, debtPaymentRows, expenseRows, ['cash', 'terminal', 'card']);
    const merged = rows(now).map((row) => ({
      ...row,
      collected: row.collected.filter(({ key }) => key !== 'qr').map((line) => (
        line.key === 'terminal' ? { ...line, amount: line.amount + (row.collected.find(({ key }) => key === 'qr')?.amount ?? 0) } : line)),
    }));
    expect(merged).toEqual(rows(old));
    const { qrIncome, byMethod, ...glance } = dailyCashMonthGlance(now.cashRows, '2026-12', '2026-12-31');
    const { qrIncome: none, byMethod: oldMethods, ...oldGlance } = dailyCashMonthGlance(old.cashRows, '2026-12', '2026-12-31');
    expect([none, glance]).toEqual([null, oldGlance]);
    expect({ ...byMethod, terminal: byMethod.terminal + qrIncome! }).toEqual(oldMethods);
  });
});

it('no module reads Terminal of the entries without their QR amount', () => {
  // Which field Terminal is and what an approval changed in it, not income.
  const terminalAlone = new Set(['lib/terminalField.ts', 'lib/repositories/terminalReports.ts', 'app/(dashboard)/daily-cash/TerminalReportField.tsx']);
  const modules = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.|__tests__/.test(file));
  const without = modules.filter((file) => {
    const source = readFileSync(`src/${file}`, 'utf8');
    return /terminal_income|terminalIncome/.test(source) && !/qr_income|qrIncome/i.test(source);
  });
  expect(without.filter((file) => !terminalAlone.has(file))).toEqual([]);
});
