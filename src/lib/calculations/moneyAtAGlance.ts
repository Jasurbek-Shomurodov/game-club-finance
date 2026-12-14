import type { OwnerWithdrawalSource } from '@/types';
import { debtsHref, moneyDetailsHref, ownerProfitHref, reserveHref, reportsHref, type DateRange } from '@/lib/detailLinks';
import type { AvailableMoneyResult } from './availableMoney';
import type { ExpenseRow } from './dashboardMetrics';
import { groupExpensesByCategoryPerSide } from './financialAnalysis';
import { reservedNet, type ReserveFlow } from './ownerReserve';

/**
 * Financial Analysis' "Money at a glance" table (FA-R40 to FA-R42,
 * docs/plans/financial-analysis-money-table.md): the period's money in, spent
 * (of which invested) and profit per side, the owner money (earned, withdrawn,
 * put in the reserve, moved between months, left to take) and what stands
 * today (in the reserve, owed to the club). Every figure comes from an
 * existing calculation; this only lays them out, attaches the page behind each
 * one and checks that the owner rows close. The game club and the bar are two
 * columns and are never added together.
 */

export type GlanceSide = 'gameClub' | 'bar';
export type GlanceGroup = 'period' | 'owner' | 'today';
export type GlanceRowKey =
  | 'moneyIn'
  | 'spent'
  | 'invested'
  | 'profit'
  | 'earned'
  | 'withdrawn'
  | 'reserved'
  | 'carried'
  | 'overdrawn'
  | 'left'
  | 'reserveHeld'
  | 'openDebts';
/** The tones a figure takes (the `MetricTone` names): ink, money in or left, money out. */
export type GlanceTone = 'default' | 'success' | 'danger';

export const GLANCE_SIDES: readonly GlanceSide[] = ['gameClub', 'bar'];

const SOURCE_OF: Record<GlanceSide, OwnerWithdrawalSource> = { gameClub: 'game_club', bar: 'bar' };

export interface GlanceCell {
  amount: number;
  tone: GlanceTone;
  /** The page behind the figure; absent when there is none or the member cannot open it. */
  href?: string;
}

export interface GlanceRow {
  key: GlanceRowKey;
  group: GlanceGroup;
  /** Null when the row has no figure for that side ("—"): debts are the game club's only. */
  gameClub: GlanceCell | null;
  bar: GlanceCell | null;
  /** The figures are still loading. */
  pending: boolean;
  /** A part of the row above it (of which invested). */
  nested: boolean;
  /** A result row (profit, left to take). */
  result: boolean;
  /** In the reserve: the dollars its USD account holds, beside the sums. */
  usdHeld?: number;
}

/** One side's owner money for the period, from Owner Profit's own figures. */
export interface OwnerGlanceSide {
  earned: number;
  withdrawn: number;
  /** Net put into the reserve (deposited minus returned). */
  reserved: number;
  /** Moved in from the month before (+) or on to the next (−); 0 over all time. */
  carried: number;
  /**
   * Over all time: what months that were overdrawn went below zero
   * (`overdrawnBy`). Such a month counts as nothing left, so this is added back
   * for the rows to close. 0 for one month, whose left is itself below zero.
   */
  overdrawn: number;
  /** Left to take; below zero (one month) is overdrawn. */
  left: number;
}

export type OwnerGlance = Record<GlanceSide, OwnerGlanceSide>;

/** What each side of the reserve holds today, and the dollars of its USD account. */
export interface ReserveGlance {
  held: Record<GlanceSide, number>;
  usd: number;
}

export interface MoneyAtAGlanceInput {
  /** The period the first group describes: the selected month, or every month since the first entry. */
  scope: 'month' | 'overall';
  range: DateRange;
  /** Each side's money in, spent and profit (`buildFinancialAnalysis(...).indicators`); null while loading. */
  indicators: Record<GlanceSide, { income: number; spent: number; left: number }> | null;
  /** Each side's investments expenses in the period, a part of its spent (`investedBySide`). */
  invested: Record<GlanceSide, number>;
  /** The owner money; 'loading' while it loads, null when it is not shown (no access, or its read failed). */
  owner: OwnerGlance | 'loading' | null;
  /** What the reserve holds; 'loading' while it loads, null when it is not shown. */
  reserve: ReserveGlance | 'loading' | null;
  /** What customers still owe the club (the Debts page's outstanding total); 'loading' or null as above. */
  openDebts: number | 'loading' | null;
  /** Whether the member may open a page (`canAccessPath`). */
  canOpen: (path: string) => boolean;
}

