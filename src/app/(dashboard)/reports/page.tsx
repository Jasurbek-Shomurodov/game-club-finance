import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { collectedHref } from '@/lib/detailLinks';
import ReportsPage from './ReportsPage';
import { ReportsRouteSkeleton } from './ReportsRouteSkeleton';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; category?: string; source?: string; view?: string }>;
}) {
  const { from, to, category, source, view } = await searchParams;
  const linkedRange = from && to ? (from <= to ? { from, to } : { from: to, to: from }) : null;
  // Collected money was a view of this page; it is a page of its own now (old links and bookmarks).
  if (view === 'collected') redirect(collectedHref(linkedRange ?? undefined));
  // The fallback has the shape of the tab the link opens.
  const skeletonView = view === 'writeOffs' ? view : 'closeout';
  return (
    <Suspense fallback={<ReportsRouteSkeleton view={skeletonView} />}>
      <ReportsPage requestedFrom={from} requestedTo={to} requestedCategory={category} requestedSource={source} requestedView={view} />
    </Suspense>
  );
}
