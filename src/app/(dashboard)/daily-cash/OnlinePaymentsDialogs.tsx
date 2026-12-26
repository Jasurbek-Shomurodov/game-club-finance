'use client';

import { useCallback } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, DataTable, EmptyState, InlineAlert, LoadErrorAlert, Modal, Money, SkeletonStatus, StatTile, TableSkeleton } from '@/components/PresentationFoundation';
import { addPaymentTotals, savedDifference } from '@/lib/calculations/onlinePayments';
import { requestOnlinePaymentsMonth } from '@/lib/dailyCashApi';
import { capitalizeFirst, formatClubDateTime, formatCurrency, formatDateOnly, formatPeriodName } from '@/lib/formatters';
import { fetchCountedPayments, type CountedPayment } from '@/lib/repositories/onlinePayments';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery } from '@/lib/useClubQuery';
import type { OnlinePaymentsDay, OnlinePaymentsMonth } from '@/lib/usecases/onlinePayments';

/**
 * The payments behind the card's total, for owners: read as the signed-in user,
 * so row security decides, over exactly the moments the card was counted over.
 * A new answer of the card reads the list again.
 */
export function OnlinePaymentsList({ open, clubId, day, refreshing, onRefresh, onClose }: {
  open: boolean;
  clubId: string;
  day: OnlinePaymentsDay | null;
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('dailyCash.onlineDay');
  const locale = useLocale();
  const shown = open && day?.range ? day : null;
  const load = useCallback(async () => {
    const { from, until } = shown!.range!;
    return fetchCountedPayments(createClient(), clubId, { start: new Date(from), end: new Date(until) });
  }, [clubId, shown]);
  const query = useClubQuery<CountedPayment[]>(shown ? load : null, []);

  return (
    <Modal
      open={shown !== null}
      onClose={onClose}
      size="xl"
      title={shown && t('listTitle', { date: formatDateOnly(shown.date, locale) })}
      description={shown && t('range', { from: formatClubDateTime(shown.range!.from, locale), until: formatClubDateTime(shown.range!.until, locale) })}
    >
      {query.error ? (
        <LoadErrorAlert onRetry={() => void query.reload()}>{t('listError')}</LoadErrorAlert>
      ) : query.loading || !shown ? (
        <SkeletonStatus><TableSkeleton bare columns={4} /></SkeletonStatus>
      ) : (
        <PaymentRows payments={query.data} day={shown} refreshing={refreshing} onRefresh={onRefresh} />
      )}
    </Modal>
  );
}

/** The list under its own sum. A payment that came in after the card was read is said, not hidden. */
export function PaymentRows({ payments, day, refreshing, onRefresh }: { payments: CountedPayment[]; day: OnlinePaymentsDay; refreshing: boolean; onRefresh: () => Promise<void> }) {
  const t = useTranslations('dailyCash.onlineDay');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { count, total } = addPaymentTotals(payments.map(({ amount }) => ({ count: 1, total: amount })));

  return (
    <div className="space-y-4">
      {(count !== day.count || total !== day.total) && (
        <InlineAlert size="sm" action={<Button size="sm" variant="outline" loading={refreshing} onClick={() => void onRefresh()}>{t('update')}</Button>}>
          {t('listChanged')}
        </InlineAlert>
      )}
      <StatTile variant="soft" label={t('total')} {...(count > 0 ? { value: formatCurrency(total), unit: tc('currency') } : { value: t('noData'), tone: 'muted' as const })} detail={count > 0 && t('count', { count })} />
      <DataTable
        bare
        dense
        mobileCards
        minWidth={560}
        label={t('payments')}
        data={payments}
        emptyState={<EmptyState compact as="p" title={t('none')} />}
        keyExtractor={(payment) => `${payment.source} ${payment.payment_id} ${payment.paid_at}`}
        columns={[
          { key: 'time', header: t('time'), render: ({ paid_at }) => formatClubDateTime(paid_at, locale) },
          { key: 'source', header: t('source'), render: ({ source }) => source },
          { key: 'amount', header: t('amount'), align: 'right', render: ({ amount }) => <Money amount={amount} className="font-semibold" /> },
          { key: 'payment_id', header: t('paymentId'), mobile: 'full', cellClassName: 'break-all text-gray-500', render: ({ payment_id }) => payment_id },
        ]}
      />
    </div>
  );
}

/** The days of the picked date's month, up to the club's current payment day; a tap opens one in the form. */
export function OnlinePaymentsMonthDays({ open, clubId, date, today, onSelectDate, onClose }: {
  open: boolean;
  clubId: string;
  date: string;
  /** The club's business date. */
  today: string;
  onSelectDate: (date: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('dailyCash.onlineDay');
  const load = useCallback(() => requestOnlinePaymentsMonth(clubId, date), [clubId, date]);
  const query = useClubQuery<OnlinePaymentsMonth | null>(open ? load : null, null);

  return (
    <Modal open={open} onClose={onClose} size="xl" title={t('monthTitle')} description={query.data?.days.some(({ qr }) => qr !== undefined) ? t('monthNoteQr') : t('terminalNote')}>
      {query.error ? (
        <LoadErrorAlert onRetry={() => void query.reload()}>{t('monthError')}</LoadErrorAlert>
      ) : query.loading || !query.data ? (
        <SkeletonStatus><TableSkeleton bare columns={4} /></SkeletonStatus>
      ) : (
        <MonthRows month={query.data} today={today} onSelectDate={onSelectDate} />
      )}
    </Modal>
  );
}

/** Once today is closed the list has the next date too, which the form does not open yet: that row is plain. */
export function MonthRows({ month, today, onSelectDate }: { month: OnlinePaymentsMonth; today: string; onSelectDate: (date: string) => void }) {
  const t = useTranslations('dailyCash.onlineDay');
  const td = useTranslations('dailyCash');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { range, count, total, firstDate } = month;
  const since = firstDate !== null && firstDate > range.from ? t('before', { date: formatDateOnly(firstDate, locale) }) : null;
  const hasQr = month.days.some(({ qr }) => qr !== undefined);
  const none = (text: string) => <span className="text-gray-500">{text}</span>;

  return (
    <div className="space-y-4">
      <StatTile
        variant="soft"
        label={capitalizeFirst(t('monthTotal', { period: formatPeriodName(range.from, range.to, locale) }), locale)}
        {...(count > 0 ? { value: formatCurrency(total), unit: tc('currency') } : { value: t('noData'), tone: 'muted' as const })}
        detail={[count > 0 && t('count', { count }), since].filter(Boolean).join('. ')}
      />
      <DataTable
        bare
        dense
        mobileCards
        minWidth={560}
        label={t('monthTitle')}
        data={[...month.days].reverse()}
        keyExtractor={(day) => day.date}
        onRowClick={(day) => onSelectDate(day.date)}
        canOpenRow={(day) => day.date <= today}
        columns={[
          { key: 'date', header: t('day'), cellClassName: 'font-medium', render: (day) => (
              <>
                {formatDateOnly(day.date, locale)}
                {day.date > today && <span className="block text-xs font-normal text-gray-500">{t('fromClosing')}</span>}
              </>
            ),
          },
          {
            key: 'online',
            header: t('online'),
            align: 'right',
            render: (day) => (day.count === 0 ? none(t('noData')) : (
              <>
                <Money amount={day.total} />
                <span className="block text-xs text-gray-500">{t('count', { count: day.count })}</span>
              </>
            )),
          },
          // From the QR field on, the entry's QR amount stands where Terminal did: that is what the payments are.
          {
            key: 'terminal',
            header: hasQr ? t('savedColumn') : td('terminal'),
            align: 'right',
            render: (day) => (day.terminal === null ? none(t('noEntry')) : day.qr === undefined ? (
              <>
                <Money amount={day.terminal} />
                {hasQr && <span className="block text-xs text-gray-500">{td('terminal')}</span>}
              </>
            ) : (
              <>
                {day.qr === null ? none(t('notCounted')) : <Money amount={day.qr} />}
                <span className="block text-xs text-gray-500">{tc('paymentMethods.qr')}</span>
              </>
            )),
          },
          {
            key: 'difference',
            header: t(hasQr ? 'savedDifference' : 'difference'),
            align: 'right',
            mobile: 'full',
            render: (day) => {
              const difference = savedDifference(day.qr === undefined ? day.terminal : day.qr, day);
              return difference === null ? null : <Money amount={difference} showPlus />;
            },
          },
        ]}
      />
    </div>
  );
}
