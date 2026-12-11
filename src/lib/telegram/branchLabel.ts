import { pickLocalized } from '@/lib/showcase';
import { createServiceClient } from '@/lib/supabase/service';

/**
 * How a staff group shared by several branches tells them apart: the public
 * page's branch name (ru first), else the club name. Both Pixel clubs share
 * one club name, so the label must not depend on who recorded the entry: it is
 * read with the service client (showcase RLS hides the page from callers
 * without the showcase feature), only for a club whose write the caller's RPC
 * already authorized, and only those two public columns. Server only.
 */
export async function branchLabel(clubId: string, logTag = '[telegram/salary]'): Promise<string | null> {
  try {
    const service = createServiceClient();
    const [{ data: showcase }, { data: club }] = await Promise.all([
      service.from('club_showcases').select('translations').eq('club_id', clubId).maybeSingle(),
      service.from('clubs').select('name').eq('id', clubId).maybeSingle(),
    ]);
    const translations = showcase?.translations as Record<string, unknown> | null | undefined;
    const branch = translations?.branch && typeof translations.branch === 'object' ? translations.branch as Record<string, unknown> : null;
    const clubName = typeof club?.name === 'string' && club.name.trim() ? club.name.trim() : null;
    return pickLocalized(branch, 'ru', clubName);
  } catch (error) {
    // The notice still goes out, just without the branch.
    console.error(`${logTag} branch label was not read`, { clubId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
