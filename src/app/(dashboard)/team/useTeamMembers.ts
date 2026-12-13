'use client';

import { useCallback, useMemo } from 'react';
import { announceActivity } from '@/lib/activityNotices';
import { createClient, mutateFinanceRequest } from '@/lib/supabase/client';
import { fetchTeamRows, type TeamData } from '@/lib/repositories/team';
import { useClubQuery } from '@/lib/useClubQuery';
import { buildTeamMembers, notifyTeamChanged } from '@/lib/team';
import type { FeatureKey } from '@/lib/permissions';
import type { Club, UserRole } from '@/types';

export type RejectResult = 'rejected' | 'has_access' | 'gone' | 'error';

const EMPTY_TEAM: TeamData = { profiles: [], memberships: [], hasFeatureAccess: true };

/**
 * Team data for the owner's team page and its writes.
 *
 * The rows come from `fetchTeamRows` (`repositories/team.ts`: RLS 074 limits
 * them to the caller's own profile, people who share a club with them, and
 * open access requests); `buildTeamMembers` lists only those in
 * `managedClubs` (active clubs the caller owns).
 *
 * Every write reports whether a row was actually changed: RLS silently skips
 * rows the caller may not touch, which must not look like success.
 */
export function useTeamMembers({ enabled, managedClubs }: { enabled: boolean; managedClubs: ReadonlyArray<Pick<Club, 'id' | 'name'>> }) {
  const loadTeam = useCallback(async (isCurrent: () => boolean) => {
    try {
      return await fetchTeamRows(createClient());
    } catch (loadError) {
      if (isCurrent()) console.error('Failed to load team', loadError);
      throw loadError;
    }
  }, []);
  const team = useClubQuery(enabled ? loadTeam : null, EMPTY_TEAM);
  const { reload: load, setData: setTeam } = team;
  const { profiles: profileRows, memberships: membershipRows, hasFeatureAccess: featureAccessAvailable } = team.data;
  // While not enabled the team is still loading, not empty.
  const loading = !enabled || team.loading;

  const members = useMemo(
    () => buildTeamMembers(profileRows, membershipRows, managedClubs),
    [managedClubs, membershipRows, profileRows],
  );

  /** Grants club access; approving a request is the same write. */
  const addAccess = useCallback(async (userId: string, clubId: string, role: UserRole) => {
    const { error } = await createClient()
      .from('club_memberships')
      .insert({ club_id: clubId, user_id: userId, role });
    if (error) {
      console.error('Failed to add club access', error);
      return false;
    }
    announceActivity(clubId);
    notifyTeamChanged();
    await load({ silent: true });
    return true;
  }, [load]);

  const updateRole = useCallback(async (userId: string, clubId: string, role: UserRole) => {
    const { data, error } = await createClient()
      .from('club_memberships')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('club_id', clubId)
      .eq('user_id', userId)
      .select('user_id');
    if (error || !data?.length) {
      console.error('Failed to update role', error ?? 'no membership row was updated');
      return false;
    }
    announceActivity(clubId);
    await load({ silent: true });
    return true;
  }, [load]);

  const removeAccess = useCallback(async (userId: string, clubId: string) => {
    const { data, error } = await createClient()
      .from('club_memberships')
      .delete()
      .eq('club_id', clubId)
      .eq('user_id', userId)
      .select('user_id');
    if (error || !data?.length) {
      console.error('Failed to remove club access', error ?? 'no membership row was deleted');
      return false;
    }
    announceActivity(clubId);
    notifyTeamChanged();
    await load({ silent: true });
    return true;
  }, [load]);

  /** Saves page access optimistically and puts the previous value back on failure. */
  const updateFeatureAccess = useCallback(async (
    userId: string,
    clubId: string,
    nextAccess: FeatureKey[],
    previousAccess: FeatureKey[] | null,
  ) => {
    const setAccess = (featureAccess: FeatureKey[] | null) => setTeam((current) => ({
      ...current,
      memberships: current.memberships.map((row) => (
        row.user_id === userId && row.club_id === clubId ? { ...row, feature_access: featureAccess } : row
      )),
    }));

    setAccess(nextAccess);
    try {
      const { data, error } = await createClient()
        .from('club_memberships')
        .update({ feature_access: nextAccess, updated_at: new Date().toISOString() })
        .eq('club_id', clubId)
        .eq('user_id', userId)
        .select('user_id');
      if (error || !data?.length) {
        console.error('Failed to update feature access', error ?? 'no membership row was updated');
        setAccess(previousAccess);
        return false;
      }
      announceActivity(clubId);
      return true;
    } catch (saveError) {
      console.error('Failed to update feature access', saveError);
      setAccess(previousAccess);
      return false;
    }
  }, [setTeam]);

  /** Rejects an open request server-side (the route re-checks it atomically). */
  const reject = useCallback(async (userId: string): Promise<RejectResult> => {
    const result = await postReject(userId);
    if (result !== 'error') {
      notifyTeamChanged();
      await load({ silent: true });
    }
    return result;
  }, [load]);

  /**
   * Rejects every listed open request, one route call at a time so each one
   * gets the same owner check and row lock as a single reject. Reloads once.
   */
  const rejectMany = useCallback(async (userIds: string[]): Promise<RejectResult[]> => {
    const results: RejectResult[] = [];
    for (const userId of userIds) results.push(await postReject(userId));
    if (results.some((result) => result !== 'error')) notifyTeamChanged();
    await load({ silent: true });
    return results;
  }, [load]);

  return {
    members,
    loading,
    loadFailed: team.error,
    featureAccessAvailable,
    load,
    addAccess,
    updateRole,
    removeAccess,
    updateFeatureAccess,
    reject,
    rejectMany,
  };
}

async function postReject(userId: string): Promise<RejectResult> {
  try {
    const response = await mutateFinanceRequest('/api/team/reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    if (response.ok) return 'rejected';
    if (response.status === 409) return 'has_access';
    if (response.status === 404) return 'gone';
    console.error('Failed to reject request', response.status);
    return 'error';
  } catch (rejectError) {
    console.error('Failed to reject request', rejectError);
    return 'error';
  }
}
