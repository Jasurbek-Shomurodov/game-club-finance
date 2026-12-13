import { buildOwnerProfitBalances, type OwnerProfitBalances } from '@/lib/calculations/ownerProfitView';
import type { InvestmentRow } from '@/lib/calculations/ownerProfitSnapshot';
import { fetchOwnerProfitLedgers, type OwnerProfitDb, type OwnerProfitLedgers } from '@/lib/repositories/ownerProfit';
import { EMPTY_RESERVE_LEDGERS, type ReserveLedgers } from '@/lib/repositories/reserve';
import type { OwnerProfitCarryover } from '@/types';

/**
 * The owner profit use case (docs/plans/unified-repositories-use-cases.md,
 * slice 5a): what the owner profit repository reads
 * (`fetchOwnerProfitLedgers`), computed into every month's balances by
 * `buildOwnerProfitBalances`. Owner Profit (through `useOwnerProfit`),
 * Financial Analysis' owner money and the assistant's outlook call
 * `loadOwnerProfit` with their own client; one month's figures are
 * `buildOwnerProfitMonth` over the result, Financial Analysis' totals
 * `buildOwnerProfitHistory`, the reserve's `buildReserveView` over the
 * reserve ledgers the same read carries.
 */

/**
 * Every month's owner profit, and the reserve's ledgers (`ReserveLedgers`,
 * read and shaped by the reserve repository, `src/lib/repositories/reserve.ts`).
 */
export interface OwnerMoneyData extends ReserveLedgers, OwnerProfitBalances {
  carryovers: OwnerProfitCarryover[];
  /** `investments` expenses; empty for a viewer who cannot read expenses. */
  investments: InvestmentRow[];
  /** Migration 071 is applied: unwithdrawn profit can be moved to the next month. */
  carryoversSupported: boolean;
  /** Migration 066 is applied: Game Club withdrawals record a payment method. */
  methodsSupported: boolean;
}

export const EMPTY_OWNER_MONEY: OwnerMoneyData = {
  ...EMPTY_RESERVE_LEDGERS,
  balancesByMonth: {},
  paymentMethodBalancesByMonth: {},
  withdrawals: [],
  carryovers: [],
  investments: [],
  carryoversSupported: false,
  methodsSupported: false,
};

/** The owner money of a club from the repository's read through `businessToday`. */
export function ownerMoneyFromLedgers(ledgers: OwnerProfitLedgers, businessToday: string): OwnerMoneyData {
  const { reserve } = ledgers;
  return {
    ...buildOwnerProfitBalances({
      balances: ledgers.balances,
      withdrawalMethods: ledgers.withdrawalMethods,
      carryovers: ledgers.carryovers,
      reserveEntries: reserve.reserveEntries,
      reserveExpenses: reserve.reserveExpenses,
      exchangeRows: reserve.exchangeRows,
      throughDate: businessToday,
    }),
    carryovers: ledgers.carryovers,
    exchangeRows: reserve.exchangeRows,
    dollarExpenses: reserve.dollarExpenses,
    investments: ledgers.investments,
    carryoversSupported: ledgers.carryoversSupported,
    methodsSupported: ledgers.methodsSupported,
    reserveEntries: reserve.reserveEntries,
    reserveExpenses: reserve.reserveExpenses,
    reserveSupported: reserve.reserveSupported,
    reserveWithdrawals: reserve.reserveWithdrawals,
    poolWithdrawalsSupported: reserve.poolWithdrawalsSupported,
  };
}

/**
 * Every month's owner profit of a club through the business today, with its
 * withdrawals, carryovers, investments and the reserve's ledgers. A
 * superseded load (`isCurrent` false) stops early and returns the empty value;
 * a failed read rejects (the page shows only its retry, OWN-R52).
 */
export async function loadOwnerProfit(
  db: OwnerProfitDb,
  clubId: string,
  { businessToday }: { businessToday: string },
  { isCurrent }: { isCurrent?: () => boolean } = {},
): Promise<OwnerMoneyData> {
  const ledgers = await fetchOwnerProfitLedgers(db, clubId, businessToday, isCurrent);
  if (!ledgers) return EMPTY_OWNER_MONEY;
  return ownerMoneyFromLedgers(ledgers, businessToday);
}
