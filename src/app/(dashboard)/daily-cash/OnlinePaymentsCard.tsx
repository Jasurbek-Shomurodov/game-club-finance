'use client';

import { useState } from 'react';
import { CalendarDays, List, RefreshCcw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Badge, Button, Card, EmptyState, IconButton, LoadErrorAlert, SectionHeading, Skeleton, SkeletonCard, StatTile } from '@/components/PresentationFoundation';
import { paymentDataState, savedDifference } from '@/lib/calculations/onlinePayments';
import { formatClubDateTime, formatCurrency, formatDateOnly } from '@/lib/formatters';
import type { OnlinePaymentsDay } from '@/lib/usecases/onlinePayments';
import { OnlinePaymentsList, OnlinePaymentsMonthDays } from './OnlinePaymentsDialogs';
import type { OnlinePaymentsDayState } from './useOnlinePaymentsDay';

/** What the comparison with the saved entry says, per field. */
const COMPARED = {
  terminal: { label: 'terminal', equal: 'equal', more: 'more', less: 'less', note: 'terminalNote' },
  qr: { label: 'qr', equal: 'qrEqual', more: 'qrMore', less: 'qrLess', note: 'qrNote' },
  typedQr: { label: 'qr', equal: 'qrEqual', more: 'qrMore', less: 'qrLess', note: 'qrTypedNote' },
} as const;

/** The total, then the sources: on phones the total and a source left alone take the whole line. */
const TILES = 'grid grid-cols-2 gap-2 max-sm:[&>*:first-child]:col-span-2 max-sm:[&>*:last-child:nth-child(even)]:col-span-2 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]';

/**
 * The picked day's online payments, looked at without counting them
 * (docs/plans/daily-cash-online-payments.md, CASH-R61 to R69): nothing here
 * writes, and no other figure uses it. What has no payments has no data, never 0.
 * On a day with the QR field its payments are income there (CASH-R74), so the card says that and
 * compares them with the QR amount; where that is typed by hand they are for checking it only,
 * and on any other day for checking Terminal only.
 */
export function OnlinePaymentsCard({ clubId, date, today, payments, terminal, qr = null, showPayments, showMonth, onSelectDate }: {
  clubId: string;
  /** The date open in the form. */
  date: string;
  /** The club's business date, the last one the form opens. */
  today: string;
  payments: OnlinePaymentsDayState;
  /** The saved entry's Terminal amount, or null when the day has no entry. */
  terminal: number | null;
  /** On a day with the QR field: the saved entry's QR amount, null without an entry and while it is not counted, and whether it is typed by hand. */
  qr?: { saved: number | null; isTyped: boolean } | null;
  /** Owners: the payments themselves. */
  showPayments: boolean;
  /** Members who see the month on this page. */
  showMonth: boolean;
  onSelectDate: (date: string) => void;
}) {
  const t = useTranslations('dailyCash.onlineDay');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [open, setOpen] = useState<'payments' | 'month' | null>(null);
  const { day, error, refreshing, refresh } = payments;
  const canList = !error && showPayments && day !== null && day.count > 0;

  return (
    <Card as="section" aria-labelledby="daily-cash-online-payments">
      <SectionHeading
        title={<span id="daily-cash-online-payments">{t('title')}</span>}
        description={`${formatDateOnly(date, locale)}. ${t(!qr ? 'description' : qr.isTyped ? 'descriptionQrTyped' : 'descriptionQr')}`}
        badge={!error && day?.end === 'open' && !day.waitingFor && <Badge variant="info">{t('stillOpen')}</Badge>}
        action={(
          <>
            {canList && <Button variant="outline" size="sm" icon={<List size={15} aria-hidden="true" />} onClick={() => setOpen('payments')}>{t('payments')}</Button>}
            {showMonth && <Button variant="outline" size="sm" icon={<CalendarDays size={15} aria-hidden="true" />} onClick={() => setOpen('month')}>{t('byDay')}</Button>}
            <IconButton label={t('refresh')} size="sm" className="h-9 w-9" loading={refreshing} icon={<RefreshCcw size={15} aria-hidden="true" />} onClick={() => void refresh()} />
          </>
        )}
      />
      {error ? (
        <LoadErrorAlert className="mt-4" retrying={refreshing} onRetry={() => void refresh()}>{t('loadError')}</LoadErrorAlert>
      ) : day ? (
        <DayBody day={day} saved={qr ? { field: qr.isTyped ? 'typedQr' : 'qr', amount: qr.saved } : { field: 'terminal', amount: terminal }} onOpenPayments={canList ? () => setOpen('payments') : undefined} onSelectDate={onSelectDate} />
      ) : (
        <div role="status" aria-label={tc('loading')}><OnlinePaymentsBodySkeleton /></div>
      )}
      {showPayments && <OnlinePaymentsList open={open === 'payments'} clubId={clubId} day={day} refreshing={refreshing} onRefresh={refresh} onClose={() => setOpen(null)} />}
      {showMonth && (
        <OnlinePaymentsMonthDays
          open={open === 'month'}
          clubId={clubId}
          date={date}
          today={today}
          onClose={() => setOpen(null)}
          onSelectDate={(next) => { setOpen(null); onSelectDate(next); }}
        />
      )}
    </Card>
  );
}

