'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Button, CurrencyInput, Field, InlineAlert } from '@/components/PresentationFoundation';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { cn } from '@/lib/utils';
import { addPaymentTotals } from '@/lib/calculations/onlinePayments';
import { isSilenceSuspicious } from '@/lib/calculations/paymentDays';
import { formatClubDateTime, formatCurrency, formatCurrencyInput, formatDateOnly } from '@/lib/formatters';
import type { QrField } from '@/lib/qrField';
import type { OnlinePaymentsDay } from '@/lib/usecases/onlinePayments';
import type { DailyCashEntry } from '@/types';

/**
 * The day's QR payments, apart from Terminal (docs/plans/daily-cash-qr-field.md,
 * CASH-R71 to R77): counted by the app and read-only for everyone in a club with
 * a payment group, typed like Terminal in one without. Under it, what a counted
 * amount was made of, and what happens to it at the save.
 */
export function QrIncomeField({ field, value, entry, day, today, disabled, retrying, onChange, onRetry, onSelectDate }: {
  field: QrField;
  /** What is typed, while the field is typed. */
  value: string;
  entry: DailyCashEntry | null;
  day: OnlinePaymentsDay | null;
  /** The club's current business date. */
  today: string;
  disabled: boolean;
  retrying: boolean;
  onChange: (value: string) => void;
  /** Reads the payments again; absent for who may not read them. */
  onRetry?: () => void;
  /** Opens another date in the form, as the calendar does. */
  onSelectDate: (date: string) => void;
}) {
  const t = useTranslations('dailyCash.qr');
  const tCount = useTranslations('dailyCash.onlinePayments');
  const tDay = useTranslations('dailyCash.onlineDay');
  const tc = useTranslations('common');
  const locale = useLocale();
  const Icon = PAYMENT_METHOD_ICONS.qr;
  const isTyped = field.status === 'typed';
  const amount = field.status === 'preview' || field.status === 'counted' ? field.amount : null;
  // A saved amount says what it was made of then; before the save, what it would be made of now.
  const made = field.status === 'counted' && entry?.qr_services && entry.qr_counted_from && entry.qr_counted_until
    ? { services: entry.qr_services, from: entry.qr_counted_from, until: entry.qr_counted_until }
    : field.status === 'preview' && day?.range ? { services: day.services, ...day.range } : null;
  const late = field.status === 'counted' ? day?.qr?.late ?? null : null;
  // Nothing from any source: the bot most likely heard nothing. A single empty source is only shown as such.
  // Before the save that is worth a word only once the day has lasted; a saved 0 stays what the day has.
  const isNoneHeard = made !== null && late === null && addPaymentTotals(made.services).count === 0
    && (field.status === 'counted' || isSilenceSuspicious({ start: new Date(made.from), end: new Date(made.until) }, day !== null && day.date < today));
  const dayBefore = field.status === 'preview' && day?.waitingFor ? formatDateOnly(day.waitingFor, locale) : null;
  const money = (sum: number) => `${formatCurrency(sum)} ${tc('currency')}`;

  return (
    <Field
      htmlFor="daily-cash-qr_income"
      label={(
        <span className="inline-flex items-center gap-1.5">
          <Icon size={15} className="text-gray-400" aria-hidden="true" />
          {tc('paymentMethods.qr')}
        </span>
      )}
    >
      <CurrencyInput
        id="daily-cash-qr_income"
        // A counted amount cannot be typed over, but it is the day's figure and reads like one.
        className={cn('font-semibold', amount !== null && 'disabled:text-gray-900')}
        value={isTyped ? value : amount === null ? '' : formatCurrencyInput(amount)}
        disabled={!isTyped || disabled}
        placeholder={!isTyped && amount === null ? '—' : undefined}
        aria-describedby="daily-cash-qr-note"
        onValueChange={onChange}
        trailingAddon={tc('currency')}
      />
      <div id="daily-cash-qr-note" aria-live="polite" className="mt-2 space-y-0.5 text-xs leading-5 text-gray-500">
        {field.status !== 'off' && <p>{t(field.status === 'uncounted' ? 'notKnown' : field.status)}</p>}
        {field.status === 'unknown' && onRetry && <Button variant="outline" size="sm" loading={retrying} onClick={onRetry}>{t('retry')}</Button>}
        {made && (
          <>
            {made.services.map(({ name, count, total }) => (
              <p key={name} className="tabular-nums">
                {count > 0 ? tCount('service', { name, count, amount: money(total) }) : t('serviceNone', { name })}
              </p>
            ))}
            <p>{tDay('range', { from: formatClubDateTime(made.from, locale), until: formatClubDateTime(made.until, locale) })}</p>
          </>
        )}
        {isNoneHeard && <p className="font-medium text-warning-700">{t('noneHeard')}</p>}
        {late && <p className="text-warning-700">{t('late', { count: late.count, amount: money(late.total) })}</p>}
        {dayBefore && (
          <>
            <p className="text-warning-700">{t('dayBefore', { date: dayBefore })}</p>
            <Button variant="outline" size="sm" onClick={() => onSelectDate(day!.waitingFor!)}>{tCount('openDate', { date: dayBefore })}</Button>
          </>
        )}
      </div>
    </Field>
  );
}

/** A saved day whose payments could not be read: its income is without them until it is saved again. */
export function QrUncountedAlert({ isCollected, isLocked, saving }: { isCollected: boolean; isLocked: boolean; saving: boolean }) {
  const t = useTranslations('dailyCash.qr');
  const canCount = !isCollected && !isLocked;
  return (
    <InlineAlert
      variant="warning"
      className="mt-4"
      // It saves the entry as it is, and the database counts the day again with that.
      action={canCount && <Button type="submit" variant="outline" size="sm" loading={saving}>{t('countAgain')}</Button>}
    >
      {t(isCollected ? 'uncountedCollected' : canCount ? 'uncounted' : 'uncountedLocked')}
    </InlineAlert>
  );
}
