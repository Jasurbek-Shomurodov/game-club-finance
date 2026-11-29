'use client';

// Route: /collected

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HandCoins, PiggyBank, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  DateRangePicker,
  InlineAlert,
  LoadErrorAlert,
  PageHeader,
  useConfirm,
  useToast,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { announceActivity } from '@/lib/activityNotices';
import { getDashboardRange } from '@/lib/calculations/dashboardMetrics';
import {
  COLLECTED_METHODS,
  collectedHeldNow,
  monthToDateRange,
  periodCoversMoneyNow,
  summarizeCollectedMoneyThrough,
  type CollectedMethod,
  type CollectedMoneyMove,
  type CollectionGroup,
} from '@/lib/calculations/collectedMoney';
import { formatCurrency, formatDateOnly } from '@/lib/formatters';
import { canAccessFeature } from '@/lib/permissions';
import { createClient } from '@/lib/supabase/client';
import {
  deleteMoneyCollection,
  fetchCollectedMoneyMoves,
  isCollectedInsufficientError,
  moveCollectedToReserve,
} from '@/lib/supabase/moneyCollections';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClubQuery } from '@/lib/useClubQuery';
import { CollectMoneyModal } from '../reports/CollectMoneyForm';
import { ReportsTabs } from '../reports/ReportsTabs';
import CollectedTab, { MoveToReserveModal } from './CollectedTab';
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

const emptyRows = {
  /**
   * Collected money moves (169) from the 1st of the period's first month
   * through its end, so the ledger's running balance is right; the lists and
   * totals show only the period's own days.
   */
  moves: [] as CollectedMoneyMove[],
  /** The business month's moves through today, when the period's own moves do not already hold them. */
  nowMoves: null as CollectedMoneyMove[] | null,
  /** Everyone who moved collected money in the period: collectors, and who paid from it or moved it. */
  names: new Map<string, string | null>() as ReadonlyMap<string, string | null>,
};

