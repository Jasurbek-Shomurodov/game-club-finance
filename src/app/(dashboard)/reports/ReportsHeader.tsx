'use client';

import { useState, type ReactNode } from 'react';
import { ArrowRightLeft, HandCoins, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, PageHeader } from '@/components/PresentationFoundation';
import { useClub } from '@/components/layout/DashboardShell';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { canAccessFeature } from '@/lib/permissions';
import { CollectMoneyModal } from './CollectMoneyForm';
import { ExchangeModal } from './ExchangeForm';

/**
 * The one header of every Reports tab (Reports, Collected, Write-offs, Day,
 * Month), laid out the same way on each so switching tabs never moves a
 * control:
 *
 * - the page title, which the shell's top bar shows (`PageHeader` without tabs
 *   or actions, so it never competes with them for the bar's room);
 * - the section tabs on the left and, on the right of the same row, a
 *   toolbar: the money actions (`ReportsActionButtons`, in the same order on
 *   every tab) then the period control, never truncated. When the row has no
 *   room the toolbar wraps below the tabs, still aligned right. On phones the actions fill the width, Collect money on a row of
 *   its own and the others side by side, then the period below them.
 */
export function ReportsHeader({ title, tabs, actions, period }: {
  title: ReactNode;
  /** `ReportsTabs`, or undefined when the member has no other tab to switch to. */
  tabs?: ReactNode;
  /** `ReportsActionButtons` or `ReportsActions`. */
  actions?: ReactNode;
  /** The period control (date range, day or month picker) and anything that acts on the period, such as Export. */
  period?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} />
      {(tabs || actions || period) && (
        <div data-reports-header className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {tabs && <div className="min-w-0 max-w-full">{tabs}</div>}
          {(actions || period) && (
            <div className="flex w-full flex-col gap-2 sm:ml-auto sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
              {actions}
              {period && (
                <div
                  className={
                    'flex min-w-0 items-center gap-2 [&>:last-child]:min-w-0 [&>:last-child]:flex-1 sm:[&>:last-child]:flex-none'
                    // The range keeps one compact line: no From/To captions, its full dates shown.
                    + ' [&_[data-range-label]]:hidden [&_[data-range-trigger]]:min-h-11 [&_[data-range-trigger]]:py-1'
                  }
                >
                  {period}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Width classes for the period control inside `ReportsHeader`: full width on phones, its own width beside the actions. */
export const reportsPeriodClassName = 'w-full sm:w-auto sm:min-w-64';

/**
 * The money actions of the Reports tabs, always in this order: Register
 * Expense, Collect money (the primary one), Exchange; on phones Collect money
 * comes first, on a row of its own. Each shows only when its
 * handler is given, so a page passes only what the member may do.
 */
export function ReportsActionButtons({ onCollect, onExpense, onExchange }: {
  onCollect?: () => void;
  onExpense?: () => void;
  onExchange?: () => void;
}) {
  const t = useTranslations('reports');
  if (!onCollect && !onExpense && !onExchange) return null;
  return (
    <div className="flex flex-wrap gap-2 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-[calc(50%-0.25rem)] sm:[&>*]:flex-none sm:[&>*]:basis-auto">
      {onExpense && (
        <Button variant="outline" onClick={onExpense} aria-label={t('registerExpense')} icon={<ReceiptText size={18} aria-hidden="true" />}>
          <span className="truncate sm:hidden">{t('registerExpenseShort')}</span>
          <span className="hidden sm:inline">{t('registerExpense')}</span>
        </Button>
      )}
      {onCollect && (
        <Button onClick={onCollect} className="order-first !basis-full sm:order-none sm:!basis-auto" icon={<HandCoins size={18} aria-hidden="true" />}>
          {t('collectMoney.button')}
        </Button>
      )}
      {onExchange && (
        <Button variant="outline" onClick={onExchange} icon={<ArrowRightLeft size={18} aria-hidden="true" />}>
          {t('exchangeMoney')}
        </Button>
      )}
    </div>
  );
}

type SavedKind = 'collect' | 'expense' | 'exchange';

/**
 * `ReportsActionButtons` with their own dialogs, for the Reports tabs that do
 * not already hold them (Collected, Day, Month). Each action shows to whoever
 * may use it on the Reports page: Collect money to a collector or the owner,
 * Register Expense and Exchange with the `expenses` feature, all with Reports
 * access. A club switch closes an open dialog. `onSaved` gets the toast to show and reloads the page's figures.
 */
export function ReportsActions({ onSaved }: { onSaved: (message: string, kind: SavedKind) => void | Promise<void> }) {
  const t = useTranslations('reports');
  const { selectedClubId, role, featureAccess } = useClub();
  // Tied to the club it was opened for: a club switch closes it, so it never writes to the old club.
  const [opened, setOpened] = useState<{ clubId: string; kind: SavedKind } | null>(null);
  const open = opened?.clubId === selectedClubId ? opened.kind : null;
  const setOpen = (kind: SavedKind | null) => setOpened(kind ? { clubId: selectedClubId, kind } : null);
  const hasReportsAccess = canAccessFeature(role, featureAccess, 'reports');
  const canCollect = hasReportsAccess && (role === 'owner' || canAccessFeature(role, featureAccess, 'collection'));
  const canRegisterExpenses = hasReportsAccess && canAccessFeature(role, featureAccess, 'expenses');
  const close = () => setOpen(null);
  const saved = (kind: SavedKind, message: string) => async () => {
    setOpen(null);
    await onSaved(message, kind);
  };

  return (
    <>
      <ReportsActionButtons
        onCollect={canCollect ? () => setOpen('collect') : undefined}
        onExpense={canRegisterExpenses ? () => setOpen('expense') : undefined}
        onExchange={canRegisterExpenses ? () => setOpen('exchange') : undefined}
      />
      {canCollect && (
        <CollectMoneyModal open={open === 'collect'} onClose={close} onSaved={saved('collect', t('collectMoney.saved'))} />
      )}
      {canRegisterExpenses && (
        <ExpenseModal open={open === 'expense'} onClose={close} onSaved={saved('expense', t('expenseRegistered'))} />
      )}
      {canRegisterExpenses && (
        <ExchangeModal open={open === 'exchange'} onClose={close} onSaved={saved('exchange', t('exchangeSaved'))} />
      )}
    </>
  );
}
