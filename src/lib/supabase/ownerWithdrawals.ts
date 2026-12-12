import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseFunction } from './errors';

/**
 * One withdrawal from the Owner Profit form, as one of the five withdrawal
 * RPCs takes it. `month` is the profit month `YYYY-MM`.
 */
export type OwnerWithdrawalInput =
  /** Game Club money of one payment method (066). */
  | { kind: 'method'; clubId: string; month: string; paymentMethod: string; amount: number; comment: string | null }
  /** "All" with payment methods: Game Club by method, then the bar (142). */
  | { kind: 'all_by_method'; clubId: string; month: string; amount: number; comment: string | null }
  /** One source, or "All" without payment methods (051). */
  | { kind: 'month'; clubId: string; month: string; source: string; amount: number; comment: string | null }
  /** From collected money: a Game Club method or 'bar', taken on `date` (218). */
  | { kind: 'collected'; clubId: string; month: string; line: string; amount: number; comment: string | null; date: string }
  /** From the reserve's sums, today (218). */
  | { kind: 'reserve'; clubId: string; amount: number; comment: string | null };

export interface OwnerWithdrawalRpc {
  name: string;
  /** The arguments of the call without a request id (the signatures before migration 222). */
  params: Record<string, unknown>;
}

/** The RPC a withdrawal is saved with and its arguments, without the request id. */
export function ownerWithdrawalRpc(input: OwnerWithdrawalInput): OwnerWithdrawalRpc {
  switch (input.kind) {
    case 'method':
      return {
        name: 'withdraw_owner_game_club_money_by_method',
        params: { p_club_id: input.clubId, p_period_month: `${input.month}-01`, p_payment_method: input.paymentMethod, p_amount: input.amount, p_comment: input.comment },
      };
    case 'all_by_method':
      return {
        name: 'withdraw_owner_money_all_by_method',
        params: { p_club_id: input.clubId, p_period_month: `${input.month}-01`, p_amount: input.amount, p_comment: input.comment },
      };
    case 'month':
      return {
        name: 'withdraw_owner_money_for_month',
        params: { p_club_id: input.clubId, p_period_month: `${input.month}-01`, p_source: input.source, p_amount: input.amount, p_comment: input.comment },
      };
    case 'collected':
      return {
        name: 'withdraw_owner_money_from_collected',
        params: { p_club_id: input.clubId, p_period_month: `${input.month}-01`, p_payment_method: input.line, p_amount: input.amount, p_comment: input.comment, p_date: input.date },
      };
    case 'reserve':
      return {
        name: 'withdraw_owner_money_from_reserve',
        params: { p_club_id: input.clubId, p_amount: input.amount, p_comment: input.comment },
      };
  }
}

/**
 * What one form fill sends: the same key means the same withdrawal, so a
 * retry of it keeps its request id and a changed form gets a new one.
 */
export function ownerWithdrawalRequestKey(input: OwnerWithdrawalInput): string {
  const { name, params } = ownerWithdrawalRpc(input);
  return JSON.stringify([name, params]);
}

export interface OwnerWithdrawalResult {
  error: { code?: string; message?: string; hint?: string | null; details?: string | null } | null;
  /** The RPC that answered (for the missing-function message). */
  rpcName: string;
}

/**
 * Saves a withdrawal through the migration 222 overload with the form's
 * request id, so a retry after a lost answer is stored once. A database
 * without 222 gets the older call without the id (invariant 8).
 */
export async function recordOwnerWithdrawal(
  supabase: SupabaseClient,
  input: OwnerWithdrawalInput,
  requestId: string,
): Promise<OwnerWithdrawalResult> {
  const { name, params } = ownerWithdrawalRpc(input);
  const result = await supabase.rpc(name, { ...params, p_request_id: requestId });
  if (!isMissingDatabaseFunction(result.error, name)) return { error: result.error, rpcName: name };
  const older = await supabase.rpc(name, params);
  return { error: older.error, rpcName: name };
}

/** The request id was already used for a different withdrawal (222). */
export function isWithdrawalRequestReusedError(error: { hint?: string | null; message?: string | null } | null | undefined): boolean {
  return Boolean(error) && (error?.hint === 'withdrawal_request_reused' || /already been used for a different withdrawal/i.test(error?.message ?? ''));
}

/**
 * The database or the API answered with a refusal, so nothing was stored and
 * the form's request id can be freed. An error without a code (a dropped
 * connection, a timeout) may hide a stored withdrawal: the id is kept.
 */
export function isSureWithdrawalRefusal(error: { code?: string | null } | null | undefined): boolean {
  return Boolean(error?.code);
}