/**
 * Collected money (169): what the collector holds now, and how to move it on
 * (pay an expense, move it to the reserve), above the period's collections
 * and the running ledger. One home for collected money: Reports' "Collected"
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
  const [collectOpen, setCollectOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  /** Raised to open the running ledger below. */
  const [ledgerRequest, setLedgerRequest] = useState(0);
  const currentClubId = useRef(selectedClubId);

  const load = useCallback(async (isCurrent: () => boolean): Promise<typeof emptyRows> => {
    if (!selectedClubId || !hasReportsAccess) return emptyRows;
    const supabase = createClient();
    const period = { from: range.from, to: range.to };
    const nowRange = monthToDateRange(businessToday);
    const [moves, nowMoves] = await Promise.all([
      fetchCollectedMoneyMoves(supabase, selectedClubId, `${period.from.slice(0, 7)}-01`, period.to),
      // The period's own moves already hold this month's when it ends in it on or after today.
      periodCoversMoneyNow(period, businessToday)
        ? Promise.resolve(null)
        : fetchCollectedMoneyMoves(supabase, selectedClubId, nowRange.from, nowRange.to),
    ]);
    if (!isCurrent()) return emptyRows;
    const names = await fetchProfileNames(supabase, moves.flatMap((move) => (move.createdBy ? [move.createdBy] : [])));
    return { moves, nowMoves, names };
  }, [businessToday, hasReportsAccess, range.from, range.to, selectedClubId]);
  const query = useClubQuery<typeof emptyRows>(load, emptyRows);
  const { loading, reload } = query;
  const loadFailed = query.error;
  // A failed load shows no figures, even after a silent reload.
  const rows = loadFailed ? emptyRows : query.data;

  const summary = useMemo(
    () => summarizeCollectedMoneyThrough(rows.moves, { from: range.from, to: range.to }),
    [range.from, range.to, rows.moves],
  );
  // What the collector holds today, whatever the period: the same function as Reports' "Collected" card.
  const heldNow = useMemo(() => collectedHeldNow(rows.nowMoves ?? rows.moves, businessToday), [businessToday, rows.moves, rows.nowMoves]);
  // A method the club turned off still shows while the collector holds its money.
  const nowMethods = COLLECTED_METHODS.filter((method) => (method !== 'playstation' && enabledPaymentMethods.includes(method))
    || heldNow[method] !== 0);
  const methodLabel = useCallback(
    (method: CollectedMethod): string => (method === 'playstation' ? t('playstation') : tc(`paymentMethods.${method}`)),
    [t, tc],
  );

  // Dialogs belong to the club they were opened for: close them on a club switch.
  useEffect(() => {
    currentClubId.current = selectedClubId;
    setCollectOpen(false);
    setExpenseOpen(false);
    setMoveOpen(false);
    setActionError('');
  }, [selectedClubId]);

  /** A tile of "With the collector now" opens the ledger; what is held now is this month's. */
  function openLedger() {
    if (!periodCoversMoneyNow(range, businessToday)) setRange(getDashboardRange('month', businessToday));
    setLedgerRequest((request) => request + 1);
  }

  /** Owner: give a collection back to the admin's kassa (a mistake). */
  async function handleUndoCollection(group: CollectionGroup) {
    if (!isOwner || !selectedClubId) return;
    const clubId = selectedClubId;
    const confirmed = await confirm({
      title: tm('undo'),
      description: tm('undoConfirm', {
        amount: `${formatCurrency(group.total)} ${tc('currency')}`,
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
    void reload({ silent: true });
  }

  /** Owner: move collected money into the reserve. Resolves to an error message, or null when saved. */
  async function handleMoveToReserve(input: { method: CollectedMethod; amount: number; date: string }): Promise<string | null> {
    if (!isOwner || !selectedClubId) return tc('accessDeniedDescription');
    const clubId = selectedClubId;
    const { error } = await moveCollectedToReserve(createClient(), {
      clubId,
      id: crypto.randomUUID(),
      date: input.date,
      method: input.method,
      amount: input.amount,
      comment: null,
    });
    if (error) {
      if (isCollectedInsufficientError(error)) {
        void reload({ silent: true });
        return tm('toReserveTooMuch', { amount: `${formatCurrency(heldNow[input.method])} ${tc('currency')}` });
      }
      if ((error as { hint?: string }).hint === 'reserve_exceeds_available') return tm('toReserveNoProfit');
      return tm('error');
    }
    announceActivity(clubId);
    if (currentClubId.current !== clubId) return null;
    setMoveOpen(false);
    showToast(tm('movedToReserveToast'));
    void reload({ silent: true });
    return null;
  }

  const nothingHeld = loading || loadFailed || heldNow.total <= 0;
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
      <PageHeader
        title={tp('title')}
        tabs={<ReportsTabs value="collected" />}
        action={hasReportsAccess ? (
          <>
            {(canCollect || isOwner) && (
              <Button onClick={() => setCollectOpen(true)} icon={<HandCoins size={18} aria-hidden="true" />}>
                {tm('button')}
              </Button>
            )}
            <DateRangePicker
              from={range.from}
              to={range.to}
              fromLabel={t('from')}
              toLabel={t('to')}
              className="sm:w-80"
              onChange={setRange}
            />
          </>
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
            title={tp('nowTitle')}
            description={tp('nowDescription', { date: formatDateOnly(businessToday, locale) })}
            totalLabel={tp('total')}
            held={heldNow}
            methods={nowMethods}
            methodLabel={methodLabel}
            actions={nowActions}
            onOpenLedger={openLedger}
          />
          <CollectedTab
            summary={summary}
            moves={rows.moves}
            range={range}
            collectorNames={rows.names}
            enabledPaymentMethods={enabledPaymentMethods}
            loading={loading}
            isOwner={isOwner}
            businessToday={businessToday}
            onUndo={(group) => void handleUndoCollection(group)}
            ledgerRequest={ledgerRequest}
          />
        </>
      )}

      {hasReportsAccess && (canCollect || isOwner) && (
        <CollectMoneyModal
          open={collectOpen}
          onClose={() => setCollectOpen(false)}
          onSaved={async () => {
            setCollectOpen(false);
            showToast(tm('saved'));
            await reload({ silent: true });
          }}
        />
      )}

      {hasReportsAccess && canPayExpense && (
        <ExpenseModal
          open={expenseOpen}
          title={tp('payExpenseTitle')}
          defaultFromCollected
          onClose={() => setExpenseOpen(false)}
          onSaved={async () => {
            setExpenseOpen(false);
            showToast(t('expenseRegistered'));
            await reload({ silent: true });
          }}
        />
      )}

      {isOwner && moveOpen && (
        <MoveToReserveModal
          held={heldNow}
          methods={nowMethods}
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
