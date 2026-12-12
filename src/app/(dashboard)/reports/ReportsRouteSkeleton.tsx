'use client';

import { SkeletonStatus } from '@/components/PresentationFoundation';
import { useClub } from '@/components/layout/DashboardShell';
import { ReportsSkeleton } from './ReportsSkeleton';
import type { ReportsView } from './ReportsTabs';

/**
 * The route placeholder for the member looking at it (REP-R66): the reserve's
 * tile and its "Put in" in "Where the money is", and the Write-offs ledger,
 * only for an owner, as ReportsPage shows them. Before a club is known it keeps
 * the owner's shape.
 */
export function ReportsRouteSkeleton({ view = 'closeout' }: { view?: ReportsView }) {
  const { selectedClubId, role } = useClub();
  const owner = !selectedClubId || role === 'owner';
  return (
    <SkeletonStatus>
      <ReportsSkeleton view={owner ? view : 'closeout'} whereabouts={owner ? 3 : 2} />
    </SkeletonStatus>
  );
}
