'use client';

import { SkeletonStatus } from '@/components/PresentationFoundation';
import { useClub } from '@/components/layout/DashboardShell';
import { WriteOffsSkeleton } from './WriteOffsSkeleton';

/**
 * The route placeholder for the member looking at it: the fifth figure and the
 * columns only an owner sees ("Charged to staff", the costs) only for an owner,
 * as WriteOffsPage and StockAdjustmentsLedger show them.
 * Before a club is known it keeps the owner's shape.
 */
export function WriteOffsRouteSkeleton() {
  const { selectedClubId, role } = useClub();
  return <SkeletonStatus><WriteOffsSkeleton owner={!selectedClubId || role === 'owner'} /></SkeletonStatus>;
}
