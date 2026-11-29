import { Suspense } from 'react';
import { SkeletonStatus } from '@/components/PresentationFoundation';
import CollectedPage from './CollectedPage';
import { CollectedSkeleton } from './CollectedSkeleton';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { from, to } = await searchParams;
  return (
    <Suspense fallback={<SkeletonStatus><CollectedSkeleton /></SkeletonStatus>}>
      <CollectedPage requestedFrom={from} requestedTo={to} />
    </Suspense>
  );
}
