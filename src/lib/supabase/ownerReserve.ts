import type { SupabaseClient } from '@supabase/supabase-js';
import { isNoteRequiredError } from '@/lib/entryNote';
import { isDayCollectedError } from './dailyCashCollections';
import { isInsufficientBalanceError, isMissingDatabaseFunction } from './errors';
import { isMonthClosedError } from './monthCloses';
import type { OwnerWithdrawalPaymentMethod, OwnerWithdrawalSource } from '@/types';

export type ReserveErrorCode =
  | 'exceeds_available'
  | 'insufficient'
  /** On the chosen day the method held less than this (162's never-negative check): pick a later day. */
  | 'day_balance'
  | 'already_used'
  /** The deposit's id was recorded before for another amount or day: a one-tap entry move already went in (194). */
  | 'request_reused'
  /** An owner closed the exchange's month (278). Deposits, returns and withdrawals are not refused by it. */
  | 'month_closed'
  /** The exchange's day was collected, so it is closed (097). */
  | 'day_collected'
  /** An exchange needs a note of at least 3 words (108). */
  | 'note_required'
  | 'method_disabled'
  | 'migration_required'
  | 'forbidden'
  | 'failed';

export function reserveErrorCode(error: { code?: string | null; message?: string | null; hint?: string | null }, rpcName: string): ReserveErrorCode {
  if (isMissingDatabaseFunction(error as { code?: string; message?: string }, rpcName)) return 'migration_required';
  if (error.hint === 'reserve_exceeds_available') return 'exceeds_available';
  if (error.hint === 'reserve_insufficient') return 'insufficient';
  if (error.hint === 'reserve_already_used') return 'already_used';
  if (error.hint === 'reserve_request_reused') return 'request_reused';
  if (isMonthClosedError(error)) return 'month_closed';
  if (isDayCollectedError(error)) return 'day_collected';
  if (isNoteRequiredError(error)) return 'note_required';
  if (/not enabled for this club/i.test(error.message ?? '')) return 'method_disabled';
  if (isInsufficientBalanceError(error)) return 'day_balance';
  if (error.code === '42501') return 'forbidden';
  return 'failed';
}

export interface ReserveMoveInput {
  id: string;
  /** YYYY-MM whose owner profit the money leaves (deposit) or joins (return). */
  month: string;
  source: OwnerWithdrawalSource;
  /** Game Club only. */
  method: OwnerWithdrawalPaymentMethod | null;
  amount: number;
  comment: string;
  /** YYYY-MM-DD in `month`: the day the money moved (162). Omitted: the day it is recorded. */
  date?: string | null;
}

export interface ReserveMoveResult {
  failure: ReserveErrorCode | null;
  /** False when the id was already recorded, so a retried request is not reported twice. */
  created: boolean;
}

async function move(supabase: SupabaseClient, clubId: string, rpcName: string, input: ReserveMoveInput): Promise<ReserveMoveResult> {
  const args = {
    p_club_id: clubId,
    p_id: input.id,
    p_period_month: `${input.month}-01`,
    p_source: input.source,
    p_payment_method: input.source === 'game_club' ? input.method : null,
    p_amount: input.amount,
    p_comment: input.comment.trim() || null,
  };
  let { data, error } = await supabase.rpc(rpcName, input.date ? { ...args, p_date: input.date } : args);
  // Before migration 162 the RPC takes no date: record it on the day it is made, as before.
  if (error && input.date && isMissingDatabaseFunction(error, rpcName)) ({ data, error } = await supabase.rpc(rpcName, args));
  return error ? { failure: reserveErrorCode(error, rpcName), created: false } : { failure: null, created: data !== false };
}

const DEPOSIT_FROM_TILL_AND_COLLECTED = 'deposit_owner_profit_to_reserve';
const BAR_DEPOSIT_FROM_TILL_AND_COLLECTED = 'deposit_bar_profit_to_reserve';

/**
 * Sets owner profit aside in the reserve instead of withdrawing it. Server-side: /api/reserve.
 * A Game Club deposit goes through 198 and a Bar deposit through 201's
 * `deposit_bar_profit_to_reserve`: each takes what the till no longer holds
 * from collected money, so the month's whole money left can go in after a
 * collector took it. Without those migrations the till-only RPC decides.
 */
