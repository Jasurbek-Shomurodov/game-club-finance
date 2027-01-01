'use client';

import { useEffect } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, ButtonLink, Card, EmptyState } from '@/components/PresentationFoundation';
import { DASHBOARD_PATH } from '@/lib/routes';
import { reportClientError } from '@/lib/supabase/clientErrors';

/**
 * Route-level error boundary: keeps the shell and navigation usable. Retry
 * reloads the page: rendering it again in place would fail the same way after a
 * script that did not load, which React remembers.
 */
export default function DashboardError({ error }: { error: Error & { digest?: string } }) {
  const tc = useTranslations('common');

  useEffect(() => {
    console.error(error);
    reportClientError('page', error);
  }, [error]);

  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <EmptyState
        icon={TriangleAlert}
        title={tc('pageErrorTitle')}
        description={tc('pageErrorDescription')}
        action={(
          <>
            <Button onClick={() => window.location.reload()}>{tc('retry')}</Button>
            <ButtonLink href={DASHBOARD_PATH} variant="outline">{tc('backToDashboard')}</ButtonLink>
          </>
        )}
      />
    </Card>
  );
}
