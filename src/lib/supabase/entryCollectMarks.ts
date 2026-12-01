import type { SupabaseClient } from '@supabase/supabase-js';

/** Ids per read: 100 UUIDs keep the `in` filter well under the URL limit. */
const IDS_PER_READ = 100;

/**
 * Which of these one-tap collection ids (`entryCollectRequestId`) are stored
 * for the club in `money_collections` (169; its RLS lets reports, expenses and
 * collection members read the club's rows), and how much each collected. A
 * one-tap collect saves one row per id, so the amount is that row's. The
 * marks only decorate the Reports entry sheet, so they never break the
 * report: before migration 169, or on any refusal or failure, the answer is
 * none.
 */
export async function fetchEntryCollectMarks(
  supabase: SupabaseClient,
  clubId: string,
  ids: readonly string[],
): Promise<Record<string, number>> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return {};
  const chunks: string[][] = [];
  for (let start = 0; start < unique.length; start += IDS_PER_READ) chunks.push(unique.slice(start, start + IDS_PER_READ));
  const answers = await Promise.all(chunks.map(async (chunk) => {
    try {
      const { data, error } = await supabase
        .from('money_collections')
        .select('request_id,amount')
        .eq('club_id', clubId)
        .in('request_id', chunk);
      if (error || !Array.isArray(data)) return [];
      return data.flatMap((row) => {
        const { request_id: id, amount } = row as { request_id?: unknown; amount?: unknown };
        const value = Number(amount);
        return typeof id === 'string' && Number.isFinite(value) ? [[id, value] as const] : [];
      });
    } catch {
      return [];
    }
  }));
  const stored: Record<string, number> = {};
  answers.flat().forEach(([id, amount]) => { stored[id] = (stored[id] ?? 0) + amount; });
  return stored;
}
