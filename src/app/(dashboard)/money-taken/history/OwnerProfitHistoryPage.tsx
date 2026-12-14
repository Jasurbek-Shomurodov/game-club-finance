'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useClub } from '@/components/layout/DashboardShell';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { Card, LoadErrorAlert, PageHeader, useConfirm, useToast } from '@/components/PresentationFoundation';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { useOwnerProfit } from '@/lib/useOwnerProfit';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClubQuery } from '@/lib/useClubQuery';
import { formatYearMonth } from '@/lib/formatters';
import { summarizeCashShortages } from '@/lib/calculations/cashShortages';
import { EMPTY_CASH_SHORTAGES, fetchCashShortages, type CashShortageData } from '@/lib/supabase/cashShortages';
import type { OwnerProfitCarryover, OwnerReserveWithdrawal, OwnerWithdrawal } from '@/types';
import { WithdrawalHistory, buildHistoryRows, type WithdrawalHistoryHandle } from '../WithdrawalHistory';
import { useOwnerMoneyLabels } from '../useOwnerMoneyLabels';
import { OwnerProfitHistorySkeleton } from './OwnerProfitHistorySkeleton';
import { OwnerProfitTrend } from './OwnerProfitTrend';

/**
 * Owner Profit's history tab (OWN-R64): the six-month trend (OWN-R18), then every
 * month's withdrawals, carryovers, reserve withdrawals, reserve entries,
 * investments and, for the owner, cash shortages, from the same owner-profit
 * read as the month page. It lists every month, so it has no month picker; a
 * trend chip picks the trend's month and opens that month below (OWN-R21).
 * Only the owner deletes a withdrawal or a carryover.
 */
