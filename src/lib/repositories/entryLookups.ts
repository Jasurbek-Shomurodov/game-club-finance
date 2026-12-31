import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The ledger rows an API route reads around its own write
 * (docs/plans/unified-repositories-use-cases.md, slice 9): the row it is
 * about to delete or correct (to check it and to announce it), the row a
 * retried or finished write saved (to answer with it or announce it), and
 * what a collect request stored. No figure is computed from them.
 *
 * Each function sends the query its route sent before the move (HEAD
 * 67e2790d), unchanged: scoped to the club, the same columns and filters. It
 * returns the PostgREST request itself, so the route awaits it where it did
 * and decides what a failed or empty lookup means, as before. The caller
 * passes the client (the signed-in member's server client: RLS decides what
 * it may read).
 */

/** One daily income entry's incomes by id (`/api/daily-cash`: the deletion's notice). */
export function lookupDailyCashEntryIncomes(supabase: SupabaseClient, clubId: string, entryId: string) {
  return supabase
    .from('daily_cash_entries')
    .select('date, cash_income, terminal_income, card_income, playstation_income, qr_income, qr_kind, terminal_kind')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
}

/** One daily income entry's incomes and comment by id (`/api/daily-cash`: a correction's before, for its notice). */
export function lookupDailyCashEntryWithComment(supabase: SupabaseClient, clubId: string, entryId: string) {
  return supabase
    .from('daily_cash_entries')
    .select('date, cash_income, terminal_income, card_income, playstation_income, qr_income, qr_kind, terminal_kind, comment')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
}

/** A date's daily income entry: its Terminal amount, when it was made and last saved, and the count of the online payments it names (`/api/daily-cash/online-payments`). */
export function lookupDailyCashEntryCount(supabase: SupabaseClient, clubId: string, date: string) {
  return supabase
    .from('daily_cash_entries')
    .select('terminal_income, qr_kind, created_at, updated_at, payment_count_id')
    .eq('club_id', clubId)
    .eq('date', date)
    .maybeSingle();
}

/** One expense by id, every column (`/api/expenses`: a retried save, a deletion, a correction). */
export function lookupExpense(supabase: SupabaseClient, clubId: string, expenseId: string) {
  return supabase
    .from('expenses')
    .select('*')
    .eq('club_id', clubId)
    .eq('id', expenseId)
    .maybeSingle();
}

/** One money exchange by id, every column (`/api/exchanges` and `/api/reserve/exchange`: the saved row). */
export function lookupMoneyExchange(supabase: SupabaseClient, clubId: string, exchangeId: string) {
  return supabase
    .from('money_exchanges')
    .select('*')
    .eq('club_id', clubId)
    .eq('id', exchangeId)
    .maybeSingle();
}

/** One money exchange's notice fields and message by id (`/api/exchanges`: the deletion's notice). */
export function lookupMoneyExchangeForNotice(supabase: SupabaseClient, clubId: string, exchangeId: string) {
  return supabase
    .from('money_exchanges')
    .select('date, from_method, to_method, from_amount, to_amount, comment, telegram_chat_id, telegram_message_id')
    .eq('club_id', clubId)
    .eq('id', exchangeId)
    .maybeSingle();
}

/** One owner reserve entry's date and collected mark by id (`/api/reserve`: whether a deleted deposit gives a closed day money back). */
export function lookupReserveEntryDate(supabase: SupabaseClient, clubId: string, entryId: string) {
  return supabase
    .from('owner_reserve_entries')
    .select('entry_date, from_collected')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
}

/** One owner reserve deposit or return by id (`/api/reserve`: the deletion's checks and notice). */
export function lookupReserveEntry(supabase: SupabaseClient, clubId: string, entryId: string) {
  return supabase
    .from('owner_reserve_entries')
    .select('kind, period_month, source, payment_method, amount, comment')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
}

/** A day's collections, oldest first (`/api/collections`: what reopening the day gives back). */
export function lookupDayCollections(supabase: SupabaseClient, clubId: string, date: string) {
  return supabase
    .from('money_collections')
    .select('request_id, payment_method, amount')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('created_at', { ascending: true });
}

/** What one collect request stored for one method (`/api/money-collections`: a repeated request's answer). */
export function lookupStoredCollection(supabase: SupabaseClient, clubId: string, requestId: string, method: string) {
  return supabase
    .from('money_collections')
    .select('amount')
    .eq('club_id', clubId)
    .eq('request_id', requestId)
    .eq('payment_method', method)
    .maybeSingle();
}
