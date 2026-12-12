import { buildReserveView, type ReserveView } from '@/lib/calculations/reserveView';
import {
  EMPTY_RESERVE_LEDGERS,
  fetchReserveLedgers,
  fetchReserveLedgersLenient,
  type ReserveDb,
  type ReserveLedgers,
} from '@/lib/repositories/reserve';
import { fetchReserveHoldings, fetchReserveSumsOn } from '@/lib/supabase/ownerReserve';

/**
 * The owner reserve use case (docs/plans/unified-repositories-use-cases.md,
 * slice 4a): its ledgers through the reserve repository, its figures through
 * `buildReserveView`. The Dashboard and the Reserve page (through
 * `useReserve`), the assistant and the Telegram report all call `loadReserve`
 * with their own client; Owner Profit derives the same view from its own read
 * of the ledgers (`fetchOwnerMoney`) instead of reading them twice.
 */

/** The reserve's figures from its ledgers. */
export type ClubReserve = ReserveView<ReserveLedgers>;

export interface ReserveLoadParams {
  /** YYYY-MM-DD: the business date the ledgers are read through. */
  throughDate: string;
  /** The day the dated figures are counted at; the business date itself when left out. */
  asOf?: string;
}

export interface ReserveUseCaseOptions {
  /**
   * True: a failed dollar-expense or reserve-purchase read rejects, so the
   * figure is right or absent (Dashboard, Telegram). False, the default: that
   * spending is left out instead (Reserve page, assistant). Decision D5.
   */
  strict?: boolean;
  /** False once a newer request replaced this one: it stops before computing and returns the empty reserve. */
  isCurrent?: () => boolean;
}

/** A club with no reserve read (no club, a superseded load, before the first one): nothing held, not supported. */
export function emptyReserve(asOf: string): ClubReserve {
  return buildReserveView(EMPTY_RESERVE_LEDGERS, { asOf });
}

/** The reserve of a club: its ledgers through `throughDate` and every figure of it at `asOf`. */
export async function loadReserve(
  db: ReserveDb,
  clubId: string,
  { throughDate, asOf = throughDate }: ReserveLoadParams,
  { strict = false, isCurrent }: ReserveUseCaseOptions = {},
): Promise<ClubReserve> {
  const ledgers = await (strict ? fetchReserveLedgers : fetchReserveLedgersLenient)(db, clubId, throughDate);
  if (isCurrent && !isCurrent()) return emptyReserve(asOf);
  return buildReserveView(ledgers, { asOf });
}

/**
 * What the reserve's sums held at the end of `day`, as Reports' "In the
 * reserve" shows it (REP-R21): the database's balance now
 * (`get_owner_reserve_balances`) when `day` is the business today, else its
 * balance on that day (`get_owner_reserve_sums_on`, 195). Owners only; null
 * for anyone else, on a failed read, or on a database without them.
 */
export async function loadReserveSumsOn(db: ReserveDb, clubId: string, { day, businessToday }: { day: string; businessToday: string }): Promise<number | null> {
  if (day === businessToday) return (await fetchReserveHoldings(db, clubId))?.sums ?? null;
  return fetchReserveSumsOn(db, clubId, day);
}
