'use client';

import { Fragment } from 'react';
import { useTranslations } from 'next-intl';
import { Check, HandCoins, PiggyBank } from 'lucide-react';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  DatePicker,
  DetailHero,
  DetailList,
  IconButton,
  IconChip,
  InlineAlert,
  Modal,
  Money,
  SectionHeading,
  Select,
  toneClasses,
  type BadgeVariant,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { paymentMethodColor } from '@/components/dashboard/ChartCard';
import { entryMethodGroups, isGameClubIncomeEntry } from '@/lib/calculations/entryReserve';
import { methodNameWithQr } from '@/lib/calculations/qrMoney';
import {
  entryCollectActions,
  entryMethodCollectAmounts,
  entryMethodOffer,
  type EntryCollectActions,
  type EntryCollectAmounts,
  type EntryDayMoney,
  type EntryMethodSums,
} from '@/lib/calculations/entryCollect';
import type { ExpenseMoneySource } from '@/lib/calculations/expenseMoneySource';
import type { MoneyReportActivity } from '@/lib/calculations/moneyReport';
import type { ExchangeMethod } from '@/lib/calculations/moneyExchanges';
import { collectedHref } from '@/lib/detailLinks';
import type { OwnerWithdrawalPaymentMethod } from '@/types';
import { formatCurrency, formatDateOnly, formatDollars, formatTime, formatUnitCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';

/** What an owner may correct on an ordinary expense from its sheet. */
export type ExpenseCorrection = { paymentMethod: string } | { date: string } | { category: string };

export function activityKindVariant(kind: MoneyReportActivity['kind']): BadgeVariant {
  if (kind === 'income') return 'success';
  if (kind === 'debt_payment' || kind === 'exchange') return 'info';
  return 'danger';
}

export interface EntryDetailsProps {
  /** The entry and the business date it is listed under; null closes the sheet. */
  entry: { activity: MoneyReportActivity; date: string } | null;
  onClose: () => void;
  /** Translated result of a failed correction or delete. */
  error: string;
  /** Who collected the entry's day, when it is closed; null while the day is open. */
  closedBy: string | null;
  /** An owner closed the entry's month (278): nothing in it changes, whatever paid it. */
  monthClosed: boolean;
  /** The closed day locks this entry: its income, or an expense its tills paid. False for one paid from collected money or the reserve. */
  lockedByClose: boolean;
  /** The date and category can be changed. */
  canCorrectExpense: boolean;
  canCorrectPaymentMethod: boolean;
  saving: boolean;
  businessToday: string;
  categoryOptions: readonly string[];
  paymentMethodOptions: readonly string[];
  activityTypeLabel: (activity: MoneyReportActivity) => string;
  categoryLabel: (activity: MoneyReportActivity) => string;
  expenseCategoryLabel: (category: string) => string;
  paymentLabel: (method: string | null) => string;
  exchangeAmountLabel: (method: ExchangeMethod, amount: number) => string;
  onCorrect: (change: ExpenseCorrection) => void;
  /** May collect (the `collection` feature, or an owner): an income entry's money can be collected from the till here. */
  canCollect: boolean;
  /**
   * The entry's methods already collected: a stored one-tap collect, a collect
   * from this sheet, or the day's collections covering the method. Their action is done.
   */
  collectedMethods: readonly OwnerWithdrawalPaymentMethod[];
  /**
   * The entry's methods already in the reserve (an earlier one-tap move, or the
   * day's reserve moves covering the method): shown "In the reserve", with no action.
   */
  reservedMethods: readonly OwnerWithdrawalPaymentMethod[];
  /** What earlier one-tap collects of the entry stored, per method: a collect takes only the rest of the part. */
  collectedAmounts: Readonly<EntryMethodSums>;
  /**
   * What the till can still give from the entry's day on, per method
   * (`get_collection_balances`): a collect takes no more, and a method with
   * nothing there gets no action. Null when not known (before 169): the whole part is offered.
   */
  till: Readonly<EntryMethodSums> | null;
  /** The till is being read: every collect action waits. */
  tillLoading: boolean;
  /**
   * The entry's day's net left per method (the day header's figure) and that
   * day's collections (`entryDayMoney`): a collect takes no more than the
   * day's net less what was collected that day, and a method whose net is zero
   * or less gets no action. Null when not known: no day cap.
   */
  day?: EntryDayMoney | null;
  /** Game Club money collected from the till on the entry's day; shown to members who may collect when above zero. */
  collectedThatDay: number;
  /** Which collect is being sent: a method's own, or `all`; null when none. Every collect action waits meanwhile. */
  collecting: EntryCollecting;
  /** Collects these amounts from the till at once, dated the entry's day (no form). */
  onCollect: (amounts: EntryCollectAmounts, which: NonNullable<EntryCollecting>) => void;
  /** Which money paid an expense (`expenseMoneySource`), shown read-only; null for any other entry. */
  moneySource?: ExpenseMoneySource | null;
  /**
   * Where a salary payment's expense is deleted: the employee's salary page
   * (the history needs a reason). Null until it is known; Salaries then.
   */
  salaryHref?: string | null;
  /** The entry's day was saved without an approved terminal report: its income entry says so (CASH-R81). */
  terminalMissing?: boolean;
}

/** The collect in flight from the sheet. */
export type EntryCollecting = OwnerWithdrawalPaymentMethod | 'all' | null;

/** The collect actions the sheet offers on an entry, whether or not its day is closed. */
function collectActionsOf(
  entry: EntryDetailsProps['entry'],
  props: Pick<EntryDetailsProps, 'canCollect' | 'collectedMethods' | 'reservedMethods' | 'collectedAmounts' | 'till' | 'day'>,
): EntryCollectActions {
  if (!entry) return { kind: 'none' };
  return entryCollectActions({
    canCollect: props.canCollect,
    activity: entry.activity,
    collected: props.collectedMethods,
    reserved: props.reservedMethods,
    stored: props.collectedAmounts,
    till: props.till,
    day: props.day ?? null,
  });
}

/**
 * The details sheet of one closeout entry. Its facts are read-only, except
 * that an owner corrects an ordinary expense's date, category or payment
 * method in place (the page saves the change and reloads the report), and a
 * member who may collect takes an income entry's money out of the till with
 * one tap (the page sends it and reloads the report).
 */
export function EntryDetailsSheet(props: EntryDetailsProps) {
  const t = useTranslations('reports');
  const { entry, onClose, collecting, tillLoading, onCollect } = props;
  const actions = collectActionsOf(entry, props);

  return (
    <Modal
      open={Boolean(entry)}
      onClose={onClose}
      title={t('entryDetails')}
      size="lg"
      footer={actions.kind === 'open' ? <EntryDetailsFooter actions={actions} collecting={collecting} waiting={tillLoading} onCollect={onCollect} /> : undefined}
    >
      {entry && <EntryDetailsBody {...props} entry={entry} />}
    </Modal>
  );
}

/**
 * The sheet's footer for a member who may collect, on an income entry:
 * everything not yet collected or in the reserve that the till can still give.
 * It waits while a collect is sent or the till is read (`waiting`).
 */
export function EntryDetailsFooter({ actions, collecting, waiting = false, onCollect }: {
  actions: Extract<EntryCollectActions, { kind: 'open' }>;
  collecting: EntryCollecting;
  waiting?: boolean;
  onCollect: EntryDetailsProps['onCollect'];
}) {
  const t = useTranslations('reports');
  return (
    <Button
      variant="primary"
      fullWidth
      icon={<HandCoins size={18} aria-hidden="true" />}
      loading={collecting === 'all'}
      disabled={collecting !== null || waiting || Object.keys(actions.all).length === 0}
      onClick={() => onCollect(actions.all, 'all')}
    >
      {t('entryCollect.collectAll')}
    </Button>
  );
}

/** The sheet's content for one entry. */
export function EntryDetailsBody({
  entry,
  error,
  closedBy,
  monthClosed,
  lockedByClose,
  canCorrectExpense,
  canCorrectPaymentMethod,
  saving,
  businessToday,
  categoryOptions,
  paymentMethodOptions,
  activityTypeLabel,
  categoryLabel,
  expenseCategoryLabel,
  paymentLabel,
  exchangeAmountLabel,
  onCorrect,
  canCollect,
  collectedMethods,
  reservedMethods,
  collectedAmounts,
  till,
  tillLoading,
  day = null,
  collectedThatDay,
  collecting,
  onCollect,
  moneySource = null,
  salaryHref = null,
  terminalMissing = false,
}: Omit<EntryDetailsProps, 'entry' | 'onClose'> & { entry: NonNullable<EntryDetailsProps['entry']> }) {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const te = useTranslations('expenses');
  const tn = useTranslations('nav');
  const tTerminal = useTranslations('dailyCash.terminalReport');
  const { locale } = useAppLocale();
  const { activity } = entry;
  const isSalaryPayment = activity.source === 'expense' && activity.category === 'salary';
  const actions = collectActionsOf(entry, { canCollect, collectedMethods, reservedMethods, collectedAmounts, till, day });
  const methodGroups = entryMethodGroups(activity.paymentBreakdown);
  const showCollected = canCollect && isGameClubIncomeEntry(activity) && collectedThatDay > 0;

  /** What can be done with a method's money, or what already was: its badge or its collect button; null when neither. */
  function methodAction(method: OwnerWithdrawalPaymentMethod, label: string) {
    if (actions.kind !== 'open') return null;
    // Moved into the reserve (an earlier one-tap move, or the day's reserve moves): read-only.
    if (actions.reserved.includes(method)) {
      return (
        <Badge
          size="sm"
          variant="success"
          role="img"
          aria-label={t('entryReserve.methodMoved', { method: label })}
          title={t('entryReserve.methodMoved', { method: label })}
          icon={<PiggyBank size={12} aria-hidden="true" />}
        >
          {t('entryReserve.methodMovedShort')}
        </Badge>
      );
    }
    if (actions.collected.includes(method)) {
      return (
        <Badge
          size="sm"
          variant="success"
          role="img"
          aria-label={t('entryCollect.methodCollected', { method: label })}
          title={t('entryCollect.methodCollected', { method: label })}
          icon={<Check size={12} aria-hidden="true" />}
        >
          {t('entryCollect.methodCollectedShort')}
        </Badge>
      );
    }
    // The till can give nothing more of it from that day on (collected or spent since): no action.
    if (actions.notInTill.includes(method)) {
      return (
        <Badge
          size="sm"
          variant="neutral"
          role="img"
          aria-label={t('entryCollect.methodNotInTill', { method: label })}
          title={t('entryCollect.methodNotInTill', { method: label })}
        >
          {t('entryCollect.notInTill')}
        </Badge>
      );
    }
    const amounts = entryMethodCollectAmounts(actions, method);
    return amounts && (
      <IconButton
        size="sm"
        variant="ghost"
        label={t('entryCollect.collectMethod', { method: label })}
        icon={<HandCoins size={16} className={toneClasses.success.text} aria-hidden="true" />}
        loading={collecting === method}
        disabled={collecting !== null || tillLoading}
        onClick={() => onCollect(amounts, method)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}
      {/* A salary payment is deleted with its salary entry, never here: say where. */}
      {isSalaryPayment && (
        <InlineAlert
          variant="info"
          action={(
            <ButtonLink variant="outline" size="sm" href={salaryHref ?? '/salaries'}>
              {tn('salaries')}
            </ButtonLink>
          )}
        >
          {t('salaryPaymentProtected')}
        </InlineAlert>
      )}
      {/* The month's lock holds whatever its days are. */}
      {monthClosed && <InlineAlert variant="danger" title={tc('monthClosedHint')}>{t('monthClosedDetails')}</InlineAlert>}
      {closedBy !== null && !monthClosed && (
        <InlineAlert variant={lockedByClose ? 'danger' : 'info'} title={t('dayClosed')}>
          {t(lockedByClose ? 'dayClosedDetails' : 'dayClosedOtherMoney', { name: closedBy })}
        </InlineAlert>
      )}
      <DetailHero
        badge={<Badge variant={activityKindVariant(activity.kind)}>{activityTypeLabel(activity)}</Badge>}
        title={categoryLabel(activity)}
        tone={activity.exchange ? 'neutral' : activity.amount < 0 ? 'danger' : 'success'}
        amount={activity.exchange ? (
          <>
            {exchangeAmountLabel(activity.exchange.from, activity.exchange.fromAmount)}
            {' → '}
            {exchangeAmountLabel(activity.exchange.to, activity.exchange.toAmount)}
          </>
        ) : activity.dollars ? (
          // Paid from the reserve's USD account: what left it is dollars.
          formatDollars(-activity.dollars.amount)
        ) : (
          <Money amount={activity.amount} showPlus currencyClassName="text-sm font-medium tracking-normal text-gray-500" />
        )}
        // The sums the dollars count as in expenses: what they cost, set by the database (184).
        amountLabel={!activity.exchange && activity.dollars ? tc('dollarsCountedAs', {
          amount: formatCurrency(Math.abs(activity.amount)),
          currency: tc('currency'),
          rate: formatUnitCurrency(activity.dollars.rate),
        }) : undefined}
      />

      {activity.paymentBreakdown && methodGroups.length > 0 && (
        <section>
          <SectionHeading as="h3" size="sm" title={t('entryReserve.methodsTitle')} />
          <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-100">
            {methodGroups.map((group) => {
              // What is done with money that holds QR payments covers both, so its words name both.
              const label = methodNameWithQr(group.method, paymentLabel(group.method), paymentLabel('qr'), group.withQr ? group.amount : null);
              // What the collect takes: beside a single row only when the day's net, the till or earlier collects cap the row's part.
              const offer = group.withQr
                ? entryMethodCollectAmounts(actions, group.method)?.[group.method] ?? null
                : entryMethodOffer(actions, group.method, group.amount);
              const offerLine = offer !== null && t('entryCollect.toCollect', { amount: `${formatCurrency(offer)} ${tc('currency')}` });
              const action = methodAction(group.method, label);
              return (
                <Fragment key={group.method}>
                  {group.rows.map((row) => (
                    <li key={row.method} className="flex items-center gap-3 px-4 py-2.5">
                      <IconChip icon={PAYMENT_METHOD_ICONS[row.method]} tone="primary" size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate text-gray-700">{paymentLabel(row.method)}</span>
                          <Money
                            amount={row.amount}
                            className={cn('font-semibold', row.amount < 0 ? toneClasses.danger.text : 'text-gray-900')}
                            currencyClassName="text-xs text-gray-500"
                          />
                        </div>
                        {!group.withQr && offerLine && <p className="mt-0.5 text-right text-xs text-gray-500 tabular-nums">{offerLine}</p>}
                        {row.share > 0 && (
                          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                            {/* The method's own colour, as on every chart that names payment methods. */}
                            <span
                              className={cn('grow-x block h-full rounded-full', !paymentMethodColor(row.method) && toneClasses.primary.solid)}
                              style={{ width: `${row.share * 100}%`, backgroundColor: paymentMethodColor(row.method) }}
                            />
                          </div>
                        )}
                      </div>
                      {!group.withQr && action}
                    </li>
                  ))}
                  {/* Terminal and QR are listed apart but collected together, on a line of their own. */}
                  {group.withQr && action && (
                    <li className="flex items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1 text-xs text-gray-500">
                        <p>{label}</p>
                        {offerLine && <p className="mt-0.5 tabular-nums">{offerLine}</p>}
                      </div>
                      {action}
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ul>
        </section>
      )}

      {/* What was collected that day, however it was collected; the Collected page lists it. */}
      {showCollected && (
        <Card href={collectedHref({ from: entry.date, to: entry.date })} padding="sm">
          <span className="flex items-center gap-3">
            <IconChip icon={HandCoins} tone="success" size="sm" />
            <span className="min-w-0 flex-1 text-sm text-gray-700">{t('entryCollect.collectedThatDay')}</span>
            <Money amount={collectedThatDay} className={cn('text-sm font-semibold', toneClasses.success.text)} />
          </span>
        </Card>
      )}

      <DetailList
        stack
        items={[
          {
            label: t('dateAndTime'),
            value: canCorrectExpense ? (
              <span className="flex flex-col gap-1 sm:items-end">
                <DatePicker
                  ariaLabel={t('date')}
                  value={entry.date}
                  max={businessToday}
                  disabled={saving}
                  className="w-56 max-w-full"
                  onChange={(date) => onCorrect({ date })}
                />
                <span className="text-xs font-normal text-gray-500">{t('addedAt', { time: formatTime(activity.createdAt, locale) })}</span>
              </span>
            ) : (
              <>{formatDateOnly(entry.date, locale)} · {formatTime(activity.createdAt, locale)}</>
            ),
          },
          {
            label: t('category'),
            value: canCorrectExpense && !activity.exchange ? (
              <Select
                value={activity.category ?? ''}
                onChange={(event) => onCorrect({ category: event.target.value })}
                disabled={saving}
                aria-label={t('category')}
                className="w-48 max-w-full"
              >
                {categoryOptions.map((category) => (
                  <option key={category} value={category}>{expenseCategoryLabel(category)}</option>
                ))}
              </Select>
            ) : (
              categoryLabel(activity)
            ),
          },
          { label: t('addedBy'), value: activity.createdByName || t('unknownCreator') },
          activity.exchange?.rate != null && {
            label: t('exchangeRate'),
            value: <>{formatDollars(1)} = {formatUnitCurrency(activity.exchange.rate)} {tc('currency')}</>,
          },
          // A split entry lists its methods above; an entry with no money moved by any method says so here.
          !activity.exchange && !(activity.paymentBreakdown && methodGroups.length > 0) && {
            label: t('paymentMethod'),
            value: activity.paymentBreakdown ? (
              t('noDescription')
            ) : activity.dollars ? (
              // The dollars and what they count as lead the sheet; the method stays.
              paymentLabel('usd')
            ) : canCorrectPaymentMethod ? (
              <Select
                value={activity.paymentMethod ?? ''}
                onChange={(event) => onCorrect({ paymentMethod: event.target.value })}
                disabled={saving}
                aria-label={t('paymentMethod')}
                className="w-40 max-w-full"
              >
                {paymentMethodOptions.map((method) => (
                  <option key={method} value={method}>{paymentLabel(method)}</option>
                ))}
              </Select>
            ) : (
              paymentLabel(activity.paymentMethod)
            ),
          },
          // The amount is without it, and the methods above do not list it.
          terminalMissing && isGameClubIncomeEntry(activity) && {
            label: paymentLabel('terminal'),
            value: <Badge variant="warning" size="sm">{tTerminal('missing')}</Badge>,
          },
          // Which money paid an expense, as its form recorded it; read-only.
          moneySource !== null && {
            label: te('paymentSource'),
            value: te(`paymentSources.${moneySource}`),
          },
        ]}
      />

      <Card tone="muted" padding="sm">
        <p className="text-xs font-medium text-gray-500">{t('descriptionLabel')}</p>
        <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-900">{activity.comment || t('noDescription')}</p>
      </Card>
    </div>
  );
}
