import { roundMoney as money } from './roundMoney';
import { isEmployeeLoan, isShortageCharge, type SalaryEntry } from './salaries';

/**
 * Bar shortages charged to employees as a debt (migration 215,
 * docs/plans/shortage-charged-to-employee.md). The stock quantities are never
 * changed: a charge is its own ledger pointing at the write-off, and each
 * person's share is a `shortage_charge` salary entry in the same "owes" pot as
 * a loan, repaid by `loan_repayment` entries.
 *
 *   unit price   = the saved count's sale price ('sale') or cost price ('cost')
 *   charge total = round(sum(units x unit price))     -- whole UZS
 *   shares       = whole UZS per employee, sum <= total; the rest is the club's loss
 *
 * Since migration 228 (docs/plans/shortage-charge-bar-cost-credit.md) a charge
 * lowers bar cost of its write-off's day: the database stores the row's
 * `charge_credit` (the charged money, capped at its write-off cost) and keeps
 * `bar_cost`/`bar_profit` net of it. The shortage part of a repayment from
 * salary is then a salary cost in profit with no cash (`shortageSalaryRows`),
 * so profit rises by exactly the write-off cost recovered.
 */

export type ShortageChargeBasis = 'sale' | 'cost';

/**
 * What one `charge_stock_shortage` call takes (migration 215): stock lines,
 * people and comment characters. The route refuses more, and the ledger does
 * not offer to charge more lines than this in one go.
 */
export const SHORTAGE_CHARGE_MAX_LINES = 1000;
export const SHORTAGE_CHARGE_MAX_PEOPLE = 50;
export const SHORTAGE_CHARGE_MAX_COMMENT = 200;

/** Where a shortage row stands: none of its units charged, some, or all. */
export type ShortageChargeStatus = 'not_charged' | 'partly_charged' | 'charged';

const SHORTAGE_REASON_PATTERN = /^shortage(?::\s*[\s\S]*)?$/;

/** Units of thousandths: a stock row split between people carries three decimals. */
const units3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;

/**
 * Units of a stock row that are a shortage: a negative adjustment with reason
 * `shortage` [`: note`]. Expired units, corrections and free-text adjustments
 * cannot be charged. Mirrors `stock_shortage_units` (migration 215).
 */
export function stockShortageUnits(adjustmentQuantity: number | string | null | undefined, adjustmentReason: string | null | undefined): number {
  const adjustment = Number(adjustmentQuantity ?? 0) || 0;
  if (adjustment >= 0) return 0;
  return SHORTAGE_REASON_PATTERN.test(String(adjustmentReason ?? '').trim()) ? units3(-adjustment) : 0;
}

/** Shortage units not yet in a live charge; never below zero. */
export function chargeableUnits(shortageUnits: number, chargedUnits: number): number {
  return Math.max(0, units3(Number(shortageUnits) - Number(chargedUnits)));
}

/** A shortage row's charge status, or null when the row is not a shortage. */
export function shortageChargeStatus(shortageUnits: number, chargedUnits: number): ShortageChargeStatus | null {
  if (!(Number(shortageUnits) > 0)) return null;
  if (!(Number(chargedUnits) > 0)) return 'not_charged';
  return chargeableUnits(shortageUnits, chargedUnits) > 0 ? 'partly_charged' : 'charged';
}

export interface ShortageChargeLine {
  units: number;
  /** The saved count's prices (never today's catalog price). */
  salePrice: number;
  costPrice: number;
}

/** The price one unit is charged at on a basis. */
export function shortageChargeUnitPrice(line: Pick<ShortageChargeLine, 'salePrice' | 'costPrice'>, basis: ShortageChargeBasis): number {
  return Math.max(0, Number(basis === 'sale' ? line.salePrice : line.costPrice) || 0);
}

/** What the chosen units are worth on a basis, in whole UZS. */
export function shortageChargeTotal(lines: readonly ShortageChargeLine[], basis: ShortageChargeBasis): number {
  return Math.round(lines.reduce((sum, line) => sum + Number(line.units) * shortageChargeUnitPrice(line, basis), 0));
}

/**
 * The total split equally between `count` people in whole UZS; the first
 * person takes the remainder, so the shares add up to the total exactly.
 */
export function splitShares(total: number, count: number): number[] {
  const people = Math.max(0, Math.trunc(count));
  if (people === 0) return [];
  const whole = Math.max(0, Math.round(total));
  const each = Math.floor(whole / people);
  return Array.from({ length: people }, (_, index) => (index === 0 ? whole - each * (people - 1) : each));
}

