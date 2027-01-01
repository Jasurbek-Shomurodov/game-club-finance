'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IntentLink as Link } from './IntentLink';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTopBarSlot } from './TopBarSlot';

export interface PageHeaderProps {
  title: ReactNode;
  /** Actions rendered on the right (or full width on phones). */
  action?: ReactNode;
  /** View switcher shown right after the title (a `SegmentedControl` with `variant="tabs"`). */
  tabs?: ReactNode;
  /** Accepted for compatibility; the header no longer draws an icon tile so every page opens the same way. */
  icon?: ReactNode;
  /** Small chip beside the title, for a date range or status. */
  meta?: ReactNode;
  /** Renders a back link. Pass an href to link, or `true` to use browser history. */
  back?: string | true;
  backLabel?: string;
  className?: string;
}

const subscribeNever = () => () => {};

/**
 * False on the server and while its HTML is being hydrated, true afterwards
 * and on every client-side navigation. A page can hydrate after the shell has
 * already mounted the top bar; it must still render what the server sent
 * first, or React throws the server HTML away and rebuilds the page.
 */
function useHydrated() {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

/**
 * Page title block. Every page starts with one of these. Inside the dashboard
 * shell the title moves up into the top bar, and the tabs (right after the
 * title) and actions join it while the bar has room; meta sits beside the
 * title, and the back link leads it like a breadcrumb.
 */
export function PageHeader({ title, tabs, action, meta, back, backLabel, className }: PageHeaderProps) {
  const router = useRouter();
  const topBar = useTopBarSlot();
  const slot = useHydrated() ? topBar : null;
  const inTopBar = Boolean(slot?.title);
  const actionsInTopBar = Boolean(slot?.actions);
  const backClassName =
    'mb-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-gray-500 transition hover:bg-gray-100 hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500';
  // In the top bar the way back leads the title, like a breadcrumb: an arrow on
  // phones (named for screen readers), the parent's name beside it from `sm` up.
  const topBarBackClassName =
    '-ml-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium text-gray-500 transition hover:bg-gray-100 hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:min-w-0';
  const topBarBackContent = (
    <>
      <ArrowLeft size={18} aria-hidden="true" />
      <span className="max-sm:sr-only">{backLabel}</span>
    </>
  );
  const topBarBack = back && (
    back === true ? (
      <button type="button" onClick={() => router.back()} className={topBarBackClassName} title={backLabel}>{topBarBackContent}</button>
    ) : (
      <Link href={back} className={topBarBackClassName} title={backLabel}>{topBarBackContent}</Link>
    )
  );

  const topBarTitle = slot?.title && createPortal(
    <>
      <div className="flex min-w-0 items-center gap-2">
        {topBarBack}
        {topBarBack && <span aria-hidden="true" className="text-gray-300 max-sm:hidden">/</span>}
        <h1 className="truncate text-base font-bold leading-tight tracking-tight text-gray-950">{title}</h1>
        {meta && <div className="shrink-0">{meta}</div>}
      </div>
      {tabs && actionsInTopBar && <div data-page-tabs className="shrink-0">{tabs}</div>}
    </>,
    slot.title,
  );

  // Marked so the top bar can measure the actions wherever they currently are.
  const topBarActions = action && slot?.actions && createPortal(
    <div data-page-actions className="flex items-center gap-2 [&>*]:shrink-0">{action}</div>,
    slot.actions,
  );

  if (inTopBar && (actionsInTopBar || (!action && !tabs))) return <>{topBarTitle}{topBarActions}</>;

  return (
    <>
    {topBarTitle}
    {topBarActions}
    {/* Wraps instead of squeezing: the title keeps at least ~16rem and the
        actions drop to their own row when they don't fit beside it. */}
    <div className={cn('flex flex-wrap justify-between gap-x-6 gap-y-3', inTopBar ? 'mb-4 items-center' : 'mb-5 items-end', className)}>
      <div className="min-w-0 flex-1 basis-64">
        {back && !inTopBar && (
          back === true ? (
            <button type="button" onClick={() => router.back()} className={backClassName}>
              <ArrowLeft size={15} />
              {backLabel}
            </button>
          ) : (
            <Link href={back} className={backClassName}>
              <ArrowLeft size={15} />
              {backLabel}
            </Link>
          )
        )}
        {!inTopBar && <h1 className="display-tight break-words text-[length:var(--type-page)] leading-tight text-gray-950">{title}</h1>}
        {tabs && !actionsInTopBar && <div data-page-tabs className={cn(!inTopBar && 'mt-2')}>{tabs}</div>}
        {meta && !inTopBar && <div className="mt-3">{meta}</div>}
      </div>
      {action && !actionsInTopBar && (
        <div
          data-page-actions
          className={cn(
            'flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-end [&>*]:w-full sm:[&>*]:w-auto',
            // Title already in the top bar: the actions keep the bar's compact one-line shape.
            inTopBar && '[&_[data-range-label]]:hidden [&_[data-range-trigger]]:min-h-11 [&_[data-range-trigger]]:py-1 [&_[data-field-label]]:sr-only',
          )}
        >
          {action}
        </div>
      )}
    </div>
    </>
  );
}
