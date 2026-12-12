import DashboardPage from './DashboardPage';
import { Suspense } from 'react';
import { DashboardRouteSkeleton } from './DashboardRouteSkeleton';
import type { ClubMembership } from '@/types';
import { normalizeBusinessDayStartHour, serverTodayIso, yearMonthParam } from '@/lib/utils';
import { createClient } from '@/lib/supabase/server';
import { getDashboardBootstrap } from '@/lib/supabase/dashboardBootstrap';
import {
  buildDashboardDataFromSnapshot,
  getDashboardSnapshotRanges,
} from '@/lib/calculations/dashboardSnapshot';
import { fetchDashboardSnapshot } from '@/lib/supabase/dashboardSnapshot';
import { relatedClub } from '@/lib/supabase/memberships';

function selectedMembership(
  memberships: ClubMembership[],
  clubId: string,
) {
  return memberships.find((membership) => membership.club_id === clubId);
}

export default function DashboardRoute({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  return (
    <Suspense fallback={<DashboardRouteSkeleton />}>
      <DashboardSnapshotRoute searchParams={searchParams} />
    </Suspense>
  );
}

async function DashboardSnapshotRoute({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const bootstrap = await getDashboardBootstrap();

  if (!bootstrap?.initialSelectedClubId) return <DashboardPage />;

  const membership = selectedMembership(
    bootstrap.initialMemberships,
    bootstrap.initialSelectedClubId,
  );
  const club = relatedClub(membership?.clubs ?? null);
  if (!club) return <DashboardPage />;

  // The server runs in UTC; compute the club's business date in the app time
  // zone so the snapshot matches the range the browser will ask for.
  const now = new Date();
  const businessDayStartHour = normalizeBusinessDayStartHour(club.business_day_start_hour);
  const businessToday = serverTodayIso(now, businessDayStartHour);
  // The club's current business month, or the earlier month in the link (DASH-R27).
  const { month } = await searchParams;
  const ranges = getDashboardSnapshotRanges(businessToday, yearMonthParam(month) ?? undefined);
  const supabase = await createClient();
  const snapshot = await fetchDashboardSnapshot(supabase, bootstrap.initialSelectedClubId, ranges);

  // Errors and older databases without the RPC load on the client instead.
  if (!snapshot.data) return <DashboardPage />;

  const data = buildDashboardDataFromSnapshot({ ...ranges, payload: snapshot.data, businessToday, businessDayStartHour });

  return (
    <DashboardPage
      initialSnapshot={{
        clubId: bootstrap.initialSelectedClubId,
        data,
        range: ranges.range,
        // Browser Back can replay this server payload from the router cache;
        // the client only trusts it without refetching while it is fresh.
        generatedAt: now.getTime(),
      }}
    />
  );
}
