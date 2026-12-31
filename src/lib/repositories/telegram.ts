import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseColumn } from '@/lib/supabase/errors';

/**
 * Reads only the Telegram side makes (docs/plans/unified-repositories-use-cases.md,
 * slice 8a): the daily report's delivery ledger, as the hourly run reads it
 * to skip settled dates, and the names an activity notice mentions. Each
 * function sends the query its caller sent before the move (13 December 2026,
 * HEAD af742e9c), unchanged. The caller passes the client (the service role).
 *
 * Nothing here writes: claiming, dispatching and completing a delivery
 * (`reportDelivery.ts`), claiming, releasing and expiring activity notices
 * (`activityDelivery.ts`) and recording an exchange's message
 * (`exchangeDelivery.ts`) stay where they are.
 */
export type TelegramDb = Pick<SupabaseClient, 'from'>;

/**
 * Which of `dates` have a settled scheduled report for this target and club:
 * delivered (`sent`) or quarantined (`manual_review`) in
 * `telegram_report_deliveries` (037), each as YYYY-MM-DD. Throws a failed read.
 */
export async function fetchSettledScheduledReportDates(
  db: TelegramDb,
  { clubId, targetKey, dates }: { clubId: string; targetKey: string; dates: string[] },
): Promise<string[]> {
  const { data, error } = await db
    .from('telegram_report_deliveries')
    .select('business_date')
    .eq('club_id', clubId)
    .eq('target_key', targetKey)
    .eq('delivery_key', 'scheduled')
    .in('business_date', dates)
    .in('status', ['sent', 'manual_review']);
  if (error) throw error;
  return (data ?? []).map((row: { business_date: string }) => String(row.business_date).slice(0, 10));
}

/** The tables an activity notice names rows of, and the columns it reads from each. */
export const ACTIVITY_LOOKUP_COLUMNS = {
  products: 'id, name',
  salary_employees: 'id, name',
  new_debts: 'id, person_name',
  cash_shortages: 'id, amount, date, created_at',
} as const;

export type ActivityLookupTable = keyof typeof ACTIVITY_LOOKUP_COLUMNS;

/**
 * The club's rows of one lookup table with these ids, as the read's result:
 * a notice leaves the names out when it fails (`loadActivityLookups` logs
 * it), so the error is given, not thrown.
 */
export async function fetchActivityLookupRows(
  db: TelegramDb,
  table: ActivityLookupTable,
  clubId: string,
  ids: string[],
): Promise<{ data: Array<Record<string, unknown>> | null; error: { message: string } | null }> {
  const read = (columns: string) => db.from(table).select(columns).eq('club_id', clubId).in('id', ids);
  let result = await read(`${ACTIVITY_LOOKUP_COLUMNS[table]}${table === 'products' ? ', unit' : ''}`);
  // Before 263 every product is in pieces.
  if (table === 'products' && isMissingDatabaseColumn(result.error, 'unit')) result = await read(ACTIVITY_LOOKUP_COLUMNS.products);
  const { data, error } = result;
  return { data: data as unknown as Array<Record<string, unknown>> | null, error };
}