function DayBody({ day, saved, onOpenPayments, onSelectDate }: {
  day: OnlinePaymentsDay;
  /** What the entry has for these payments, and in which field. */
  saved: { field: keyof typeof COMPARED; amount: number | null };
  onOpenPayments?: () => void;
  onSelectDate: (date: string) => void;
}) {
  const t = useTranslations('dailyCash.onlineDay');
  // What is not counted is said in the same words as under the button.
  const tCount = useTranslations('dailyCash.onlinePayments');
  const tc = useTranslations('common');
  const locale = useLocale();
  const currency = tc('currency');
  // Inside a sentence an amount stays on one line.
  const money = (amount: number) => `${formatCurrency(amount)} ${currency}`.replaceAll(' ', '\u00a0');
  const figure = ({ count, total }: { count: number; total: number }) => (
    count > 0 ? { value: formatCurrency(total), unit: currency } : { value: t('noData'), tone: 'muted' as const }
  );
  const { range, services, waitingFor, next } = day;
  const states = services.map((service) => ({ ...service, state: paymentDataState(service, day.date) }));
  const difference = savedDifference(saved.amount, day);
  const words = COMPARED[saved.field];

  return (
    <div className="mt-4 space-y-3">
      {services.length === 0 ? (
        <EmptyState
          compact
          bordered
          as="p"
          title={t('noData')}
          description={waitingFor ? t('waitingFor', { date: formatDateOnly(waitingFor, locale) }) : t(range ? 'noGroup' : 'notStarted')}
          action={waitingFor && <Button variant="outline" size="sm" onClick={() => onSelectDate(waitingFor)}>{tCount('openDate', { date: formatDateOnly(waitingFor, locale) })}</Button>}
        />
      ) : (
        <div className={TILES}>
          <StatTile variant="soft" size="sm" label={t(day.end === 'open' ? 'totalSoFar' : 'total')} {...figure(day)} detail={day.count > 0 && t('count', { count: day.count })} onClick={onOpenPayments} />
          {states.map(({ name, count, total, firstDate, state }) => (
            <StatTile
              key={name}
              variant="soft"
              size="sm"
              label={name}
              {...figure({ count, total })}
              detail={state === 'before' ? t('before', { date: formatDateOnly(firstDate, locale) }) : state === 'never' || state === 'none' ? t(state) : t('count', { count })}
            />
          ))}
        </div>
      )}

      <div className="space-y-0.5 text-xs leading-5 text-gray-500 empty:hidden">
        {range && services.length > 0 && <p>{t('range', { from: formatClubDateTime(range.from, locale), until: formatClubDateTime(range.until, locale) })}</p>}
        {day.end === 'cutoff' && services.length > 0 && <p>{t('cutoff')}</p>}
        {next && services.length > 0 && (
          <p>
            {next.count > 0
              ? t('sinceClosing', { from: formatClubDateTime(next.from, locale), amount: money(next.total), count: next.count, date: formatDateOnly(next.date, locale) })
              : t('nothingSinceClosing', { from: formatClubDateTime(next.from, locale), date: formatDateOnly(next.date, locale) })}
          </p>
        )}
        {states.filter(({ state }) => state === 'partial').map(({ name }) => <p key={name}>{t('partial', { name })}</p>)}
        {day.flags > 0 && <p className="text-warning-700">{tCount('flags', { count: day.flags })}</p>}
        {day.unapproved.map(({ name, total }) => <p key={name} className="text-warning-700">{tCount('unapproved', { name, amount: money(total) })}</p>)}
      </div>

      {saved.amount !== null && (
        <StatTile
          variant="soft"
          size="sm"
          label={t(words.label)}
          value={formatCurrency(saved.amount)}
          unit={currency}
          detail={difference === null ? t('nothingToCompare') : (
            <>
              <span className="block font-medium text-gray-900">
                {difference === 0 ? t(words.equal) : t(difference > 0 ? words.more : words.less, { amount: money(Math.abs(difference)) })}
              </span>
              <span className="block">{t(words.note)}</span>
            </>
          )}
        />
      )}
    </div>
  );
}

/** The total and three sources, the counted range, then Terminal. */
function OnlinePaymentsBodySkeleton() {
  return (
    <div className="mt-4 space-y-3" aria-hidden="true">
      <div className={TILES}>
        {[0, 1, 2, 3].map((index) => <Skeleton key={index} className="h-[5.75rem] rounded-2xl bg-gray-100" />)}
      </div>
      <Skeleton className="h-3 w-80 max-w-full bg-gray-100" />
      <Skeleton className="h-28 rounded-2xl bg-gray-100" />
    </div>
  );
}

/** The whole card for the page's skeleton. */
export function OnlinePaymentsCardSkeleton() {
  return (
    <SkeletonCard>
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <div className="min-w-0 flex-1">
          <Skeleton className="h-5 w-40 max-w-full" />
          <Skeleton className="mt-2 h-3 w-80 max-w-full bg-gray-100" />
        </div>
        <Skeleton className="h-9 w-48 max-w-full rounded-xl bg-gray-100" />
      </div>
      <OnlinePaymentsBodySkeleton />
    </SkeletonCard>
  );
}
