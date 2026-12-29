'use client';

// Route: /collected

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PiggyBank, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  DateRangePicker,
  InlineAlert,
  LoadErrorAlert,
  useConfirm,
  useToast,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { announceActivity } from '@/lib/activityNotices';
import { getDashboardRange } from '@/lib/calculations/dashboardMetrics';
import {
  BAR_LINE,
  COLLECTED_METHODS,
  collectedMovable,
  type CollectedLine,
  type CollectionBalances,
  type CollectionGroup,
} from '@/lib/calculations/collectedMoney';
import { buildCollectedView } from '@/lib/calculations/moneyWhereaboutsView';
import { barPeriodLinks } from '@/lib/detailLinks';
import { capitalizeFirst, formatCurrency, formatDateOnly, formatPeriodName } from '@/lib/formatters';
import { canAccessFeature, canAccessPath } from '@/lib/permissions';
import { createClient } from '@/lib/supabase/client';
import {
  deleteMoneyCollection,
  isCollectedInsufficientError,
  isReserveRequestReusedError,
  moveCollectedToReserve,
} from '@/lib/supabase/moneyCollections';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClubQuery } from '@/lib/useClubQuery';
import { loadBarSummary, type ClubBarSummary } from '@/lib/usecases/bar';
import { loadMoneySourceCollected } from '@/lib/usecases/moneySources';
import { EMPTY_COLLECTED_MONEY, loadCollectedMoney, type CollectedMoneyRows } from '@/lib/usecases/moneyWhereabouts';
import { ReportsTabs } from '../reports/ReportsTabs';
import { ReportsActions, ReportsHeader, reportsPeriodClassName } from '../reports/ReportsHeader';
import CollectedTab, { MoveToReserveModal } from './CollectedTab';
import { CollectedBarCard } from './CollectedBarCard';
import { CollectedNowCard } from './CollectedNowCard';