export interface MoneyAtAGlance {
  rows: GlanceRow[];
  /** The groups that have rows, in order. */
  groups: GlanceGroup[];
  /**
   * Per side, how far the owner rows miss closing: left − (earned − withdrawn −
   * put in the reserve + moved + overdrawn months). 0 when they close; null
   * without owner money.
   */
  ownerGap: Record<GlanceSide, number> | null;
}

/** Each side's `investments` expenses among the rows: the same split as spent (`groupExpensesByCategoryPerSide`), so it is a part of it. */
export function investedBySide(expenseRows: ExpenseRow[]): Record<GlanceSide, number> {
  const invested: Record<GlanceSide, number> = { gameClub: 0, bar: 0 };
  for (const row of groupExpensesByCategoryPerSide(expenseRows)) {
    if (row.category !== 'investments') continue;
    invested[row.side === 'bar' ? 'bar' : 'gameClub'] += row.amount;
  }
  return invested;
}

/** One month's owner money as Owner Profit shows it (`buildOwnerProfitMonth`): its sides and the reserve's flows. */
export function ownerGlanceFromMonth(month: {
  sides: Record<OwnerWithdrawalSource, { earned: number; withdrawn: number; available: number; carried: number }>;
  reserve: { bySource: Record<OwnerWithdrawalSource, ReserveFlow> };
}): OwnerGlance {
  const side = (source: OwnerWithdrawalSource): OwnerGlanceSide => ({
    earned: month.sides[source].earned,
    withdrawn: month.sides[source].withdrawn,
    reserved: reservedNet(month.reserve.bySource[source]),
    carried: month.sides[source].carried,
    overdrawn: 0,
    left: month.sides[source].available,
  });
  return { gameClub: side('game_club'), bar: side('bar') };
}

/**
 * Owner money over all time: the totals Financial Analysis' owner section shows
 * (`buildOwnerProfitHistory(...).totals`: each month's left counted from zero,
 * so an overdrawn month takes nothing from the others and its shortfall is
 * `overdrawnBy`; carryovers on their way counted as left, so over all time
 * nothing is moved) and everything put into the reserve less what came back
 * (`buildReserveView(...).balances`).
 */
export function ownerGlanceFromTotals(
  totals: Pick<AvailableMoneyResult, 'gameClub' | 'bar'>,
  reserveBalances: Record<OwnerWithdrawalSource, ReserveFlow>,
): OwnerGlance {
  const side = (key: GlanceSide): OwnerGlanceSide => ({
    earned: totals[key].earned,
    withdrawn: totals[key].withdrawn,
    reserved: reservedNet(reserveBalances[SOURCE_OF[key]]),
    carried: 0,
    overdrawn: totals[key].overdrawnBy,
    left: totals[key].available,
  });
  return { gameClub: side('gameClub'), bar: side('bar') };
}

/** What the reserve holds per side today, from `buildReserveView`; null before the reserve exists (136). */
export function reserveGlanceFromView(view: {
  supported: boolean;
  balances: Record<OwnerWithdrawalSource, { held: number }>;
  dollarsHeld: number;
}): ReserveGlance | null {
  if (!view.supported) return null;
  return { held: { gameClub: view.balances.game_club.held, bar: view.balances.bar.held }, usd: view.dollarsHeld };
}

const signTone = (amount: number, positive: GlanceTone = 'success'): GlanceTone => (amount < 0 ? 'danger' : positive);
/** Money out is red once there is some; nothing out stays ink. */
const outTone = (amount: number): GlanceTone => (amount > 0 ? 'danger' : 'default');

