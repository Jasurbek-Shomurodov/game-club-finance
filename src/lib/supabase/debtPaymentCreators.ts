import type { SupabaseClient } from '@supabase/supabase-js';
import type { MoneyReportDebtPaymentRow } from '@/lib/calculations/moneyReport';
import { fetchAllRows } from './pagination';
import { fetchProfileNames } from './profileNames';

interface DebtPaymentAuthorRow {
  id: string;
  created_by: string | null;
}

/**
 * The period's debt payments with the name of the member who recorded each.
 *
 * The money report snapshot (047/156) returns debt payments without their
 * author, so the closeout and the entry sheet showed "Unknown user". This reads
 * `created_by` (086) for the same club and dates and names it from `profiles`.
 * A payment recorded before 086 has no author and stays unnamed. A failed read
 * leaves the rows as they are: the author is a label, never a figure.
 */
export async function withDebtPaymentCreators(
  supabase: Pick<SupabaseClient, 'from'>,
  clubId: string,
  from: string,
  to: string,
  rows: MoneyReportDebtPaymentRow[],
): Promise<MoneyReportDebtPaymentRow[]> {
  if (rows.length === 0) return rows;
  try {
    const result = await fetchAllRows<DebtPaymentAuthorRow>(() => supabase
      .from('debt_payments')
      .select('id,created_by')
      .eq('club_id', clubId)
      .gte('date', from)
      .lte('date', to)
      .order('id', { ascending: true }));
    if (result.error) return rows;
    const authors = new Map((result.data ?? []).map((row) => [row.id, row.created_by]));
    const names = await fetchProfileNames(supabase, authors.values());
    return rows.map((row) => {
      const author = row.id ? authors.get(row.id) ?? null : null;
      return { ...row, created_by: author, creator_name: author ? names.get(author) ?? null : null };
    });
  } catch {
    return rows;
  }
}