export async function depositToReserve(supabase: SupabaseClient, clubId: string, input: ReserveMoveInput): Promise<ReserveMoveResult> {
  const common = {
    p_club_id: clubId,
    p_id: input.id,
    p_period_month: `${input.month}-01`,
    p_amount: input.amount,
    p_comment: input.comment.trim() || null,
    p_date: input.date || null,
  };
  let rpcName: string;
  let args: Record<string, unknown>;
  if (input.source === 'bar') {
    rpcName = BAR_DEPOSIT_FROM_TILL_AND_COLLECTED;
    args = common;
  } else if (input.method) {
    rpcName = DEPOSIT_FROM_TILL_AND_COLLECTED;
    args = { ...common, p_payment_method: input.method };
  } else {
    return move(supabase, clubId, 'move_owner_profit_to_reserve', input);
  }
  const { data, error } = await supabase.rpc(rpcName, args);
  if (error && isMissingDatabaseFunction(error, rpcName)) return move(supabase, clubId, 'move_owner_profit_to_reserve', input);
  return error ? { failure: reserveErrorCode(error, rpcName), created: false } : { failure: null, created: data !== false };
}

/** Gives reserve money back to a month's owner profit, where it can be withdrawn. Server-side: /api/reserve. */
export const returnFromReserve = (supabase: SupabaseClient, clubId: string, input: ReserveMoveInput) => move(supabase, clubId, 'return_owner_reserve', input);

export interface ReserveExchangeInput {
  /** The money_exchanges row's id; also the idempotency key. */
  id: string;
  /** The reserve entry for the sums half. */
  entryId: string;
  /** YYYY-MM-DD, not after the club's business today. */
  date: string;
  /** buy: sums into dollars (`amount` in sums); sell: dollars into sums (`amount` in dollars). */
  direction: 'buy' | 'sell';
  /** The Game Club method the sums pass through. */
  method: 'cash' | 'terminal' | 'card';
  amount: number;
  /** UZS per one dollar. */
  rate: number;
  comment: string;
}

/** Buys or sells dollars with the reserve's own sums, both halves at once (170). Server-side: /api/reserve/exchange. */
export async function exchangeInReserve(supabase: SupabaseClient, clubId: string, input: ReserveExchangeInput): Promise<ReserveMoveResult> {
  const { data, error } = await supabase.rpc('exchange_owner_reserve', {
    p_club_id: clubId,
    p_id: input.id,
    p_entry_id: input.entryId,
    p_date: input.date,
    p_direction: input.direction,
    p_method: input.method,
    p_amount: input.amount,
    p_rate: input.rate,
    p_comment: input.comment.trim(),
  });
  return error ? { failure: reserveErrorCode(error, 'exchange_owner_reserve'), created: false } : { failure: null, created: data !== false };
}

export async function deleteReserveEntry(supabase: SupabaseClient, clubId: string, entryId: string): Promise<ReserveErrorCode | null> {
  const { error } = await supabase.rpc('delete_owner_reserve_entry', { p_club_id: clubId, p_entry_id: entryId });
  return error ? reserveErrorCode(error, 'delete_owner_reserve_entry') : null;
}

export interface ReserveHoldings {
  /** Every sum the reserve holds, both sides and all methods but dollars: what a reserve purchase can spend (155). */
  sums: number;
  game_club: Record<'total' | OwnerWithdrawalPaymentMethod, number>;
  bar: { total: number };
}

/** What the reserve holds, for the expense form. Owners only; null for anyone else or before migration 136. */
export async function fetchReserveHoldings(supabase: SupabaseClient, clubId: string): Promise<ReserveHoldings | null> {
  const { data, error } = await supabase.rpc('get_owner_reserve_balances', { p_club_id: clubId });
  if (error || !data) return null;
  const raw = data as { sums?: number | string; game_club?: Record<string, number | string>; bar?: Record<string, number | string> };
  const n = (value: number | string | undefined) => Number(value ?? 0);
  // A purchase is paid in sums: the reserve's dollars (143) are spent as dollar expenses instead.
  const gameClubSums = n(raw.game_club?.total) - n(raw.game_club?.usd);
  return {
    // Before 155 the database has no pot; the same sum is what it would report.
    sums: raw.sums === undefined ? gameClubSums + n(raw.bar?.total) : n(raw.sums),
    game_club: {
      total: gameClubSums,
      cash: n(raw.game_club?.cash),
      terminal: n(raw.game_club?.terminal),
      card: n(raw.game_club?.card),
      playstation: n(raw.game_club?.playstation),
    },
    bar: { total: n(raw.bar?.total) },
  };
}

/**
 * What the reserve's sums held at the end of `date` (195), without its dollars,
 * as `fetchReserveHoldings`' `sums` counts today. Owners only; null for anyone
 * else, on a failed read, or before migration 195.
 */
export async function fetchReserveSumsOn(supabase: SupabaseClient, clubId: string, date: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('get_owner_reserve_sums_on', { p_club_id: clubId, p_date: date });
  if (error || data === null || data === undefined) return null;
  const sums = Number(data);
  return Number.isFinite(sums) ? sums : null;
}
