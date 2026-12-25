'use client';

import { useTranslations } from 'next-intl';
import { toneClasses } from '@/components/PresentationFoundation';
import { formatCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';

/** "short by 1 079 586 UZS": how much more was spent than the bar till had (`barTillShortfall`), in red; the amount never breaks. */
export function TillShort({ amount, className }: { amount: number; className?: string }) {
  const t = useTranslations('bar');
  const tc = useTranslations('common');
  return (
    <span className={cn('tabular-nums', toneClasses.danger.text, className)}>
      {t.rich('tillShort', {
        amount: `${formatCurrency(amount)} ${tc('currency')}`,
        nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
      })}
    </span>
  );
}