/** What no share covers: it stays the club's loss. Negative when the shares are above the total. */
export function unassignedShortageAmount(total: number, shares: readonly number[]): number {
  return Math.round(total) - shares.reduce((sum, share) => sum + Number(share), 0);
}

/**
 * Each share's units of each line, as `charge_stock_shortage` (215) splits
 * them: in proportion to the shares, to thousandths, smallest share first, the
 * last (largest) taking what rounding leaves. Rows follow `shares`' order.
 * Null when a share would cover no unit at all, or rounding leaves the last a
 * negative part (hint `shortage_share_too_small`).
 */
export function allocateShortageChargeUnits(lineUnits: readonly number[], shares: readonly number[]): number[][] | null {
  const sum = shares.reduce((total, share) => total + Number(share), 0);
  if (shares.length === 0 || !(sum > 0)) return null;
  // Thousandths as whole numbers, so the rounding matches the database's numeric round.
  const lines = lineUnits.map((units) => Math.round(Number(units) * 1000));
  const allocated = lines.map(() => 0);
  const result: number[][] = shares.map(() => []);
  const order = shares.map((share, index) => ({ share: Number(share), index })).sort((a, b) => a.share - b.share || a.index - b.index);
  for (const [position, { share, index }] of order.entries()) {
    const last = position === order.length - 1;
    const parts = lines.map((thousandths, line) => (last ? thousandths - allocated[line] : Math.round(thousandths * share / sum)));
    if (parts.some((part) => part < 0) || parts.every((part) => part === 0)) return null;
    parts.forEach((part, line) => { allocated[line] += part; });
    result[index] = parts.map((part) => part / 1000);
  }
  return result;
}

/**
 * Shares the database accepts: at least one, each a positive whole sum,
 * together at most the total and, given the chosen lines' units, each covering
 * some of them (`allocateShortageChargeUnits`).
 */
export function isValidShortageShares(total: number, shares: readonly number[], lineUnits?: readonly number[]): boolean {
  return shares.length > 0
    && Math.round(total) > 0
    && shares.every((share) => Number.isInteger(share) && share > 0)
    && unassignedShortageAmount(total, shares) >= 0
    && (!lineUnits || allocateShortageChargeUnits(lineUnits, shares) !== null);
}

/** A live debt of one employee: a loan or a shortage charge. */
export interface EmployeeDebt {
  id: string;
  date: string;
  createdAt: string;
  amount: number;
}

/**
 * Repayments are one pot, so they pay an employee's debts oldest first (date,
 * then when it was recorded): each debt's recovered part. Display only; the
 * database caps repayments at what is owed.
 */
export function allocateRepaymentsFifo(debts: readonly EmployeeDebt[], repaid: number): Record<string, number> {
  let left = Math.max(0, money(Number(repaid)));
  const result: Record<string, number> = {};
  const ordered = [...debts].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const debt of ordered) {
    const taken = money(Math.min(left, Math.max(0, Number(debt.amount))));
    result[debt.id] = taken;
    left = money(left - taken);
  }
  return result;
}

/**
 * What has come back of each live shortage charge, by salary entry id: every
 * employee's live repayments dated through `throughDate` paid over their live
 * loans and charges oldest first.
 */
export function recoveredByCharge(entries: readonly SalaryEntry[], throughDate: string): Record<string, number> {
  const debts = new Map<string, EmployeeDebt[]>();
  const repaid = new Map<string, number>();
  for (const entry of entries) {
    if (entry.deleted_at || entry.date > throughDate) continue;
    if (isEmployeeLoan(entry) || isShortageCharge(entry)) {
      debts.set(entry.employee_id, [...(debts.get(entry.employee_id) ?? []), { id: entry.id, date: entry.date, createdAt: entry.created_at, amount: Number(entry.amount) }]);
    } else if (entry.kind === 'loan_repayment') {
      repaid.set(entry.employee_id, money((repaid.get(entry.employee_id) ?? 0) + Number(entry.amount)));
    }
  }
  const result: Record<string, number> = {};
  const charges = new Set(entries.filter((entry) => !entry.deleted_at && isShortageCharge(entry)).map((entry) => entry.id));
  for (const [employeeId, employeeDebts] of debts) {
    for (const [id, amount] of Object.entries(allocateRepaymentsFifo(employeeDebts, repaid.get(employeeId) ?? 0))) {
      if (charges.has(id)) result[id] = amount;
    }
  }
  return result;
}

