import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { countPendingRequests, type TeamMembershipRow, type TeamProfileRow } from '@/lib/team';

/**
 * The team repository (docs/plans/unified-repositories-use-cases.md, slice 9):
 * the reads of `profiles` and `club_memberships` behind the Team page, the
 * Team item's request badge and the shell's own name and role. No figure; the
 * Team page's writes (grant, role, page access, removal, rejection) stay
 * where they are. The caller passes the client.
 *
 * Moved from `team/useTeamMembers.ts`, `components/layout/usePendingTeamCount.ts`
 * and `components/layout/DashboardShell.tsx` without a change (HEAD 67e2790d):
 * the same reads, in the same order, with the same arguments and fallbacks.
 */

const PROFILE_COLUMNS = 'id, full_name, email, role, created_at, updated_at';

export interface TeamData {
  profiles: TeamProfileRow[];
  memberships: TeamMembershipRow[];
  hasFeatureAccess: boolean;
}

/**
 * Every profile and membership the caller may read, for the Team page.
 *
 * RLS (074) limits the reads to the caller's own profile, people who share a
 * club with them, and open access requests; memberships to the caller's clubs.
 * Every readable membership is loaded, so a teammate from a club the caller
 * does not own is never mistaken for an access request. A failed read rejects
 * with an `Error` carrying its message.
 */
export async function fetchTeamRows(supabase: SupabaseClient): Promise<TeamData> {
  const profiles = (columns: string) => fetchAllRows<TeamProfileRow>(() => supabase
    .from('profiles')
    .select(columns)
    .order('full_name', { ascending: true })
    .order('id', { ascending: true }) as never);
  const memberships = (columns: string) => fetchAllRows<TeamMembershipRow>(() => supabase
    .from('club_memberships')
    .select(columns)
    .order('club_id', { ascending: true })
    .order('user_id', { ascending: true }) as never);

  let [profileRes, membershipRes] = await Promise.all([
    profiles(`${PROFILE_COLUMNS}, access_rejected_at`),
    memberships('club_id, user_id, role, feature_access'),
  ]);

  // Before 072 there is no rejection mark; every member-less profile is pending.
  // Before feature_access, members keep their role defaults. Both
  // compatibility retries run together rather than one after the other.
  const hasRejectionMark = !isMissingDatabaseColumn(profileRes.error, 'access_rejected_at');
  const hasFeatureAccess = !isMissingDatabaseColumn(membershipRes.error, 'feature_access');
  [profileRes, membershipRes] = await Promise.all([
    hasRejectionMark ? profileRes : profiles(PROFILE_COLUMNS),
    hasFeatureAccess ? membershipRes : memberships('club_id, user_id, role'),
  ]);

  const error = profileRes.error ?? membershipRes.error;
  if (error) throw new Error(error.message);
  return {
    profiles: profileRes.data ?? [],
    memberships: membershipRes.data ?? [],
    hasFeatureAccess,
  };
}

type PendingProfileRow = { id: string; access_rejected_at?: string | null };

/**
 * The number of open access requests (people with no club access who were not
 * rejected), or null when it cannot be read.
 */
export async function fetchPendingAccessCount(supabase: SupabaseClient): Promise<number | null> {
  // Migration 149 counts in the database; the same rows, without downloading them.
  const counted = await supabase.rpc('count_pending_access_requests');
  if (!counted.error) return Number(counted.data ?? 0);
  if (!isMissingDatabaseFunction(counted.error, 'count_pending_access_requests')) return null;

  // Compatibility path until migration 149 reaches the database.
  const profiles = (columns: string) => fetchAllRows<PendingProfileRow>(() => supabase
    .from('profiles')
    .select(columns)
    .order('id') as never);

  const [initialProfileRes, membershipRes] = await Promise.all([
    profiles('id, access_rejected_at'),
    fetchAllRows<{ user_id: string }>(() => supabase
      .from('club_memberships')
      .select('user_id')
      .order('user_id')
      .order('club_id')),
  ]);
  // Before 072 there is no rejection mark; every member-less profile is pending.
  const profileRes = isMissingDatabaseColumn(initialProfileRes.error, 'access_rejected_at')
    ? await profiles('id')
    : initialProfileRes;
  if (profileRes.error || membershipRes.error) return null;
  return countPendingRequests(profileRes.data ?? [], membershipRes.data ?? []);
}

/** The signed-in user's own name and app role, as the shell shows them; the caller decides what a failed read means. */
export function fetchOwnProfile(supabase: SupabaseClient, userId: string) {
  return supabase
    .from('profiles')
    .select('full_name, role')
    .eq('id', userId)
    .maybeSingle();
}
