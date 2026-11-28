import { Suspense } from 'react';
import { SkeletonStatus } from '@/components/PresentationFoundation';
import { debtsPeriodFilterFromParams } from '@/lib/calculations/debtPeriod';
import { DebtsSkeleton } from './DebtsSkeleton';
import DebtsPage from './DebtsPage';

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; asOf?: string }> }) {
  // A dated link (`?from&to`, `?asOf`) opens with its card on top; the placeholder has it too.
  const { from, to, asOf } = await searchParams;
  const period = debtsPeriodFilterFromParams({ from, to, asOf }) !== null;
  return (
    <Suspense fallback={<SkeletonStatus><DebtsSkeleton period={period} /></SkeletonStatus>}>
      <DebtsPage />
    </Suspense>
  );
}