/**
 * What one employee still owes, split into loans and bar shortages: the
 * shortages' part is their charges less what the repayments (oldest debt
 * first) have covered of them; the loans' part is the rest of `outstanding`.
 * Employees owing nothing ever are absent. Display only.
 */
export function outstandingDebtSplit(entries: readonly SalaryEntry[], throughDate: string): Record<string, { loans: number; shortages: number }> {
  const recovered = recoveredByCharge(entries, throughDate);
  const result: Record<string, { loans: number; shortages: number; total: number }> = {};
  for (const entry of entries) {
    if (entry.deleted_at || entry.date > throughDate) continue;
    const loan = isEmployeeLoan(entry);
    const charge = isShortageCharge(entry);
    if (!loan && !charge && entry.kind !== 'loan_repayment') continue;
    const totals = result[entry.employee_id] ?? { loans: 0, shortages: 0, total: 0 };
    const amount = Number(entry.amount);
    if (charge) totals.shortages = money(totals.shortages + amount - (recovered[entry.id] ?? 0));
    totals.total = money(totals.total + (entry.kind === 'loan_repayment' ? -amount : amount));
    result[entry.employee_id] = totals;
  }
  return Object.fromEntries(Object.entries(result).map(([id, { shortages, total }]) => {
    const owedShortages = Math.max(0, Math.min(shortages, total));
    return [id, { shortages: owedShortages, loans: Math.max(0, money(total - owedShortages)) }];
  }));
}

/**
 * One live charge's part on the stock rows of a period, as the ledger reads it
 * (`get_stock_shortage_charges`): `amount` is the money of that charge spread
 * over these rows, `chargeAmount` the whole charge.
 */
export interface ShortageChargePart {
  salaryEntryId: string;
  amount: number;
  chargeAmount: number;
}

/**
 * A period's charged money and what came back of it: each charge's recovered
 * money (`recoveredByCharge`) is shared out over its rows like its amount, so
 * a charge that covers two months counts half its repayments in each.
 */
export function shortageChargePartsTotals(parts: readonly ShortageChargePart[], recovered: Readonly<Record<string, number>>): { charged: number; recovered: number } {
  return parts.reduce((totals, part) => {
    const amount = Math.max(0, Number(part.amount) || 0);
    const whole = Math.max(0, Number(part.chargeAmount) || 0);
    const back = whole > 0 ? Math.min(amount, (Number(recovered[part.salaryEntryId]) || 0) * (amount / whole)) : 0;
    return { charged: money(totals.charged + amount), recovered: money(totals.recovered + back) };
  }, { charged: 0, recovered: 0 });
}

/**
 * Units of the same product found again after a shortage day: the
 * corrections dated later in the same list, oldest first. The owner may then
 * decide to reverse a charge; nothing changes by itself.
 */
