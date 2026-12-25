'use client';

import { Calculator } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Modal } from '@/components/PresentationFoundation';
import { formatCurrency, formatDateTime } from '@/lib/formatters';
import type { CountRefused, NotCounted, NothingCounted } from '@/lib/onlinePaymentsCount';
import type { OnlinePaymentsCountState } from './useOnlinePaymentsCount';

const REASONS: Record<(NothingCounted | CountRefused)['status'], { key: string; failed?: boolean }> = {
  no_payments: { key: 'noPayments' },
  no_group: { key: 'noGroup' },
  signed_out: { key: 'signedOut', failed: true },
  locked: { key: 'locked', failed: true },
  failed: { key: 'failed', failed: true },
};

/**
 * Under the Terminal field: the button that counts the day's online payments
 * into it, and what the count was made of. For checking only; nothing here is
 * saved before Save Entry (CASH-R54 to CASH-R59).
 */
export function OnlinePaymentsCount({ payments, disabled }: { payments: OnlinePaymentsCountState; disabled: boolean }) {
  const t = useTranslations('dailyCash.onlinePayments');
  const tc = useTranslations('common');
  const locale = useLocale();
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const { current, counting, nothing } = payments;
  const shown: NotCounted | null = nothing && 'flags' in nothing ? nothing : current;

  return (
    <div className="mt-2 space-y-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        loading={counting}
        loadingLabel={t('counting')}
        aria-label={t('countLabel')}
        icon={<Calculator size={15} aria-hidden="true" />}
        onClick={() => void payments.count()}
      >
        {t('count')}
      </Button>
      <div aria-live="polite" className="space-y-0.5 text-xs leading-5 text-gray-500 empty:hidden">
        {nothing && (
          <p className={REASONS[nothing.status].failed ? 'font-medium text-danger-600' : 'text-gray-700'}>
            {t(REASONS[nothing.status].key)}
          </p>
        )}
        {current && (
          <>
            {current.services.map(({ name, count, total }) => (
              <p key={name} className="tabular-nums">
                {count > 0 ? t('service', { name, count, amount: money(total) }) : t('serviceNoData', { name })}
              </p>
            ))}
            <p>{t('countedRange', { from: formatDateTime(current.countedFrom, locale), until: formatDateTime(current.countedUntil, locale) })}</p>
          </>
        )}
        {shown && shown.flags > 0 && <p className="text-warning-700">{t('flags', { count: shown.flags })}</p>}
        {shown?.unapproved.map(({ name, total }) => (
          <p key={name} className="text-warning-700">{t('unapproved', { name, amount: money(total) })}</p>
        ))}
      </div>
    </div>
  );
}

/** Terminal already holds another amount: Replace, Add to it, or Cancel, each with the amount it gives. */
export function OnlinePaymentsQuestion({ payments, terminal }: { payments: OnlinePaymentsCountState; terminal: number }) {
  const t = useTranslations('dailyCash.onlinePayments');
  const tc = useTranslations('common');
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const { question } = payments;

  return (
    <Modal
      open={question !== null}
      onClose={payments.cancel}
      size="sm"
      title={t('questionTitle', { amount: money(terminal) })}
      description={question && t(question.choice.add === null ? 'questionUnknown' : 'questionDescription', { total: money(question.count.total) })}
    >
      {question && (
        <div className="flex flex-col gap-2">
          <Button fullWidth onClick={() => payments.accept(question.count, question.choice.replace)}>
            {t('replace', { amount: money(question.choice.replace) })}
          </Button>
          {question.choice.add !== null && (
            <Button variant="outline" fullWidth onClick={() => payments.accept(question.count, question.choice.add!)}>
              {t('add', { amount: money(question.choice.add) })}
            </Button>
          )}
          <Button variant="ghost" fullWidth onClick={payments.cancel}>{tc('cancel')}</Button>
        </div>
      )}
    </Modal>
  );
}
