import type { SupabaseClient } from '@supabase/supabase-js';

/** What a `salary` expense paid, when it was not an ordinary salary payment. */
export type SalaryExpenseKind = 'advance' | 'loan';

/** The most salary entry ids one `expenses` read asks for, so the address stays short. */
const IDS_PER_READ = 100;
/** More advances and loans than a period of Reports holds; one read, no paging. */
const MOST_ENTRIES = 1000;

type FlaggedEntry = { id: string; is_advance: boolean | null; is_loan: boolean | null };
type LinkedExpense = { id: string; salary_entry_id: string | null };

/**
 * Which of the period's `salary` expenses paid an advance (197) or a loan to
 * an employee (209), by expense id. An expense that is not listed is an
 * ordinary salary payment.
 *
 * A salary expense carries its entry's date (059), so the period's flagged
 * entries are read first, then the expenses linked to them. The answer only
 * names rows on Reports, so it never breaks the report: before 197 or 209, or
 * on any refusal or failure, it is empty and every row reads "Salary".
 */
export async function fetchSalaryExpenseKinds(
  supabase: SupabaseClient,
  clubId: string,
  from: string,
  to: string,
): Promise<Record<string, SalaryExpenseKind>> {
  try {
    const entries = await supabase
      .from('salary_entries')
      .select('id,is_advance,is_loan')
      .eq('club_id', clubId)
      .eq('kind', 'payment')
      .gte('date', from)
      .lte('date', to)
      .or('is_advance.eq.true,is_loan.eq.true')
      .limit(MOST_ENTRIES);
    if (entries.error || !Array.isArray(entries.data)) return {};
    const kindByEntry = new Map<string, SalaryExpenseKind>();
    for (const entry of entries.data as FlaggedEntry[]) {
      if (entry.is_loan === true) kindByEntry.set(entry.id, 'loan');
      else if (entry.is_advance === true) kindByEntry.set(entry.id, 'advance');
    }
    const ids = Array.from(kindByEntry.keys());
    if (ids.length === 0) return {};

    const chunks: string[][] = [];
    for (let start = 0; start < ids.length; start += IDS_PER_READ) chunks.push(ids.slice(start, start + IDS_PER_READ));
    const reads = await Promise.all(chunks.map((chunk) => supabase
      .from('expenses')
      .select('id,salary_entry_id')
      .eq('club_id', clubId)
      .in('salary_entry_id', chunk)));

    const kinds: Record<string, SalaryExpenseKind> = {};
    for (const read of reads) {
      if (read.error || !Array.isArray(read.data)) continue;
      for (const expense of read.data as LinkedExpense[]) {
        const kind = expense.salary_entry_id ? kindByEntry.get(expense.salary_entry_id) : undefined;
        if (kind) kinds[expense.id] = kind;
      }
    }
    return kinds;
  } catch {
    return {};
  }
}
