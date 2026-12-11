'use client';

import { SkeletonStatus } from '@/components/PresentationFoundation';
import { useClub } from '@/components/layout/DashboardShell';
import { WriteOffsSkeleton } from './WriteOffsSkeleton';

/**
 * The route placeholder for the member looking at it: the fifth figure,
 * "Charged to staff", only for an owner, as StockAdjustmentsLedger shows it.
 * Before a club is known it keeps the owner's five-figure shape.
 */
export function WriteOffsRouteSkeleton() {
  const { selectedClubId, role } = useClub();
  return <SkeletonStatus><WriteOffsSkeleton withCharged={!selectedClubId || role === 'owner'} /></SkeletonStatus>;
}
