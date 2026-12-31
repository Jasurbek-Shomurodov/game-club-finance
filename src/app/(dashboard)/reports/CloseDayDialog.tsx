'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { ButtonLink, ConfirmDialog, DetailList, InlineAlert, Money, Skeleton, SkeletonStatus } from '@/components/PresentationFoundation';
import { SIDE_ICONS } from '@/components/sideIcons';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { BAR_COLLECTED_START, barCollectable } from '@/lib/calculations/collectedMoney';
import { planDayClose, type OpenDayMoney, type SideSums } from '@/lib/calculations/dayCloseMoney';
import { isQrUncounted } from '@/lib/calculations/qrMoney';
import { isTerminalMissing } from '@/lib/calculations/terminalReports';
import { closingStockHref } from '@/lib/detailLinks';
import { formatDateOnly } from '@/lib/formatters';
import { fetchDailyCashEntry } from '@/lib/repositories/dailyCash';
import { terminalPhotoCaption } from '@/lib/terminalField';
import { createClient } from '@/lib/supabase/client';
import { fetchBarDayFlows, fetchCollectionBalances, fetchDayCloseLedger } from '@/lib/supabase/moneyCollections';
import { useClubQuery } from '@/lib/useClubQuery';
import { withTimeout } from '@/lib/withTimeout';

/** A read of the day's money still hanging after this counts as failed, so Close is never disabled for good. */
export const CLOSE_DAY_READ_TIMEOUT_MS = 8_000;
/** The tills, the day's bar flows and its entry only decide on a line or a note, so the sums wait for them no longer than this. */
export const CLOSE_DAY_NOTE_TIMEOUT_MS = 3_000;

/** What closing the day will collect and what stays in the till (`planDayClose`), and whether the day's bar sales are not entered yet. */
export interface CloseDayAmounts {
  gameClub: number;
  /** Null for a day or club with no bar line. */
  bar: number | null;
  /** Earlier days still open, oldest first: their money is collected when they are closed. */
  openDays: OpenDayMoney[];
  /** Money that is neither this day's nor an open day's. */
  rest: SideSums;
  barUncounted: boolean;
  /** The day's QR payments could not be counted (243): its income is without them, and once closed the day cannot be counted again. */
  qrUncounted: boolean;
  /** No report of the day's card terminal was approved (265): its Terminal is not known, so the day cannot be closed. */
  terminalMissing: boolean;
}

const NO_AMOUNTS: CloseDayAmounts = { gameClub: 0, bar: null, openDays: [], rest: { gameClub: 0, bar: 0 }, barUncounted: false, qrUncounted: false, terminalMissing: false };

/**
 * The text of the close confirm (REP-R46): what closing does, then the Game
 * Club money and the bar's cash it will collect, each on its own line and
 * never added together (COL-R48), and what stays in the kassa because it is
 * not this day's. `amounts` is null when they could not be read; the day can
 * still be closed. The figures are plain: the dialog only asks for a yes.
 */