type Range = { from: string; to: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A `?from&to` period from a link, or null when it is missing or malformed. */
function requestedRange(from: string | undefined, to: string | undefined): Range | null {
  if (!from || !to || !ISO_DATE.test(from) || !ISO_DATE.test(to)) return null;
  return from <= to ? { from, to } : { from: to, to: from };
}

function sameRange(a: Range, b: Range): boolean {
  return a.from === b.from && a.to === b.to;
}

/**
 * Collected money (169): what the collector holds at the end of the picked
 * period (now, when it reaches today) and how to move it on (pay an expense,
 * move it to the reserve; only for today's money), then the bar's own figures
 * for the period, above the period's collections and the running ledger. One home for collected money: Reports' "Collected"
 * card links here, as does the Reports section tab.
 */
export default function CollectedPage({ requestedFrom, requestedTo }: { requestedFrom?: string; requestedTo?: string } = {}) {
  const t = useTranslations('reports');
  const tm = useTranslations('reports.collectMoney');
  const tp = useTranslations('reports.collectedPage');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { selectedClubId, businessDayStartHour, role, featureAccess, enabledPaymentMethods } = useClub();
  const isOwner = role === 'owner';
  const hasReportsAccess = canAccessFeature(role, featureAccess, 'reports');
  // Collectors take money from the admin; only an owner can give a collection back.
  const canCollect = canAccessFeature(role, featureAccess, 'collection');
  // Whoever collects money can pay from it (ExpenseRegistrationForm's own rule), through the expense form.
  const canPayExpense = (isOwner || canCollect) && canAccessFeature(role, featureAccess, 'expenses');
  const businessToday = useBusinessToday(businessDayStartHour);
  const defaultRange = useMemo(
    () => requestedRange(requestedFrom, requestedTo) ?? getDashboardRange('month', businessToday),
    [businessToday, requestedFrom, requestedTo],
  );
  const [range, setRange] = useBusinessPeriod<Range>(defaultRange, selectedClubId, sameRange);
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [actionError, setActionError] = useState('');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  /** Raised to open the running ledger below. */
  const [ledgerRequest, setLedgerRequest] = useState(0);
  const currentClubId = useRef(selectedClubId);

  // The moves (from `collectedMovesFetchStart`, so both running balances are right), the names in them
  // and the categories of the Game Club expenses they paid (`loadCollectedMoney`).
  const load = useCallback(async (isCurrent: () => boolean): Promise<CollectedMoneyRows> => {
    if (!selectedClubId || !hasReportsAccess) return EMPTY_COLLECTED_MONEY;
    return loadCollectedMoney(createClient(), selectedClubId, { from: range.from, to: range.to }, { isCurrent });
  }, [hasReportsAccess, range.from, range.to, selectedClubId]);
  const query = useClubQuery<CollectedMoneyRows>(load, EMPTY_COLLECTED_MONEY);
  const { loading, reload } = query;

  // The bar's figures for the period, by the one bar use case (Reports, the Dashboard and the bar money
  // details show the same). A read of its own: its failure never hides the rest of the page.
  const loadBar = useCallback(
    async (): Promise<ClubBarSummary | null> => loadBarSummary(
      createClient(),
      selectedClubId,
      { from: range.from, to: range.to },
      businessToday,
      { tillBridge: false },
    ),
    [businessToday, range.from, range.to, selectedClubId],
  );
  const barQuery = useClubQuery<ClubBarSummary | null>(selectedClubId && hasReportsAccess ? loadBar : null, null);
  const { reload: reloadBar } = barQuery;
  // What of it can still be moved on: a bar till that is short holds some of the bar's back (255). Only
  // the owner's move to the reserve asks; a failed read caps nothing, the database decides.
  const loadMovable = useCallback(
    async (): Promise<CollectionBalances | null> => loadMoneySourceCollected(createClient(), selectedClubId, businessToday).catch(() => null),
    [businessToday, selectedClubId],
  );
  const { data: movableBalances, reload: reloadMovable } = useClubQuery<CollectionBalances | null>(
    selectedClubId && hasReportsAccess && isOwner ? loadMovable : null, null,
  );
  /** After a save: every read again, the screen kept as it is. */
  const refresh = useCallback(async () => {
    await Promise.all([reload({ silent: true }), reloadBar({ silent: true }), reloadMovable({ silent: true })]);
  }, [reload, reloadBar, reloadMovable]);
  const loadFailed = query.error;
  // A failed load shows no figures, even after a silent reload.
  const rows = loadFailed ? EMPTY_COLLECTED_MONEY : query.data;

  // The card follows the period: what the collector held at the end of its last day, or today when
  // it reaches today. Only today's money can still be paid out or moved on.
  const { summary, endsToday, heldOn, heldNow, showBar } = useMemo(
    () => buildCollectedView(rows.moves, { range: { from: range.from, to: range.to }, businessToday }),
    [businessToday, range.from, range.to, rows.moves],
  );
  const movable = collectedMovable(heldNow, movableBalances);
  // A method the club turned off still shows while the collector holds its money.
  const nowMethods = COLLECTED_METHODS.filter((method) => (method !== 'playstation' && enabledPaymentMethods.includes(method))
    || heldNow[method] !== 0);
  const methodLabel = useCallback(
    (method: CollectedLine): string => {
      if (method === BAR_LINE) return tp('bar');
      return method === 'playstation' ? t('playstation') : tc(`paymentMethods.${method}`);
    },
    [t, tc, tp],
  );

  /** A collection's amounts for a sentence: the Game Club total and the bar's, side by side, never added. */
  function collectionAmount(group: CollectionGroup): string {
    const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
    if (group.bar <= 0) return money(group.total);
    const bar = `${tp('bar')} ${money(group.bar)}`;
    return group.total > 0 ? `${money(group.total)} · ${bar}` : bar;
  }

  // Dialogs belong to the club they were opened for: close them on a club switch.
  useEffect(() => {
    currentClubId.current = selectedClubId;
    setExpenseOpen(false);
    setMoveOpen(false);
    setActionError('');
  }, [selectedClubId]);

  /** A tile of the held card opens the ledger, whose running balance ends on the same day. */
  function openLedger() {
    setLedgerRequest((request) => request + 1);
  }

  /** Owner: give a collection back to the admin's kassa (a mistake). */
  async function handleUndoCollection(group: CollectionGroup) {
    if (!isOwner || !selectedClubId) return;
    const clubId = selectedClubId;
    const confirmed = await confirm({
      title: tm('undo'),
      description: tm('undoConfirm', {
        amount: collectionAmount(group),
        date: formatDateOnly(group.date, locale),
      }),
      confirmLabel: tm('undo'),
    });
    if (!confirmed || currentClubId.current !== clubId) return;
    setActionError('');
    const { error } = await deleteMoneyCollection(createClient(), clubId, group.id);
    if (!error) announceActivity(clubId);
    if (currentClubId.current !== clubId) return;
    if (error) {
      setActionError(isCollectedInsufficientError(error) ? tm('undoSpent') : tm('error'));
      return;
    }
    showToast(tm('undone'));
    void refresh();
  }

  /**
   * Owner: move collected money into the reserve under the modal's request id (the RPC replays a
   * stored id). Resolves to null when saved, or to the message and whether it was surely refused.
   */
  async function handleMoveToReserve(input: { id: string; method: CollectedLine; amount: number; date: string }): Promise<{ message: string; refused: boolean } | null> {
    if (!isOwner || !selectedClubId) return { message: tc('accessDeniedDescription'), refused: true };
    const clubId = selectedClubId;
    // Not a sure refusal: the retry keeps the id, and holdings reload so a move that did land shows.
    const unsure = () => {
      if (currentClubId.current === clubId) void refresh();
      return { message: tm('error'), refused: false };
    };
    let error: Awaited<ReturnType<typeof moveCollectedToReserve>>['error'];
    try {
      ({ error } = await moveCollectedToReserve(createClient(), {
        clubId,
        id: input.id,
        date: input.date,
        method: input.method,
        amount: input.amount,
        comment: null,
      }));
    } catch {
      return unsure();
    }
    if (error) {
      if (isCollectedInsufficientError(error)) {
        void refresh();
        return { message: tm('toReserveTooMuch', { amount: `${formatCurrency(movable[input.method])} ${tc('currency')}` }), refused: true };
      }
      if ((error as { hint?: string }).hint === 'reserve_exceeds_available') return { message: tm('toReserveNoProfit'), refused: true };
      if (isReserveRequestReusedError(error)) {
        // The id is stored for an earlier try whose answer was lost and whose amount, line or date
        // differed: that move is saved and stands, so show it instead of an error.
        announceActivity(clubId);
        if (currentClubId.current !== clubId) return null;
        setMoveOpen(false);
        showToast(tm('toReserveAlreadySaved'));
        void refresh();
        return null;
      }
      // Anything else may be an answer lost on the way.
      return unsure();
    }
    announceActivity(clubId);
    if (currentClubId.current !== clubId) return null;
    setMoveOpen(false);
    showToast(tm('movedToReserveToast'));
    void refresh();
    return null;
  }

  const nothingHeld = loading || loadFailed || !endsToday || (heldNow.total <= 0 && heldNow.bar <= 0);
  const nowActions = (canPayExpense || isOwner) ? (
    <>
      {canPayExpense && (
        <Button variant="outline" size="sm" disabled={nothingHeld} onClick={() => setExpenseOpen(true)} icon={<ReceiptText size={16} aria-hidden="true" />}>
          {tp('payExpense')}
        </Button>
      )}
      {/* move_collected_to_reserve is the owner's alone. */}
      {isOwner && (
        <Button variant="outline" size="sm" disabled={nothingHeld} onClick={() => setMoveOpen(true)} icon={<PiggyBank size={16} aria-hidden="true" />}>
          {tm('toReserveButton')}
        </Button>
      )}
    </>
  ) : undefined;

  return (
    <div className="space-y-5">
      <ReportsHeader
        title={tp('title')}
        tabs={<ReportsTabs value="collected" range={range} />}
        actions={(
          <ReportsActions
            onSaved={async (message) => {
              showToast(message);
              await refresh();
            }}
          />
        )}
        period={hasReportsAccess ? (
          <DateRangePicker
            from={range.from}
            to={range.to}
            fromLabel={t('from')}
            toLabel={t('to')}
            className={reportsPeriodClassName}
            onChange={setRange}
          />
        ) : undefined}
      />

      {!hasReportsAccess && <InlineAlert variant="info">{tc('accessDeniedDescription')}</InlineAlert>}
      {hasReportsAccess && loadFailed && (
        <LoadErrorAlert retrying={loading} onRetry={() => void reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}
      {actionError && <InlineAlert variant="danger">{actionError}</InlineAlert>}

      {/* After a failed load the figures are unknown, not zero: show only the error. */}
      {hasReportsAccess && !loadFailed && (
        <>
          <CollectedNowCard
            loading={loading}
            title={endsToday ? tp('nowTitle') : tp('heldOnTitle', { date: formatDateOnly(heldOn, locale) })}
            description={tp(endsToday ? 'nowDescription' : 'heldOnDescription', { date: formatDateOnly(heldOn, locale) })}
            totalLabel={tp('total')}
            barLabel={tp('bar')}
            held={heldNow}
            methods={nowMethods}
            methodLabel={methodLabel}
            actions={nowActions}
            onOpenLedger={openLedger}
          />
          <CollectedBarCard
            loading={barQuery.loading}
            failed={barQuery.error}
            onRetry={() => void reloadBar()}
            summary={barQuery.data}
            title={capitalizeFirst(tp('barPeriod.title', { period: formatPeriodName(range.from, range.to, locale) }), locale)}
            links={barPeriodLinks(range, (path) => canAccessPath(role, featureAccess, path))}
            onOpenLedger={openLedger}
          />
          <CollectedTab
            summary={summary}
            moves={rows.moves}
            range={range}
            collectorNames={rows.names}
            enabledPaymentMethods={enabledPaymentMethods}
            showBar={showBar}
            loading={loading}
            isOwner={isOwner}
            businessToday={businessToday}
            onUndo={(group) => void handleUndoCollection(group)}
            ledgerRequest={ledgerRequest}
            expenseCategories={rows.categories}
          />
        </>
      )}

      {hasReportsAccess && canPayExpense && (
        <ExpenseModal
          open={expenseOpen}
          title={tp('payExpenseTitle')}
          defaultFromCollected
          // Only the bar holds collected money: open on its side.
          defaultCollectedSide={heldNow.total <= 0 && heldNow.bar > 0 ? 'bar' : 'game_club'}
          onClose={() => setExpenseOpen(false)}
          onSaved={async () => {
            setExpenseOpen(false);
            showToast(t('expenseRegistered'));
            await refresh();
          }}
        />
      )}

      {isOwner && moveOpen && (
        <MoveToReserveModal
          held={movable}
          methods={[...nowMethods, BAR_LINE]}
          methodLabel={methodLabel}
          businessToday={businessToday}
          onClose={() => setMoveOpen(false)}
          onSubmit={handleMoveToReserve}
        />
      )}

      {toastElement}
      {confirmDialog}
    </div>
  );
}
