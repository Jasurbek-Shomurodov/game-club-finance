'use client';

import type { ComponentType } from 'react';
import { useTranslations } from 'next-intl';
import { reportClientError } from '@/lib/supabase/clientErrors';

const RETRY_AFTER_MS = 1000;

/** Stands where a chart would, when its file did not load. */
export function ChartLoadNote() {
  const t = useTranslations('charts');
  return <p className="px-4 py-8 text-center text-sm text-gray-500">{t('loadFailed')}</p>;
}

type ChartModule<P> = ComponentType<P> | { default: ComponentType<P> };

/**
 * The loader of every chart loaded on demand:
 * `dynamic(() => loadChart(() => import('…').then((module) => module.Chart)), { ssr: false, loading })`.
 * `dynamic()` and `import()` stay at the call site, where Next.js looks for them.
 *
 * A file that does not load is asked for once more, then a note takes the
 * chart's place and the error is recorded. It never rejects: React keeps a
 * failed import for good, and the route's error card would replace the page.
 */
export async function loadChart<P extends object>(load: () => Promise<ChartModule<P>>): Promise<ChartModule<P>> {
  try {
    return await load();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  }
  try {
    return await load();
  } catch (error) {
    reportClientError('chart', error);
    return ChartLoadNote;
  }
}
