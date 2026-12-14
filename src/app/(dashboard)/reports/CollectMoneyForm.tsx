'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useModalForm, useReportFormState, type ModalFormProps } from '@/components/expenses/modalForm';
import { HandCoins } from 'lucide-react';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { SIDE_ICONS } from '@/components/sideIcons';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  ButtonLink,
  CurrencyInput,
  DatePicker,
  Field,
  InlineAlert,
  Money,
  Textarea,
  Modal,
} from '@/components/PresentationFoundation';
import { formatCurrency, formatCurrencyInput, formatDateOnly, parseCurrencyInput } from '@/lib/formatters';
import { closingStockHref, dayRange, moneyDetailsHref } from '@/lib/detailLinks';
import {
  BAR_COLLECTED_START,
  BAR_LINE,
  COLLECTED_METHODS,
  adminHolds,
  barCollectable,
  collectBarTill,
  type CollectedLine,
  type CollectionBalances,
} from '@/lib/calculations/collectedMoney';
import { barDayMoney, barDayOffer, barDayShortfall, type BarDayFlows } from '@/lib/calculations/barDayMoney';
import { createClient, mutateFinanceRequest } from '@/lib/supabase/client';
import { fetchBarDayFlows, fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClubQuery } from '@/lib/useClubQuery';
import { wholeSumLimit } from '@/lib/withdrawalInput';

type Amounts = Record<CollectedLine, string>;

const EMPTY_AMOUNTS: Amounts = { cash: '', terminal: '', card: '', playstation: '', bar: '' };

/** The chosen day's balances, and the bar's flows that day (null before migration 205). */
interface CollectDay {
  balances: CollectionBalances | null;
  barDay: BarDayFlows | null;
}

const NO_DAY: CollectDay = { balances: null, barDay: null };

/** One line of the Bar row's day sum: a name and its amount. */
const sumRow = 'flex justify-between gap-3';
const sumAmount = 'shrink-0 whitespace-nowrap tabular-nums';

/** A line starts with all its till can give, in whole sums rounded down. */
const fill = (amount: number) => {
  const whole = wholeSumLimit(amount);
  return whole > 0 ? formatCurrencyInput(whole) : '';
};

/**
 * A collector takes money out of the admin's kassa (migration 169). Each
 * method starts filled with everything the kassa can give on the chosen day,
 * so collecting it all is one tap; the collector can lower any amount.
 *
 * The bar's cash (201) is its own row, shown once the bar till or collected
 * bar money holds something or the bar sold something this month. It starts
 * with the chosen day's bar money not yet collected that day, at most what the
 * bar till can give from that day on (slice 5, `barDayOffer`); "Take all"
 * fills all that can be collected ("Can be collected", `bar.till`: 205 adds
 * back stock bought after the last counted day, so older leftovers can still
 * be taken while a count is open). Under the row
 * the day is a sum: what the bar sold, what bar cash paid for (stock, bar
 * expenses, the reserve, the owner), and the bar money left or, when more was
 * paid than sold, what the day was short by, with a link to that day's bar
 * details. Before
 * migration 205 it starts with the whole till. It is never added into the
 * Game Club total of the amounts taken. The header "The admin holds now" is
 * the one place both are added (`adminHolds`, slice 6): the Game Club till and
 * the bar till as shown everywhere (`bar.shownTill`, 225: every stock purchase
 * taken off on its own day) on lines of their own and both together. A picked day with no
 * saved closing stock says its bar sales are unknown and links to Closing
 * Stock for that day.
 *
 * `initialDate` opens it on another day (a closed day whose collect failed,
 * REP-R77); it starts on the business today otherwise, and never after it.
 */
