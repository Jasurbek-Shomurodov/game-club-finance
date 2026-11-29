import { Suspense } from 'react';
import { SkeletonStatus } from '@/components/PresentationFoundation';
import { MonthlyReportSkeleton } from './MonthlyReportSkeleton';
import MonthlyReportPage from './MonthlyReportPage';

// The page reads `?month` from the address, so it renders inside a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<SkeletonStatus><MonthlyReportSkeleton /></SkeletonStatus>}>
      <MonthlyReportPage />
    </Suspense>
  );
}