export function CloseDayDetails({ date, loading, amounts }: { date: string; loading: boolean; amounts: CloseDayAmounts | null }) {
  const t = useTranslations('reports');
  const { locale } = useAppLocale();
  const day = formatDateOnly(date, locale);

  function label(side: 'gameClub' | 'bar') {
    const Icon = SIDE_ICONS[side];
    return (
      <span className="inline-flex items-center gap-1.5">
        <Icon size={14} aria-hidden="true" />
        {t(side === 'bar' ? 'collectMoney.barLine' : 'collectMoney.inKassaGameClub')}
      </span>
    );
  }

  /** One day's money that stays, each side on a line of its own. */
  function sideSums({ gameClub, bar }: SideSums) {
    return (['gameClub', 'bar'] as const).map((side) => {
      const amount = side === 'bar' ? bar : gameClub;
      return amount > 0 && (
        <span key={side} className="flex flex-wrap items-center gap-x-2 sm:justify-end">
          <span className="font-normal text-gray-500">{label(side)}</span>
          <Money amount={amount} />
        </span>
      );
    });
  }

  function notIncluded({ openDays, rest }: CloseDayAmounts) {
    if (openDays.length === 0 && rest.gameClub === 0 && rest.bar === 0) return null;
    return (
      <>
        <p className="font-medium text-gray-900">{t('collectionMarkNotIncluded')}</p>
        <DetailList
          stack
          items={[
            ...openDays.map((open) => ({ key: open.date, label: formatDateOnly(open.date, locale), value: sideSums(open) })),
            rest.gameClub > 0 && { key: 'restGameClub', label: t('collectionMarkRestGameClub'), value: <Money amount={rest.gameClub} /> },
            rest.bar > 0 && { key: 'restBar', label: t('collectionMarkRestBar'), value: <Money amount={rest.bar} /> },
          ]}
        />
        <p className="text-xs text-gray-500">{t('collectionMarkNotIncludedHint')}</p>
      </>
    );
  }

  function figures() {
    if (loading) {
      return (
        <SkeletonStatus>
          <DetailList items={(['gameClub', 'bar'] as const).map((side) => ({ key: side, label: label(side), value: <Skeleton className="h-5 w-24" /> }))} />
        </SkeletonStatus>
      );
    }
    if (!amounts) return <InlineAlert variant="warning" size="sm">{t('collectionMarkUnknown')}</InlineAlert>;
    return (
      <>
        <DetailList
          items={[
            { key: 'gameClub', label: label('gameClub'), value: <Money amount={amounts.gameClub} /> },
            amounts.bar !== null && { key: 'bar', label: label('bar'), value: <Money amount={amounts.bar} /> },
          ]}
        />
        {amounts.terminalMissing && <InlineAlert variant="danger" size="sm">{t('collectionMarkTerminalMissing', { date: day, caption: terminalPhotoCaption(date) })}</InlineAlert>}
        {/* No button: Daily Cash opens on today, not on this day. */}
        {amounts.qrUncounted && <InlineAlert variant="warning" size="sm">{t('collectionMarkQrNotCounted', { date: day })}</InlineAlert>}
        {amounts.barUncounted && (
          <InlineAlert variant="warning" size="sm">
            {t('collectionMarkBarNotCounted', { date: day })}
            {/* Under the text: the dialog is too narrow for a button beside it. */}
            <ButtonLink variant="outline" size="sm" className="mt-2" href={closingStockHref(date)}>{t('collectMoney.barNotCountedLink')}</ButtonLink>
          </InlineAlert>
        )}
        {notIncluded(amounts)}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <p>{t('collectionMarkConfirm', { date: day })}</p>
      <p className="font-medium text-gray-900">{t('collectionMarkAmounts')}</p>
      {figures()}
    </div>
  );
}

/**
 * Asks before a day is closed, naming what will be collected (REP-R46). The
 * day's money is read when it opens, by the same rules the close uses, and Close
 * waits for that read, so nobody confirms before seeing the sums; a read that
 * failed or took too long says so and lets the day be closed. A day whose Terminal
 * waits for an approved report (CASH-R81) cannot be closed: the dialog says what to send.
 */
export function CloseDayDialog({ clubId, date, onCancel, onConfirm }: {
  clubId: string | null | undefined;
  /** The day to close; null keeps the dialog shut. */
  date: string | null;
  onCancel: () => void;
  onConfirm: (date: string) => void;
}) {
  const t = useTranslations('reports');
  const reading = useRef<AbortController | null>(null);
  const load = useCallback(async (): Promise<CloseDayAmounts> => {
    if (!clubId || !date) return NO_AMOUNTS;
    const supabase = createClient();
    const controller = new AbortController();
    reading.current = controller;
    const [ledger, balances, barDay, cashEntry] = await Promise.all([
      withTimeout(fetchDayCloseLedger(supabase, clubId, date), CLOSE_DAY_READ_TIMEOUT_MS, controller.signal),
      // Only whether an empty bar gets its line (`barCollectable`, as in the Collect form); bar cash to collect always does.
      // Unknown, the line shows whenever the day's bar flows were read, so the "not counted" warning is not lost with it.
      withTimeout(fetchCollectionBalances(supabase, clubId, date), CLOSE_DAY_NOTE_TIMEOUT_MS, controller.signal).catch(() => null),
      // Only the "not counted" note needs the day's bar flows: without them there is no note, as in the Collect form.
      withTimeout(fetchBarDayFlows(supabase, clubId, date), CLOSE_DAY_NOTE_TIMEOUT_MS, controller.signal).catch(() => null),
      withTimeout(fetchDailyCashEntry(supabase, clubId, date), CLOSE_DAY_NOTE_TIMEOUT_MS, controller.signal).catch(() => null),
    ]);
    const plan = planDayClose(ledger, date);
    const hasBar = plan.bar > 0 || (balances ? barCollectable(balances) : barDay !== null);
    const bar = date >= BAR_COLLECTED_START && hasBar ? plan.bar : null;
    return {
      gameClub: Object.values(plan.gameClub).reduce((sum, amount) => sum + amount, 0),
      bar,
      openDays: plan.openDays,
      rest: plan.rest,
      barUncounted: bar !== null && barDay !== null && !barDay.counted,
      qrUncounted: cashEntry !== null && isQrUncounted(cashEntry),
      terminalMissing: cashEntry !== null && isTerminalMissing(cashEntry),
    };
  }, [clubId, date]);
  // Closing the dialog or another day drops the read (useClubQuery) and its timers.
  useEffect(() => () => reading.current?.abort(), [load]);
  const query = useClubQuery<CloseDayAmounts>(clubId && date ? load : null, NO_AMOUNTS);

  return (
    <ConfirmDialog
      open={date !== null}
      title={t('collectionMark')}
      description={date && <CloseDayDetails date={date} loading={query.loading} amounts={query.error ? null : query.data} />}
      confirmLabel={t('collectionMark')}
      tone="primary"
      // The database refuses such a day too, also when its entry could not be read here.
      confirmDisabled={query.loading || query.data.terminalMissing}
      onCancel={onCancel}
      onConfirm={() => { if (date) onConfirm(date); }}
    />
  );
}
