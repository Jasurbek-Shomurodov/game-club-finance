'use client';

import { Banknote } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { TillShort } from '@/components/bar/TillShort';
import { MetricCard, Money, toneForAmount } from '@/components/PresentationFoundation';
import { barMoneyNowFigures } from '@/lib/calculations/barTillBreakdown';
import { capitalizeFirst } from '@/lib/formatters';
import type { BarMoneyNow } from '@/lib/usecases/bar';

export interface BarMoneyNowCardProps {
  loading: boolean;
  /** The bar's cash today (`readMoneyWhereabouts`), whatever period is picked; null when it is unknown or the club has no bar activity. */
  now: BarMoneyNow | null;
  /** The picked period as every screen names it (`formatPeriodName`), its bar left and its bar money details: the card while `now` is null. */
  periodLabel: string;
  periodLeft: number;
  periodHref: string;
  /** Opens what the figure is made of (`BarTillBreakdownModal`). */
  onOpen: () => void;
}

/**
 * Reports' "Bar money now" (REP-R96, docs/plans/bar-money-now-card.md): the
 * bar's cash today, what the collector holds plus what is in the till, with
 * both under the figure so it adds up as shown. A till that more was spent
 * from than it had says how much is missing, never a bare 0. While the
 * shortfall is unknown the card is the till alone ("In the bar till now"),
 * since a total could be wrong; while the till is unknown it is the period's
 * own "Bar left for {period}".
 */
export function BarMoneyNowCard({ loading, now, periodLabel, periodLeft, periodHref, onOpen }: BarMoneyNowCardProps) {
  const t = useTranslations('bar');
  const locale = useLocale();
  const amount = (value: number) => <Money amount={value} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />;
  const figures = now && barMoneyNowFigures(now);

  if (!now && !loading) {
    return (
      <MetricCard
        href={periodHref}
        label={capitalizeFirst(t('leftForPeriod', { period: periodLabel }), locale)}
        value={amount(periodLeft)}
        icon={Banknote}
        tone={toneForAmount(periodLeft, 'default')}
      />
    );
  }
  return (
    <MetricCard
      loading={loading}
      helperLines={2}
      onClick={now && !loading ? onOpen : undefined}
      label={now && !figures ? t('tillNow') : t('moneyNow')}
      value={amount(figures ? figures.total : now?.till ?? 0)}
      icon={Banknote}
      tone={toneForAmount(figures?.total ?? 0, 'default')}
      helper={now && (
        <>
          <span className="block">{t('moneyNowCollected')}: <Money amount={now.collected} /></span>
          {figures && (
            <span className="block">
              {t('moneyNowTill')}: {figures.shortfall > 0
                ? <><TillShort amount={figures.shortfall} /> ({t('tillShortReason')})</>
                : <Money amount={figures.till} />}
            </span>
          )}
        </>
      )}
    />
  );
}