export function buildMoneyAtAGlance(input: MoneyAtAGlanceInput): MoneyAtAGlance {
  const { range, canOpen, indicators, invested } = input;
  const href = (path: string, build: () => string) => (canOpen(path) ? build() : undefined);
  const reports = (filters: Parameters<typeof reportsHref>[1]) => href('/reports', () => reportsHref(range, filters));
  const rows: GlanceRow[] = [];
  const row = (key: GlanceRowKey, group: GlanceGroup, cells: Pick<GlanceRow, 'gameClub' | 'bar'>, extra: Partial<GlanceRow> = {}) => {
    rows.push({ key, group, ...cells, pending: false, nested: false, result: false, ...extra });
  };
  const pendingRow = (key: GlanceRowKey, group: GlanceGroup, extra: Partial<GlanceRow> = {}) => {
    row(key, group, { gameClub: null, bar: null }, { pending: true, ...extra });
  };

  // The period: the same figures as the side scorecards (FA-R05), and the links they have (FA-R27, FA-R28).
  if (!indicators) {
    pendingRow('moneyIn', 'period');
    pendingRow('spent', 'period');
    pendingRow('invested', 'period', { nested: true });
    pendingRow('profit', 'period', { result: true });
  } else {
    row('moneyIn', 'period', {
      gameClub: { amount: indicators.gameClub.income, tone: 'default', href: reports({ category: 'income' }) },
      bar: { amount: indicators.bar.income, tone: 'default', href: href('/bar-money-details', () => moneyDetailsHref('bar', range)) },
    });
    row('spent', 'period', {
      gameClub: { amount: indicators.gameClub.spent, tone: outTone(indicators.gameClub.spent), href: reports({ category: 'expense', source: 'game_club' }) },
      bar: { amount: indicators.bar.spent, tone: outTone(indicators.bar.spent) },
    });
    const investedCell = (side: GlanceSide): GlanceCell => ({
      amount: invested[side],
      tone: 'default',
      href: invested[side] !== 0 ? reports({ category: 'expense:investments', source: SOURCE_OF[side] }) : undefined,
    });
    row('invested', 'period', { gameClub: investedCell('gameClub'), bar: investedCell('bar') }, { nested: true });
    row('profit', 'period', {
      gameClub: { amount: indicators.gameClub.left, tone: signTone(indicators.gameClub.left) },
      bar: { amount: indicators.bar.left, tone: signTone(indicators.bar.left) },
    }, { result: true });
  }

  // Owner money (FA-R40): Owner Profit's own month or all-time figures.
  let ownerGap: MoneyAtAGlance['ownerGap'] = null;
  if (input.owner === 'loading') {
    for (const key of ['earned', 'withdrawn', 'reserved'] as const) pendingRow(key, 'owner');
    pendingRow('left', 'owner', { result: true });
  } else if (input.owner) {
    const owner = input.owner;
    const ownerHref = href('/money-taken', ownerProfitHref);
    const cells = (pick: (side: OwnerGlanceSide) => number, tone: (amount: number) => GlanceTone, link?: string) => ({
      gameClub: { amount: pick(owner.gameClub), tone: tone(pick(owner.gameClub)), href: link },
      bar: { amount: pick(owner.bar), tone: tone(pick(owner.bar)), href: link },
    });
    row('earned', 'owner', cells((side) => side.earned, (amount) => signTone(amount, 'default'), ownerHref));
    row('withdrawn', 'owner', cells((side) => side.withdrawn, outTone, ownerHref));
    row('reserved', 'owner', cells((side) => side.reserved, () => 'default', href('/reserve', reserveHref)));
    if (owner.gameClub.carried !== 0 || owner.bar.carried !== 0) {
      row('carried', 'owner', cells((side) => side.carried, () => 'default', ownerHref));
    }
    if (owner.gameClub.overdrawn !== 0 || owner.bar.overdrawn !== 0) {
      row('overdrawn', 'owner', cells((side) => side.overdrawn, outTone, ownerHref));
    }
    row('left', 'owner', cells((side) => side.left, (amount) => signTone(amount), ownerHref), { result: true });
    const gap = (side: OwnerGlanceSide) => side.left - (side.earned - side.withdrawn - side.reserved + side.carried + side.overdrawn);
    ownerGap = { gameClub: gap(owner.gameClub), bar: gap(owner.bar) };
  }

  // Today (FA-R40): what the reserve holds and what customers owe, whatever period is shown.
  if (input.reserve === 'loading') {
    pendingRow('reserveHeld', 'today');
  } else if (input.reserve) {
    const reserve = input.reserve;
    const link = href('/reserve', reserveHref);
    row('reserveHeld', 'today', {
      gameClub: { amount: reserve.held.gameClub, tone: signTone(reserve.held.gameClub, 'default'), href: link },
      bar: { amount: reserve.held.bar, tone: signTone(reserve.held.bar, 'default'), href: link },
    }, reserve.usd !== 0 ? { usdHeld: reserve.usd } : {});
  }
  if (input.openDebts === 'loading') {
    pendingRow('openDebts', 'today');
  } else if (input.openDebts !== null) {
    // Customer debts are the game club's: the bar has no figure here.
    row('openDebts', 'today', {
      gameClub: { amount: input.openDebts, tone: outTone(input.openDebts), href: href('/debts', () => debtsHref()) },
      bar: null,
    });
  }

  const groups = (['period', 'owner', 'today'] as const).filter((group) => rows.some((entry) => entry.group === group));
  return { rows, groups, ownerGap };
}
