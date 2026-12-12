import { dollarsForMonth, type DollarExpenseRow, type MoneyExchangeRow } from './moneyExchanges';
import {
  reserveBalances,
  reserveHoldingsOn,
  reserveMonthMoves,
  reserveSumsHeld,
  type ReserveBalance,
  type ReserveLedgerEntry,
  type ReservePaidExpense,
  type ReserveWithdrawalRow,
} from './ownerReserve';
import type { OwnerWithdrawalSource } from '@/types';

/**
 * Every figure of the owner reserve (docs/plans/unified-repositories-use-cases.md,
 * slice 4a), computed once from its ledgers: the Dashboard card, the Reserve
 * page, Owner Profit's Reserve card, the assistant's outlook and the Telegram
 * report all read the reserve through this. Pure, so a page re-derives it for
 * another day without reading anything again.
 */

/** What the reserve's figures are computed from: the reserve repository's ledgers, or Owner Profit's read of them. */
export interface ReserveViewLedgers {
  reserveEntries: readonly ReserveLedgerEntry[];
  reserveExpenses: readonly ReservePaidExpense[];
  exchangeRows: readonly MoneyExchangeRow[];
  dollarExpenses: readonly DollarExpenseRow[];
  reserveWithdrawals: readonly ReserveWithdrawalRow[];
  reserveSupported: boolean;
}

export interface ReserveViewParams {
  /** YYYY-MM-DD: the day `on` and `monthMoves` are counted at; its month is the month of `monthMoves` and `dollarsHeld`. */
  asOf: string;
}

export interface ReserveView<L extends ReserveViewLedgers = ReserveViewLedgers> {
  ledgers: L;
  asOf: string;
  /** The database has the reserve (136); every figure below is 0 when it does not. */
  supported: boolean;
  /**
   * What each side holds, over every row read (deposits, returns, purchases and
   * what the owner took, whatever their date): the Reserve page's totals and buckets.
   */
  balances: Record<OwnerWithdrawalSource, ReserveBalance>;
  /**
   * The UZS account over every row read (`reserveSumsHeld` of `balances`): the
   * Reserve page, Owner Profit's Reserve card and the assistant. Equal to
   * `on.sums` whenever no row is dated after `asOf` (pinned in the agreement test).
   */
  sumsHeld: number;
  /**
   * The USD account: dollars bought less sold and spent through `asOf`'s month
   * (`dollarsForMonth(...).heldUsd`): the Reserve page and Owner Profit's card.
   */
  dollarsHeld: number;
  /** What the reserve held at the end of `asOf` (`reserveHoldingsOn`): the Dashboard card and the Telegram report. */
  on: { sums: number; usd: number };
  /** The UZS account's moves in `asOf`'s month through `asOf` (`reserveMonthMoves`): the Dashboard card's note. */
  monthMoves: { in: number; out: number };
}

/** The reserve's figures from its ledgers, at `asOf`. */
export function buildReserveView<L extends ReserveViewLedgers>(ledgers: L, { asOf }: ReserveViewParams): ReserveView<L> {
  const month = asOf.slice(0, 7);
  const balances = reserveBalances(ledgers.reserveEntries, ledgers.reserveExpenses, ledgers.reserveWithdrawals);
  return {
    ledgers,
    asOf,
    supported: ledgers.reserveSupported,
    balances,
    sumsHeld: reserveSumsHeld(balances),
    dollarsHeld: dollarsForMonth(ledgers.exchangeRows, month, ledgers.dollarExpenses).heldUsd,
    on: reserveHoldingsOn(ledgers, asOf),
    monthMoves: reserveMonthMoves(ledgers.reserveEntries, ledgers.reserveExpenses, month, asOf, ledgers.reserveWithdrawals),
  };
}
