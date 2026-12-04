import type { SupabaseClient } from '@supabase/supabase-js';
import { serverTodayIso } from '@/lib/utils';
import { addDaysIso, DAILY_REPORT_UTC_HOUR, dailyReportRunDateIso } from './sendDailyFinanceReport';

/**
 * Business dates a scheduled run looks back over: the newest due date is the
 * report the run is for, the older ones are caught up when their day was
 * closed late and their report never went out.
 */
export const REPORT_CATCH_UP_DAYS = 3;

/**
 * When the scheduled report of `businessDate` is first due: 08:00 Tashkent
 * (`DAILY_REPORT_UTC_HOUR`) of the run day that carries it. The cron runs
 * hourly, so this keeps a club whose day starts before 08:00 from getting its
 * report earlier than 08:00.
 */
export function scheduledReportDueAt(businessDate: string, businessDayStartHour: number): Date {
  const [year, month, day] = dailyReportRunDateIso(businessDate, businessDayStartHour)
    .split('-')
    .map(Number);
  return new Date(Date.UTC(year, month - 1, day, DAILY_REPORT_UTC_HOUR));
}

/**
 * The business dates a scheduled run at `now` may deliver, oldest first: the
 * `REPORT_CATCH_UP_DAYS` dates before the club's current business date whose
 * report is already due. The last one is the run's own (primary) date.
 */
export function scheduledReportCandidates(now: Date, businessDayStartHour: number): string[] {
  const currentBusinessDate = serverTodayIso(now, businessDayStartHour);
  const candidates: string[] = [];
  for (let back = REPORT_CATCH_UP_DAYS; back >= 1; back -= 1) {
    const businessDate = addDaysIso(currentBusinessDate, -back);
    if (scheduledReportDueAt(businessDate, businessDayStartHour).getTime() <= now.getTime()) {
      candidates.push(businessDate);
    }
  }
  return candidates;
}

/**
 * The given business dates the club has closed: a daily cash entry exists for
 * them (an all-zero entry counts). Throws when the read fails.
 */
export async function closedBusinessDates(
  supabase: SupabaseClient,
  clubId: string,
  dates: string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const { data, error } = await supabase
    .from('daily_cash_entries')
    .select('date')
    .eq('club_id', clubId)
    .in('date', dates);
  if (error) throw error;
  return new Set((data ?? []).map((row: { date: string }) => String(row.date).slice(0, 10)));
}

/**
 * The given business dates whose scheduled report for this target is settled:
 * delivered (`sent`) or quarantined (`manual_review`), so an automatic run must
 * not touch them again. Throws when the read fails.
 */
export async function settledScheduledDates(
  supabase: SupabaseClient,
  targetKey: string,
  clubId: string,
  dates: string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const { data, error } = await supabase
    .from('telegram_report_deliveries')
    .select('business_date')
    .eq('club_id', clubId)
    .eq('target_key', targetKey)
    .eq('delivery_key', 'scheduled')
    .in('business_date', dates)
    .in('status', ['sent', 'manual_review']);
  if (error) throw error;
  return new Set(
    (data ?? []).map((row: { business_date: string }) => String(row.business_date).slice(0, 10)),
  );
}
