'use client';

import { useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { Undo2 } from 'lucide-react';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { useClub } from '@/components/layout/DashboardShell';
import { MONEY_SOURCE_ICONS } from '@/components/sideIcons';
import { Button, ChoiceList, CurrencyInput, Field, InlineAlert, Modal, MonthPicker, SegmentedControl } from '@/components/PresentationFoundation';
import type { ReserveReturnLimits } from '@/lib/calculations/ownerReserve';
import { formatCurrency, formatCurrencyInput, formatYearMonth, parseCurrencyInput } from '@/lib/formatters';
import { requestReserveMove } from '@/lib/ownerReserveRequests';
import { wholeSumLimit } from '@/lib/withdrawalInput';
import type { ReserveErrorCode } from '@/lib/supabase/ownerReserve';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  OWNER_WITHDRAWAL_SOURCES,
  type OwnerReserveMethod,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import { METHOD_ICONS } from '@/components/owner-money/profitIcons';

/** Mounted only while open, so every opening starts a fresh return. */
interface ReserveReturnModalProps {
  /** What each bucket can give back, as the database limits a return (reserveReturnLimits). */
  limits: ReserveReturnLimits;
  /** The sums the reserve holds: every bucket draws on this one pot, so their limits can overlap. */
  sumsHeld: number;
  /** The club's business month: the month whose profit the money goes back to by default. */
  currentMonth: string;
  methodLabel: (method: OwnerReserveMethod) => string;
  /** The page's loader; a return that started under another one (club switch, day rollover) is stale. */
  currentLoad: RefObject<unknown>;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

/**
 * Sends money from the reserve back to a month's owner profit. The reserve is
 * the home of this action; the month it returns to is chosen here because the
 * reserve page has no month of its own.
 */
export function ReserveReturnModal({ limits: bucketLimits, sumsHeld, currentMonth, methodLabel, currentLoad, onClose, onSaved }: ReserveReturnModalProps) {
  // What the form offers: the whole sums each bucket can give (bar money can hold a fraction).
  const limits: ReserveReturnLimits = {
    game_club: Object.fromEntries(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => (
      [method, wholeSumLimit(bucketLimits.game_club[method])]
    ))) as ReserveReturnLimits['game_club'],
    bar: wholeSumLimit(bucketLimits.bar),
  };
  const t = useTranslations('moneyTaken');
  const tr = useTranslations('ownerReserve');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { selectedClubId } = useClub();
  const gameClubReturnable = OWNER_WITHDRAWAL_PAYMENT_METHODS.some((method) => limits.game_club[method] > 0);
  const [month, setMonth] = useState(currentMonth);
  const [returnTarget, setReturnTarget] = useState<OwnerWithdrawalSource>(gameClubReturnable || limits.bar <= 0 ? 'game_club' : 'bar');
  const [returnMethod, setReturnMethod] = useState<OwnerWithdrawalPaymentMethod>(
    () => OWNER_WITHDRAWAL_PAYMENT_METHODS.find((value) => limits.game_club[value] > 0) ?? 'cash',
  );
  const [returnInput, setReturnInput] = useState('');
  const [reserveError, setReserveError] = useState<ReserveErrorCode | null>(null);
  const [reserveBusy, setReserveBusy] = useState<string | null>(null);
  const reserveRequestId = useRef<string | null>(null);

  const currency = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const returnMax = returnTarget === 'game_club' ? limits.game_club[returnMethod] : returnTarget === 'bar' ? limits.bar : 0;
  const returnValue = parseCurrencyInput(returnInput);
  // Each method is capped by the one pot, so two methods can show the same figure; say so when they add up past it.
  const pot = wholeSumLimit(sumsHeld);
  const methodsOverlap = OWNER_WITHDRAWAL_PAYMENT_METHODS.reduce((total, method) => total + limits.game_club[method], 0) > pot;
  const bucketLabel = returnTarget === 'game_club' ? methodLabel(returnMethod) : tr('sources.bar');
  const returnValid = Number.isFinite(returnValue) && returnValue > 0 && returnValue <= returnMax;

  async function handleReturn(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedClubId || !returnTarget || !returnValid || reserveBusy) return;
    const operationLoad = currentLoad.current;
    reserveRequestId.current ??= crypto.randomUUID();
    setReserveBusy('return');
    setReserveError(null);
    try {
      const failure = await requestReserveMove(selectedClubId, {
        kind: 'return',
        month,
        source: returnTarget,
        comment: '',
        parts: [{ id: reserveRequestId.current, method: returnTarget === 'game_club' ? returnMethod : null, amount: Math.round(returnValue) }],
      });
      if (operationLoad !== currentLoad.current) return;
      if (failure) {
        reserveRequestId.current = null;
        setReserveError(failure);
        return;
      }
      await onSaved();
    } catch {
      setReserveError('failed');
    } finally {
      setReserveBusy(null);
    }
  }

  return (
    <Modal
      open
      onClose={() => (reserveBusy ? undefined : onClose())}
      locked={reserveBusy !== null}
      title={tr('returnTitle')}
      description={tr('returnDescription', { month: formatYearMonth(month, locale) })}
      size="md"
      footer={(
        <div className="flex w-full flex-col-reverse gap-2 short:flex-row short:justify-end short:[&>*]:flex-1 sm:flex-row sm:justify-end sm:short:[&>*]:flex-none">
          <Button type="button" variant="secondary" disabled={reserveBusy !== null} onClick={onClose}>{tc('cancel')}</Button>
          <Button type="submit" form="reserve-return-form" disabled={!returnValid} loading={reserveBusy === 'return'} loadingLabel={tc('saving')} icon={<Undo2 size={17} aria-hidden="true" />}>
            {tr('returnSave')}
          </Button>
        </div>
      )}
    >
      <form id="reserve-return-form" onSubmit={handleReturn} className="space-y-5">
        <Field label={t('source')}>
          <SegmentedControl
            label={t('source')}
            value={returnTarget}
            disabled={reserveBusy !== null}
            onChange={(source) => {
              reserveRequestId.current = null;
              setReturnTarget(source);
              setReturnInput('');
            }}
            options={OWNER_WITHDRAWAL_SOURCES.map((source) => {
              const Icon = MONEY_SOURCE_ICONS[source];
              return {
                value: source,
                label: tr(`sources.${source}`),
                icon: <Icon size={16} aria-hidden="true" />,
                disabled: source === 'game_club' ? !gameClubReturnable : limits.bar <= 0,
              };
            })}
          />
        </Field>
        {returnTarget === 'game_club' ? (
          <Field label={t('paymentMethod')} required hint={methodsOverlap ? tr('returnSharedPot', { amount: currency(pot) }) : undefined}>
            <ChoiceList
              label={t('paymentMethod')}
              value={returnMethod}
              disabled={reserveBusy !== null}
              onChange={(method) => {
                reserveRequestId.current = null;
                setReturnMethod(method);
                setReturnInput('');
              }}
              options={OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => {
                const Icon = METHOD_ICONS[method];
                return {
                  value: method,
                  disabled: limits.game_club[method] <= 0,
                  icon: <Icon size={16} aria-hidden="true" />,
                  label: methodLabel(method),
                  detail: formatCurrency(limits.game_club[method]),
                };
              })}
            />
          </Field>
        ) : null}
        <Field
          label={`${tr('returnAmount')} (${tc('currency')})`}
          htmlFor="reserve-return-amount"
          required
          hint={tr('returnLeft', { bucket: bucketLabel, amount: currency(Math.max(0, returnMax)) })}
          error={returnInput && !returnValid ? tr('returnTooLarge', { amount: formatCurrency(Math.max(0, returnMax)) }) : undefined}
        >
          <div className="flex gap-2">
            <CurrencyInput
              id="reserve-return-amount"
              controlSize="lg"
              className="flex-1"
              value={returnInput}
              invalid={Boolean(returnInput) && !returnValid}
              onValueChange={setReturnInput}
            />
            <Button type="button" variant="secondary" size="lg" className="shrink-0" disabled={returnMax <= 0} onClick={() => setReturnInput(formatCurrencyInput(returnMax))}>
              {t('takeAll')}
            </Button>
          </div>
        </Field>
        <Field label={tr('details.profitMonth')}>
          <MonthPicker
            value={month}
            max={currentMonth}
            disabled={reserveBusy !== null}
            onChange={(value) => {
              // A different month is a different return: it gets its own request id.
              reserveRequestId.current = null;
              setMonth(value);
            }}
          />
        </Field>
        {reserveError ? <InlineAlert variant="danger">{tr(`errors.${reserveError}`)}</InlineAlert> : null}
      </form>
    </Modal>
  );
}
