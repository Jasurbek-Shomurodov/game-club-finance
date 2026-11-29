import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { SkeletonStatus } from '@/components/PresentationFoundation';
import { openingBalanceSpan } from '@/lib/calculations/moneyReport';
import { collectedHref } from '@/lib/detailLinks';
import ReportsPage from './ReportsPage';
import { ReportsSkeleton } from './ReportsSkeleton';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; category?: string; source?: string; view?: string }>;
}) {
  const { from, to, category, source, view } = await searchParams;
  const linkedRange = from && to ? (from <= to ? { from, to } : { from: to, to: from }) : null;
  // Collected money was a view of this page; it is a page of its own now (old links and bookmarks).
  if (view === 'collected') redirect(collectedHref(linkedRange ?? undefined));
  // The fallback has the shape of the tab the link opens. A linked period that does not start on the
  // 1st of its last month has the tiles' second line; without one the page opens the current month,
  // which starts on the 1st and has none.
  const skeletonView = view === 'writeOffs' ? view : 'closeout';
  const tallMethodTiles = linkedRange !== null && openingBalanceSpan(linkedRange) !== null;
  return (
    <Suspense fallback={<SkeletonStatus><ReportsSkeleton view={skeletonView} tallMethodTiles={tallMethodTiles} /></SkeletonStatus>}>
      <ReportsPage requestedFrom={from} requestedTo={to} requestedCategory={category} requestedSource={source} requestedView={view} />
    </Suspense>
  );
}
