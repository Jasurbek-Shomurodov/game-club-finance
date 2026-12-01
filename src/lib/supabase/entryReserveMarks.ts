import type { SupabaseClient } from '@supabase/supabase-js';

/** The most ids `get_entry_reserve_marks` answers in one call (196). */
const MARKS_PER_CALL = 2000;

/**
 * Which of these one-tap reserve deposit ids (`entryReserveRequestId`) are
 * stored for the club (196). The marks only decorate the Reports entry sheet,
 * so they never break the report: before migration 196, or on any refusal or
 * failure, the answer is none and the sheet behaves as it did without them.
 */
export async function fetchEntryReserveMarks(
  supabase: SupabaseClient,
  clubId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return new Set();
  const chunks: string[][] = [];
  for (let start = 0; start < unique.length; start += MARKS_PER_CALL) chunks.push(unique.slice(start, start + MARKS_PER_CALL));
  const answers = await Promise.all(chunks.map(async (chunk) => {
    try {
      const { data, error } = await supabase.rpc('get_entry_reserve_marks', { p_club_id: clubId, p_ids: chunk });
      if (error || !Array.isArray(data)) return [];
      return data.filter((id): id is string => typeof id === 'string');
    } catch {
      return [];
    }
  }));
  return new Set(answers.flat());
}
