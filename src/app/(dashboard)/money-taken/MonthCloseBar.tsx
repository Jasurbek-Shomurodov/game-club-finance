'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Card, IconChip, LoadErrorAlert, Skeleton, useConfirm } from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatDayRanges } from '@/lib/calculations/monthClose';
import { formatCurrency, formatDateTime, formatYearMonth } from '@/lib/formatters';
import { createClient } from '@/lib/supabase/client';
import { closeMonth, reopenMonth, type MonthCloseState } from '@/lib/supabase/monthCloses';
import type { ClubQuery } from '@/lib/useClubQuery';
import { loadMonthCloseReview } from '@/lib/usecases/monthClose';
import type { OwnerWithdrawalSource } from '@/types';

/** What the owner reads before closing: the club, what it means, and what is unfinished. None of it stops the close. */
export function MonthCloseSummary({ clubName, intro, notes }: { clubName: string; intro: ReactNode; notes: readonly string[] }) {
  return (
    <>
      <p className="font-semibold text-gray-900">{clubName}</p>
      <p className="mt-1">{intro}</p>
      {notes.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 font-medium text-gray-900">
          {notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </>
  );
}

/**
 * Whether the finished month on screen is closed (278, OWN-R68): who closed it
 * and when, for every member, and for the owner the one button that closes or
 * reopens it, each after a question. Nothing for the running month, and nothing
 * for a member while the month is open.
 */
export function MonthCloseBar({ clubId, clubName, month, isOwner, query, left, disabled, showToast }: {
  clubId: string;
  /** The club as the question names it. */
  clubName: string;
  /** A month before the club's current business month, YYYY-MM. */
  month: string;
  isOwner: boolean;
  query: ClubQuery<MonthCloseState>;
  /** Each side's left to take of the month, signed. */
  left: Readonly<Record<OwnerWithdrawalSource, number>>;
  /** The month's figures are not known yet. */
  disabled: boolean;
  showToast: (message: string, tone?: 'success' | 'error') => void;
}) {
  const t = useTranslations('moneyTaken.monthClose');
  const tm = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { confirm, confirmDialog, cancelConfirm } = useConfirm();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  // Another month or club on screen: a question about the old one is not answered for it.
  const key = `${clubId}:${month}`;
  const shown = useRef(key);
  useEffect(() => {
    shown.current = key;
    return () => cancelConfirm();
  }, [cancelConfirm, key]);

  const monthLabel = formatYearMonth(month, locale);
  const { close, supported } = query.data;

  /** The question's text, or null when what it should name could not be read. */
  async function closeQuestion() {
    try {
      const review = await loadMonthCloseReview(createClient(), clubId, month, left);
      return (
        <MonthCloseSummary
          clubName={clubName}
          intro={t('closeConfirm')}
          notes={[
            ...(review.notClosed.length > 0 ? [t('notClosedDays', { days: formatDayRanges(review.notClosed) })] : []),
            ...(review.withoutEntry.length > 0 ? [t('daysWithoutEntry', { days: formatDayRanges(review.withoutEntry) })] : []),
            ...review.overdrawn.map(({ source, amount }) => t('overdrawn', { source: tm(`sources.${source}`), amount: `${formatCurrency(amount)} ${tc('currency')}` })),
          ]}
        />
      );
    } catch {
      return null;
    }
  }

  async function change(closing: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const description = closing ? await closeQuestion() : <MonthCloseSummary clubName={clubName} intro={t('reopenConfirm')} notes={[]} />;
      if (shown.current !== key) return;
      if (!description) {
        showToast(t('reviewError'), 'error');
        return;
      }
      const confirmed = await confirm({
        title: t(closing ? 'closeTitle' : 'reopenTitle', { month: monthLabel }),
        description,
        confirmLabel: t(closing ? 'close' : 'reopen'),
        tone: 'primary',
      });
      if (!confirmed || shown.current !== key) return;
      const failure = await (closing ? closeMonth : reopenMonth)(createClient(), clubId, month);
      if (shown.current !== key) return;
      showToast(failure ? t(`errors.${failure}`) : t(closing ? 'closedToast' : 'reopenedToast', { month: monthLabel }), failure ? 'error' : 'success');
      await query.reload({ silent: true });
    } catch {
      if (shown.current === key) showToast(t('errors.failed'), 'error');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (query.loading) return isOwner ? <Skeleton className="h-16 w-full rounded-2xl" /> : null;
  if (query.error) {
    return <LoadErrorAlert retrying={query.refreshing} onRetry={() => void query.reload()}>{t('loadError')}</LoadErrorAlert>;
  }
  if (!supported || (!close && !isOwner)) return null;

  return (
    <Card as="section" padding="sm" aria-label={t('label')}>
      <div className="flex flex-wrap items-center gap-3">
        <IconChip icon={close ? LockKeyhole : LockKeyholeOpen} tone={close ? 'success' : 'neutral'} size="sm" />
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-semibold text-gray-900">{t(close ? 'closed' : 'open', { month: monthLabel })}</p>
          <p className="text-xs leading-5 text-gray-500">
            {close ? t('closedBy', { name: close.closedByName || t('unknownPerson'), date: formatDateTime(close.closedAt, locale) }) : t('openHint')}
          </p>
        </div>
        {isOwner && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!close && disabled}
            loading={busy}
            icon={close ? <LockKeyholeOpen size={15} aria-hidden="true" /> : <LockKeyhole size={15} aria-hidden="true" />}
            onClick={() => void change(!close)}
          >
            {t(close ? 'reopen' : 'close')}
          </Button>
        )}
      </div>
      {confirmDialog}
    </Card>
  );
}