export function unitsFoundLater<T extends { date: string; productId: string; sign: 1 | -1; quantity: number }>(
  entries: readonly T[], shortage: { date: string; productId: string },
): { date: string; quantity: number }[] {
  return entries
    .filter((entry) => entry.sign === 1 && entry.productId === shortage.productId && entry.date > shortage.date)
    .map((entry) => ({ date: entry.date, quantity: entry.quantity }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface ShortageChargeTotals {
  /** Live charges' amounts. */
  charged: number;
  /** What came back of them so far. */
  recovered: number;
  /** The shortages' write-off cost less what came back, never below zero. */
  stillLost: number;
}

/**
 * A period's shortages against what was charged and recovered:
 * still lost = write-off cost of the shortage rows - recovered, never below 0.
 */
export function shortageChargeTotals({ shortageCost, charges }: {
  shortageCost: number;
  charges: readonly { amount: number; recovered: number }[];
}): ShortageChargeTotals {
  const charged = money(charges.reduce((sum, charge) => sum + Number(charge.amount), 0));
  const recovered = money(charges.reduce((sum, charge) => sum + Math.min(Number(charge.recovered), Number(charge.amount)), 0));
  return { charged, recovered, stillLost: Math.max(0, money(Number(shortageCost) - recovered)) };
}

/**
 * Owner Profit's line for a month's bar shortages: what was charged to staff
 * on the month's shortage rows, what came back of it (each charge's
 * `recoveredByCharge` share spread over its rows like its amount,
 * `shortageChargePartsTotals`) and what is still lost at cost. Display only:
 * bar cost already holds the write-off cost less the charge credit (228), and
 * a repayment from salary is already a non-cash salary cost in profit
 * (`shortageSalaryRows`), so nothing here is taken off owner money again.
 */
export function monthShortageChargeTotals(
  shortageCost: number,
  parts: readonly ShortageChargePart[],
  recovered: Readonly<Record<string, number>>,
): ShortageChargeTotals {
  const totals = shortageChargePartsTotals(parts, recovered);
  return shortageChargeTotals({ shortageCost, charges: [{ amount: totals.charged, recovered: totals.recovered }] });
}

/** A live charge (its salary entry not deleted) as the daily report reads it. */
export interface ShortageChargeOfDay {
  id: string;
  employeeName: string;
  /** The person's whole share of the save. */
  amount: number;
}

/** One line of a charge: a stock row it covers and that row's value on the charge's basis. */
export interface ShortageChargeLineOfDay {
  chargeId: string;
  stockDate: string;
  amount: number;
}

/**
 * What the live charges put on one day's shortages, for the daily Telegram
 * report: each charge's money spread over its lines by value (as
 * `get_stock_shortage_charges` does, migration 215), the day's part summed to
 * whole UZS, and the names of the people, largest part first. Null when no
 * live charge covers a shortage of that day. `lines` must hold every line of
 * the given charges, not only that day's, so a charge that covers several
 * days counts only its part.
 */
export function shortageChargesOfDay(
  date: string,
  charges: readonly ShortageChargeOfDay[],
  lines: readonly ShortageChargeLineOfDay[],
): { amount: number; names: string[] } | null {
  const people = new Map<string, number>();
  let amount = 0;
  for (const charge of charges) {
    const own = lines.filter((line) => line.chargeId === charge.id);
    const onDay = own.filter((line) => line.stockDate === date);
    if (onDay.length === 0) continue;
    const whole = own.reduce((sum, line) => sum + Math.max(0, Number(line.amount) || 0), 0);
    const day = onDay.reduce((sum, line) => sum + Math.max(0, Number(line.amount) || 0), 0);
    const part = whole > 0 ? Math.max(0, Number(charge.amount) || 0) * (day / whole) : 0;
    amount += part;
    const name = charge.employeeName.trim() || '—';
    people.set(name, (people.get(name) ?? 0) + part);
  }
  if (people.size === 0) return null;
  const names = [...people.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'))
    .map(([name]) => name);
  return { amount: Math.round(amount), names };
}

/**
 * A shortage charge's part of a repayment taken from salary, as accounting
 * profit counts it (docs/plans/shortage-charge-bar-cost-credit.md): a salary
 * expense with no cash moving, dated on the repayment or, when the repayment
 * came first, on the charge it paid, and on the side that pays the employee
 * (`shortageSalaryRows`).
 */
export interface ShortageSalaryRow {
  date: string;
  amount: number;
  payment_source: 'game_club' | 'bar';
}

/** Oldest first: date, then when it was recorded, then id, as `allocateRepaymentsFifo` orders debts. */
const byRecorded = (a: Pick<SalaryEntry, 'date' | 'created_at' | 'id'>, b: Pick<SalaryEntry, 'date' | 'created_at' | 'id'>) =>
  a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/** What one repayment paid back of one shortage charge, and the day profit counts it on. */
interface ShortageRepaymentPiece {
  entry: SalaryEntry;
  /** The later of the repayment's and the charge's dates: never before the charge credited bar cost. */
  date: string;
  amount: number;
}

/**
 * Each live repayment dated through `throughDate`, split over the shortage
 * charges it paid back: an employee's repayments in the order they were made
 * pay their loans and charges dated through `throughDate` oldest first
 * (`allocateRepaymentsFifo`), so a repayment's piece of a charge is what that
 * charge has recovered after it less what it had recovered before it. A
 * repayment may be dated before the charge it pays (the database caps only
 * the total owed), so a piece is dated on the later of the two days, the day
 * the charge's credit reached bar cost. The pieces of an employee's
 * repayments add up to their charges' `recoveredByCharge` exactly.
 */
function shortageRepaymentPieces(entries: readonly SalaryEntry[], throughDate: string): ShortageRepaymentPiece[] {
  const debts = new Map<string, EmployeeDebt[]>();
  const charges = new Map<string, string>();
  const repayments = new Map<string, SalaryEntry[]>();
  for (const entry of entries) {
    if (entry.deleted_at || entry.date > throughDate) continue;
    if (isEmployeeLoan(entry) || isShortageCharge(entry)) {
      if (isShortageCharge(entry)) charges.set(entry.id, entry.date);
      debts.set(entry.employee_id, [...(debts.get(entry.employee_id) ?? []), { id: entry.id, date: entry.date, createdAt: entry.created_at, amount: Number(entry.amount) }]);
    } else if (entry.kind === 'loan_repayment') {
      repayments.set(entry.employee_id, [...(repayments.get(entry.employee_id) ?? []), entry]);
    }
  }
  const result: ShortageRepaymentPiece[] = [];
  for (const [employeeId, own] of repayments) {
    const employeeDebts = debts.get(employeeId) ?? [];
    let repaid = 0;
    let before: Record<string, number> = {};
    for (const entry of [...own].sort(byRecorded)) {
      repaid = money(repaid + Number(entry.amount));
      const after = allocateRepaymentsFifo(employeeDebts, repaid);
      for (const [chargeId, chargeDate] of charges) {
        if (!(chargeId in after)) continue;
        const amount = money((after[chargeId] ?? 0) - (before[chargeId] ?? 0));
        if (amount > 0) result.push({ entry, date: entry.date > chargeDate ? entry.date : chargeDate, amount });
      }
      before = after;
    }
  }
  return result;
}

/**
 * The part of each live repayment taken from salary (`loan_repaid_from =
 * 'salary'`) dated through `throughDate` that paid back bar shortage charges
 * dated through it, by salary entry id (0 when it paid only loans). A
 * repayment to the owner is left out: its money went to the owner outside the
 * tills, and the charge credit on bar cost already counts it. Equal to the
 * `shortageSalaryRows` of those repayments through `throughDate`.
 */
export function shortageRepaidByRepayment(entries: readonly SalaryEntry[], throughDate: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of entries) {
    if (!entry.deleted_at && entry.kind === 'loan_repayment' && entry.loan_repaid_from === 'salary' && entry.date <= throughDate) result[entry.id] = 0;
  }
  for (const piece of shortageRepaymentPieces(entries, throughDate)) {
    if (piece.entry.loan_repaid_from === 'salary') result[piece.entry.id] = money(result[piece.entry.id] + piece.amount);
  }
  return result;
}

/**
 * The shortages repaid from salary in `from`..`to` (`shortageRepaymentPieces`
 * through `to`): a salary expense of accounting profit with no cash moving,
 * one row per repayment and day, dated on the repayment or on the charge it
 * paid when that came later. Its side is the side of the employee's latest
 * live salary payment (not a loan) on or before the repayment, else the Game
 * Club. `entries` must hold every salary entry of the employees through `to`,
 * not only the period's, so the oldest debts are matched first and a
 * repayment made before the period still counts for a charge inside it.
 * Ordered by date.
 */
export function shortageSalaryRows(entries: readonly SalaryEntry[], from: string, to: string): ShortageSalaryRow[] {
  const payments = entries
    .filter((entry) => !entry.deleted_at && entry.kind === 'payment' && !isEmployeeLoan(entry) && entry.date <= to)
    .sort(byRecorded);
  const sideOf = (repayment: SalaryEntry): ShortageSalaryRow['payment_source'] => {
    let side: ShortageSalaryRow['payment_source'] = 'game_club';
    for (const payment of payments) {
      if (payment.date > repayment.date) break;
      if (payment.employee_id === repayment.employee_id) side = payment.payment_source === 'bar' ? 'bar' : 'game_club';
    }
    return side;
  };
  const rows = new Map<string, { entry: SalaryEntry; date: string; amount: number }>();
  for (const piece of shortageRepaymentPieces(entries, to)) {
    if (piece.entry.loan_repaid_from !== 'salary' || piece.date < from) continue;
    const key = `${piece.entry.id}:${piece.date}`;
    const row = rows.get(key);
    rows.set(key, { entry: piece.entry, date: piece.date, amount: money((row?.amount ?? 0) + piece.amount) });
  }
  return [...rows.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || byRecorded(a.entry, b.entry))
    .map(({ entry, date, amount }) => ({ date, amount, payment_source: sideOf(entry) }));
}
