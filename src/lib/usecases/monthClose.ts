import type { SupabaseClient } from '@supabase/supabase-js';
import { reviewMonthClose, type MonthCloseReview } from '@/lib/calculations/monthClose';
import { fetchDailyCashEntryDates } from '@/lib/repositories/dailyCash';
import { fetchDailyCashCollections } from '@/lib/supabase/dailyCashCollections';
import { monthRange } from '@/lib/utils';
import type { OwnerWithdrawalSource } from '@/types';

/**
 * What an owner is told before closing a month (YYYY-MM, OWN-R69): its days
 * nobody closed, its days without income saved and the sides that are below
 * zero. `left` is each side's left to take, as Owner Profit already shows it.
 * A failed read rejects: the owner is never told "nothing to check" wrongly.
 */
export async function loadMonthCloseReview(
  db: SupabaseClient,
  clubId: string,
  month: string,
  left: Readonly<Record<OwnerWithdrawalSource, number>>,
): Promise<MonthCloseReview> {
  const { from, to } = monthRange(month);
  const days = Array.from({ length: Number(to.slice(8)) }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
  const [entryDates, closings] = await Promise.all([
    fetchDailyCashEntryDates(db, clubId, days),
    fetchDailyCashCollections(db, clubId, from, to),
  ]);
  return reviewMonthClose({ to, entryDates, closedDates: closings.map(({ date }) => date), left });
}