export default function OwnerProfitHistoryPage() {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const sectionTabs = useSectionTabs('ownerMoney');
  const { selectedClubId, role, businessDayStartHour } = useClub();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const { currency, methodLabel, withdrawalSourceLabel } = useOwnerMoneyLabels();
  const businessToday = useBusinessToday(businessDayStartHour);
  const currentMonth = businessToday.slice(0, 7);
  const isOwner = role === 'owner';
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const mutationPending = useRef(false);

  const ownerMoney = useOwnerProfit(selectedClubId, businessToday);
  const { balancesByMonth, withdrawals, carryovers, investments, reserveEntries, reserveWithdrawals } = ownerMoney.data;
  // The trend's month: the running business month until a chip picks another.
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const trendMonth = pickedMonth ?? currentMonth;
  const historyRef = useRef<WithdrawalHistoryHandle>(null);
  const { loading, error, reload: loadData, loadKey } = ownerMoney;
  // A club switch or business-day rollover replaces the loader; a delete or
  // confirm dialog that started under the previous one is stale.
  const currentLoad = useRef(loadKey);
  useEffect(() => {
    currentLoad.current = loadKey;
  }, [loadKey]);

  // Shortages are owner-only (RLS); other roles never load them.
  const loadShortages = useCallback(async (): Promise<CashShortageData> => (
    selectedClubId && isOwner ? fetchCashShortages(createClient(), selectedClubId) : EMPTY_CASH_SHORTAGES
  ), [isOwner, selectedClubId]);
  const shortageQuery = useClubQuery(loadShortages, EMPTY_CASH_SHORTAGES);
  const shortageSummaries = useMemo(
    () => summarizeCashShortages(shortageQuery.data.shortages, shortageQuery.data.recoveries),
    [shortageQuery.data],
  );
  const historyRows = useMemo(
    () => buildHistoryRows(withdrawals, carryovers, reserveWithdrawals),
    [carryovers, reserveWithdrawals, withdrawals],
  );

  async function handleDeleteCarryover(row: OwnerProfitCarryover) {
    if (mutationPending.current || loading || error || row.club_id !== selectedClubId) return;
    if (!selectedClubId || !isOwner) return;
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tc('delete'),
      description: t('carryDeleteConfirm', {
        amount: currency(row.amount),
        source: withdrawalSourceLabel(row),
        from: formatYearMonth(row.from_month.slice(0, 7), locale),
        to: formatYearMonth(row.to_month.slice(0, 7), locale),
      }),
      confirmLabel: tc('delete'),
    });
    if (!confirmed || loadBeforeConfirm !== currentLoad.current || mutationPending.current) return;

    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setDeletingId(row.id);
    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase.rpc('delete_owner_profit_carryover', {
        p_club_id: selectedClubId,
        p_carryover_id: row.id,
      });

      if (!deleteError) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      if (deleteError) {
        showToast(deleteError.code === '23514' ? t('carryDeleteUsed') : t('deleteError'), 'error');
        await loadData({ silent: true });
        return;
      }

      showToast(t('carryDeleted'), 'success');
      await loadData({ silent: true });
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('deleteError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setDeletingId(null);
    }
  }

  /**
   * Deletes any withdrawal, a reserve one (218) included: the money goes back to
   * the month, collected money or the reserve it came from.
   */
  async function handleDelete(row: OwnerWithdrawal | OwnerReserveWithdrawal, reserveRow = false) {
    if (mutationPending.current || loading || error || row.club_id !== selectedClubId) return;
    if (!selectedClubId || !isOwner) return;
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tc('delete'),
      description: reserveRow
        ? t('deleteReserveWithdrawalConfirm', { amount: currency(row.amount) })
        : t('deleteConfirmDetailed', {
          amount: currency(row.amount),
          source: withdrawalSourceLabel(row as OwnerWithdrawal),
          month: formatYearMonth(row.period_month.slice(0, 7), locale),
        }),
      confirmLabel: tc('delete'),
    });
    // A club switch or reload while the dialog was open makes `row` stale.
    if (!confirmed || loadBeforeConfirm !== currentLoad.current || mutationPending.current) return;

    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setDeletingId(row.id);
    try {
      const supabase = createClient();
      const { data: deletedRows, error: deleteError } = await supabase
        .from('owner_withdrawals')
        .delete()
        .eq('club_id', selectedClubId)
        .eq('id', row.id)
        .select('id');

      if (!deleteError && deletedRows?.length) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      // RLS hides a refused delete as zero affected rows, not as an error.
      if (deleteError || !deletedRows?.length) {
        showToast(t('deleteError'), 'error');
        await loadData({ silent: true });
        return;
      }

      showToast(t('deleted'), 'success');
      await loadData({ silent: true });
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('deleteError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t('title')} tabs={sectionTabs} />

      {error ? (
        <LoadErrorAlert retrying={loading} onRetry={() => void loadData()}>
          {t('loadError')}
        </LoadErrorAlert>
      ) : loading ? (
        <OwnerProfitHistorySkeleton />
      ) : (
        <>
          {/* Shortages are listed only once they are read; a failed read says so instead of hiding them. */}
          {isOwner && shortageQuery.error ? (
            <LoadErrorAlert retrying={shortageQuery.loading} onRetry={() => void shortageQuery.reload()}>
              {t('loadError')}
            </LoadErrorAlert>
          ) : null}
          {/* Six months of one side, earned against withdrawn; hidden when they hold nothing (OWN-R03). */}
          <OwnerProfitTrend
            balancesByMonth={balancesByMonth}
            month={trendMonth}
            currentMonth={currentMonth}
            onSelectMonth={(month) => {
              setPickedMonth(month);
              historyRef.current?.showMonth(month);
            }}
          />
          <Card as="section" padding="none" className="overflow-hidden">
            <WithdrawalHistory
              ref={historyRef}
              rows={historyRows}
              currentMonth={currentMonth}
              withdrawals={withdrawals}
              reserveWithdrawals={reserveWithdrawals}
              investments={investments}
              reserveEntries={reserveEntries}
              shortages={isOwner && !shortageQuery.loading && !shortageQuery.error ? shortageSummaries : undefined}
              isOwner={isOwner}
              deletingId={deletingId}
              deleteDisabled={loading || !!error || deletingId !== null}
              methodLabel={methodLabel}
              deleteLabel={(row) => {
                if (row.kind === 'reserveWithdrawal') return `${t('pools.reserve')} · ${currency(row.withdrawal.amount)}`;
                const entry = row.kind === 'withdrawal' ? row.withdrawal : row.carryover;
                return `${withdrawalSourceLabel(entry)} · ${currency(entry.amount)}`;
              }}
              onDelete={(row) => void (row.kind === 'withdrawal'
                ? handleDelete(row.withdrawal)
                : row.kind === 'reserveWithdrawal' ? handleDelete(row.withdrawal, true) : handleDeleteCarryover(row.carryover))}
            />
          </Card>
        </>
      )}

      {toastElement}
      {confirmDialog}
    </div>
  );
}
