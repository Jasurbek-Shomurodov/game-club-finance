'use client';

import { useTranslations } from 'next-intl';
import { Badge, Button, CurrencyInput, Field, InlineAlert } from '@/components/PresentationFoundation';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { formatCurrencyInput } from '@/lib/formatters';
import { terminalFieldAmount, terminalPhotoCaption, type TerminalField } from '@/lib/terminalField';
import { cn } from '@/lib/utils';

/**
 * Terminal of a day whose amount comes from the approved report photos
 * (docs/plans/terminal-report-photos.md, CASH-R79 to R81): closed for typing for
 * everyone, the owner too, with where the amount comes from under it. A day
 * saved without an approved report shows 0 and says why.
 */
export function TerminalReportField({ field, date, withoutQr, retrying, onRetry }: {
  field: TerminalField;
  date: string;
  /** The day has a QR field, so Terminal is without those payments. */
  withoutQr: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('dailyCash.terminalReport');
  const tQr = useTranslations('dailyCash.qr');
  const td = useTranslations('dailyCash');
  const tc = useTranslations('common');
  const Icon = PAYMENT_METHOD_ICONS.terminal;
  const amount = terminalFieldAmount(field, 0);

  function note() {
    switch (field.status) {
      case 'checking': return <p>{t('checking')}</p>;
      case 'unknown': return <p>{t('unknown')}</p>;
      case 'preview': return field.amount === null
        ? <p className="text-warning-700">{t('previewNone', { caption: terminalPhotoCaption(date) })}</p>
        : <p>{t('preview', { count: field.photos })}</p>;
      case 'report': return <p>{t('fromReports')}</p>;
      case 'maintenance': return <p>{t('byMaintenance')}</p>;
      default: return null;
    }
  }

  return (
    <Field
      htmlFor="daily-cash-terminal_income"
      label={(
        <span className="inline-flex items-center gap-1.5">
          <Icon size={15} className="text-gray-400" aria-hidden="true" />
          {td('terminal')}
        </span>
      )}
    >
      <CurrencyInput
        id="daily-cash-terminal_income"
        // It cannot be typed over, but it is the day's figure and reads like one.
        className={cn('font-semibold', amount !== null && 'disabled:text-gray-900')}
        value={amount === null ? '' : formatCurrencyInput(amount)}
        disabled
        placeholder={amount === null ? '—' : undefined}
        aria-describedby="daily-cash-terminal-note"
        onValueChange={() => undefined}
        trailingAddon={tc('currency')}
      />
      <div id="daily-cash-terminal-note" aria-live="polite" className="mt-2 space-y-1 text-xs leading-5 text-gray-500">
        {field.status === 'missing' && <Badge variant="warning" size="sm">{t('missing')}</Badge>}
        {note()}
        {field.status === 'unknown' && <Button variant="outline" size="sm" loading={retrying} onClick={onRetry}>{t('retry')}</Button>}
        {withoutQr && <p>{tQr('terminalWithout')}</p>}
      </div>
    </Field>
  );
}

/** A day saved without an approved report: it counts as 0, and what to send to fill it, also once it is closed (275). */
export function TerminalMissingAlert({ date, isCollected }: { date: string; isCollected: boolean }) {
  const t = useTranslations('dailyCash.terminalReport');
  return (
    <InlineAlert variant="warning" className="mt-4">
      {t(isCollected ? 'missingCollected' : 'missingAlert', { caption: terminalPhotoCaption(date) })}
    </InlineAlert>
  );
}