export default function CollectMoneyForm({ onSaved, formId, onFormState, initialDate }: {
  onSaved?: () => void | Promise<void>;
  initialDate?: string | null;
} & ModalFormProps) {
  const t = useTranslations('reports.collectMoney');
  const tc = useTranslations('common');
  const tr = useTranslations('reports');
  const locale = useLocale();
  const { selectedClubId, businessDayStartHour, enabledPaymentMethods } = useClub();
  const businessToday = useBusinessToday(businessDayStartHour);
  const [date, setDate] = useState(initialDate && initialDate <= businessToday ? initialDate : businessToday);
  const [amounts, setAmounts] = useState<Amounts>(EMPTY_AMOUNTS);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submitPending = useRef(false);
  // One id per collection being entered, so a retried submit is stored once.
  const requestId = useRef<string | null>(null);

  // A new date reloads both, so the Bar row always speaks of the chosen day.
  const loadDay = useCallback(async (): Promise<CollectDay> => {
    if (!selectedClubId) return NO_DAY;
    const supabase = createClient();
    const [balances, barDay] = await Promise.all([
      fetchCollectionBalances(supabase, selectedClubId, date),
      // The day's bar figures only help the Bar row: a failed read falls back to the whole till.
      fetchBarDayFlows(supabase, selectedClubId, date).catch(() => null),
    ]);
    return { balances, barDay };
  }, [date, selectedClubId]);
  const balanceQuery = useClubQuery<CollectDay>(loadDay, NO_DAY);
  const balances = balanceQuery.loading ? null : balanceQuery.data.balances;
  const barDay = balanceQuery.loading ? null : balanceQuery.data.barDay;
  const barDayAmount = barDay ? barDayMoney(barDay, date) : null;
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  // What bar cash paid for that day, each kind on its own line; a reserve return adds back.
  const barShort = barDay ? barDayShortfall(barDay, date) : 0;
  const barDayTaken = barDay ? ([
    { key: 'barDayPurchases', amount: barDay.purchases },
    { key: 'barDayExpenses', amount: barDay.expenses },
    { key: barDay.reserve < 0 ? 'barDayReserveReturned' : 'barDayReserve', amount: barDay.reserve },
    { key: 'barDayWithdrawals', amount: barDay.withdrawals },
  ] as const).filter((line) => Math.abs(line.amount) >= 1) : [];

  // A method the club turned off still shows while the kassa holds its money.
  const methods = COLLECTED_METHODS.filter((method) => method === 'playstation'
    ? (balances?.playstation.till ?? 0) > 0
    : enabledPaymentMethods.includes(method) || (balances?.[method].till ?? 0) > 0);

  // No Bar row before bar money can be collected: the database refuses a bar
  // collection dated earlier, and would refuse the Game Club lines with it.
  const showBar = date >= BAR_COLLECTED_START && barCollectable(balances);
  const lines: CollectedLine[] = showBar ? [...methods, BAR_LINE] : methods;
  // The bar's two tills (`collectBarTill`): the header shows the till as shown, a collection takes up to what can be collected.
  const barTill = balances ? collectBarTill(balances) : null;
  // What a line can give: the method's till, or what can be collected from the bar.
  const canTake = (method: CollectedLine) => (!balances || !barTill ? null : method === BAR_LINE ? barTill.canCollect : balances[method].till);

  // Fill every method with what the kassa holds whenever the day's balances
  // arrive; the bar with the day's bar money not yet collected (205), or its
  // whole till before 205.
  useEffect(() => {
    if (!balances) return;
    requestId.current = null;
    const { canCollect } = collectBarTill(balances);
    setAmounts({
      cash: fill(balances.cash.till),
      terminal: fill(balances.terminal.till),
      card: fill(balances.card.till),
      playstation: fill(balances.playstation.till),
      bar: fill(barDay && barDayAmount !== null ? barDayOffer(barDayAmount, barDay.collected, canCollect) : canCollect),
    });
  }, [balances, barDay, barDayAmount]);

  const parsed = Object.fromEntries([...COLLECTED_METHODS, BAR_LINE].map((method) => [method, parseCurrencyInput(amounts[method])])) as Record<CollectedLine, number>;
  // Game Club figures: the bar is shown on its own and never added in.
  const total = methods.reduce((sum, method) => sum + parsed[method], 0);
  const barAmount = showBar ? parsed.bar : 0;
  const nothingEntered = total <= 0 && barAmount <= 0;
  const kassaTotal = balances ? methods.reduce((sum, method) => sum + balances[method].till, 0) : null;
  // The header adds the bar till to the Game Club till (owner's choice); nothing else here does. The bar
  // till as shown ("In the bar till now", 225: every purchase off on its own day), not what can be collected.
  const holds = barTill && kassaTotal !== null ? adminHolds(kassaTotal, showBar ? barTill.header : null) : null;
  // A day with no saved stock count: its bar sales (and so its bar money) are not known yet.
  const barDayUncounted = showBar && barDay !== null && !barDay.counted;

  function setAmount(method: CollectedLine, value: string) {
    requestId.current = null;
    const till = canTake(method);
    const limit = till === null ? null : wholeSumLimit(till);
    const typed = parseCurrencyInput(value);
    setAmounts((current) => ({ ...current, [method]: limit !== null && typed > limit ? formatCurrencyInput(limit) : value }));
  }

  function methodLabel(method: CollectedLine) {
    if (method === BAR_LINE) return t('barLine');
    return method === 'playstation' ? tr('playstation') : tc(`paymentMethods.${method}`);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitPending.current) return;
    if (!selectedClubId) {
      setError(tc('error'));
      return;
    }
    if (nothingEntered) {
      setError(t('nothing'));
      return;
    }
    if (date > businessToday) {
      setError(t('futureDate'));
      return;
    }
    submitPending.current = true;
    setSaving(true);
    setError('');
    let saved = false;
    try {
      const response = await mutateFinanceRequest('/api/money-collections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clubId: selectedClubId,
          requestId: (requestId.current ??= crypto.randomUUID()),
          date,
          amounts: Object.fromEntries(lines.filter((method) => parsed[method] > 0).map((method) => [method, parsed[method]])),
          comment: comment.trim() || null,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: unknown } | null;
        if (body?.code === 'INSUFFICIENT_BALANCE') {
          void balanceQuery.reload({ silent: true });
          setError(t('tooMuch'));
        } else if (body?.code === 'FORBIDDEN') {
          setError(tc('accessDeniedDescription'));
        } else {
          setError(t('error'));
        }
        return;
      }
      saved = true;
      requestId.current = null;
      setComment('');
    } catch {
      setError(t('error'));
    } finally {
      submitPending.current = false;
      setSaving(false);
    }
    if (saved) await onSaved?.();
  }

  useReportFormState(onFormState, saving, nothingEntered || balanceQuery.loading);

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-5">
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}

      <div className="rounded-2xl border border-primary-200 bg-primary-50 px-4 py-3">
        <p className="text-xs font-medium text-primary-700">{t('inKassa')}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">
          {holds === null ? '—' : <Money amount={holds.total} currencyClassName="text-sm font-medium text-gray-500" />}
        </p>
        <p className="mt-1 text-xs text-gray-600">{t(holds?.bar != null ? 'inKassaBothHint' : 'inKassaHint')}</p>
        {holds && holds.bar !== null && (
          <div className="mt-2 space-y-1 border-t border-primary-200 pt-2 text-sm">
            <p className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-primary-700">
                <SIDE_ICONS.gameClub size={14} aria-hidden="true" />
                {t('inKassaGameClub')}
              </span>
              <span className="font-semibold tabular-nums text-gray-900">
                <Money amount={holds.gameClub} currencyClassName="text-xs font-medium text-gray-500" />
              </span>
            </p>
            <p className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-primary-700">
                <SIDE_ICONS.bar size={14} aria-hidden="true" />
                {t('inKassaBar')}
              </span>
              <span className="font-semibold tabular-nums text-gray-900">
                <Money amount={holds.bar} currencyClassName="text-xs font-medium text-gray-500" />
              </span>
            </p>
          </div>
        )}
      </div>

      <Field label={t('date')}>
        <DatePicker ariaLabel={t('date')} value={date} max={businessToday} onChange={(value) => { requestId.current = null; setDate(value); }} />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {lines.map((method) => {
          const Icon = method === BAR_LINE ? SIDE_ICONS.bar : PAYMENT_METHOD_ICONS[method];
          const till = canTake(method);
          const held = till === null ? null : wholeSumLimit(till);
          const isBar = method === BAR_LINE;
          const tillHint = held !== null
            ? t(isBar ? 'barCanCollect' : 'available', { amount: `${formatCurrency(held)} ${tc('currency')}` })
            : undefined;
          // The bar on a picked day, as a sum: what it sold, what bar cash paid for, what is left
          // (or what the day was short by), then what can be collected with "Take all" for older leftovers.
          const hint = isBar && held !== null && barDay && barDayAmount !== null ? (
            <span className="block space-y-0.5">
              <span className={sumRow}>
                <span>{t('barDaySales')}</span>
                <span className={sumAmount}>{money(wholeSumLimit(barDay.sales))}</span>
              </span>
              {barDayTaken.map((line) => (
                <span key={line.key} className={sumRow}>
                  <span>{t(line.key)}</span>
                  <span className={sumAmount}>{line.amount < 0 ? '+ ' : '− '}{money(Math.abs(line.amount))}</span>
                </span>
              ))}
              <span className={`${sumRow} border-t border-gray-200 pt-0.5 font-semibold ${barShort > 0 ? 'text-red-600' : 'text-gray-900'}`}>
                <span>{t(barShort > 0 ? 'barDayShort' : 'barDayMoney')}</span>
                <span className={sumAmount}>{barShort > 0 ? `− ${money(barShort)}` : money(barDayAmount)}</span>
              </span>
              {barShort > 0 && <span className="block">{t('barDayShortHint', { amount: money(barShort) })}</span>}
              {barDay.collected > 0 && (
                <span className={sumRow}>
                  <span>{t('barDayCollected')}</span>
                  <span className={sumAmount}>{money(wholeSumLimit(barDay.collected))}</span>
                </span>
              )}
              <span className={`${sumRow} items-center`}>
                <span>{t('barDayCanCollect')}: <span className={sumAmount}>{money(held)}</span></span>
                {held > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-mr-3"
                    disabled={parsed.bar === held}
                    onClick={() => setAmount(BAR_LINE, formatCurrencyInput(held))}
                  >
                    {t('barTakeAll')}
                  </Button>
                )}
              </span>
              {barDayTaken.length > 0 && (
                <ButtonLink variant="outline" size="sm" href={moneyDetailsHref('bar', dayRange(date))}>
                  {t('barDayDetails')}
                </ButtonLink>
              )}
            </span>
          ) : tillHint;
          return (
            <Field
              key={method}
              label={(
                <span className="inline-flex items-center gap-1.5">
                  <Icon size={14} aria-hidden="true" className="text-gray-400" />
                  {methodLabel(method)}
                </span>
              )}
              htmlFor={`collect-${method}`}
              hint={hint}
            >
              <CurrencyInput
                id={`collect-${method}`}
                controlSize="lg"
                value={amounts[method]}
                disabled={held !== null && held <= 0}
                onValueChange={(value) => setAmount(method, value)}
                trailingAddon={tc('currency')}
              />
            </Field>
          );
        })}
      </div>

      {barDayUncounted && (
        <InlineAlert
          variant="warning"
          size="sm"
          action={<ButtonLink variant="outline" size="sm" href={closingStockHref(date)}>{t('barNotCountedLink')}</ButtonLink>}
        >
          {t('barNotCounted', { date: formatDateOnly(date, locale) })}
        </InlineAlert>
      )}

      <Field label={t('comment')} htmlFor="collect-comment">
        <Textarea
          id="collect-comment"
          rows={2}
          value={comment}
          maxLength={300}
          placeholder={t('commentPlaceholder')}
          onChange={(event) => setComment(event.target.value)}
        />
      </Field>

      <div className="rounded-xl border border-gray-200 px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t('total')}</span>
          <span className="font-semibold tabular-nums text-gray-900"><Money amount={total} /></span>
        </div>
        {/* The bar's cash on a line of its own, never in the Game Club figure above. */}
        {showBar && (
          <div className="mt-2 flex items-center justify-between gap-3 border-t border-gray-100 pt-2">
            <span className="text-gray-500">{t('barTotal')}</span>
            <span className="font-semibold tabular-nums text-gray-900"><Money amount={barAmount} /></span>
          </div>
        )}
      </div>

      {/* In a dialog the Save button is in its footer (useModalForm). */}
      {!formId && (
        <Button
          type="submit"
          size="lg"
          fullWidth
          disabled={nothingEntered || balanceQuery.loading}
          loading={saving}
          loadingLabel={tc('saving')}
          icon={<HandCoins size={18} aria-hidden="true" />}
        >
          {t('submit')}
        </Button>
      )}
    </form>
  );
}

/** The collection form as a dialog: the form in the body, Cancel and Save in the footer. */
export function CollectMoneyModal({ open, onClose, onSaved, initialDate }: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** The day the form opens on; the business today when left out. */
  initialDate?: string | null;
}) {
  const t = useTranslations('reports.collectMoney');
  const { formProps, footer, saving } = useModalForm({ submitLabel: t('submit'), icon: <HandCoins size={18} aria-hidden="true" />, onCancel: onClose });
  return (
    <Modal open={open} onClose={onClose} locked={saving} title={t('title')} description={t('description')} size="lg" footer={footer}>
      <CollectMoneyForm {...formProps} onSaved={onSaved} initialDate={initialDate} />
    </Modal>
  );
}
