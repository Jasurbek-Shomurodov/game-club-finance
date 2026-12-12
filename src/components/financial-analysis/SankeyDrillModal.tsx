'use client';

import { useMemo } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, ButtonLink, Modal } from '@/components/PresentationFoundation';
import { ChartEmpty } from '@/components/dashboard/ChartCard';
import type { AnalysisLedgers } from '@/lib/calculations/financialAnalysis';
import {
  buildDrillSankey,
  drillFlowTone,
  drillDetailsHref,
  drillExpenseRows,
  drillPaymentGroups,
  paymentTarget,
  type DrillNode,
  type DrillTarget,
} from '@/lib/calculations/sankeyDrill';
import { SankeyFlowChart } from './SankeyFlowChart';
import { PaymentDetails } from './PaymentDetails';
import { PaymentGroupList } from './PaymentGroupList';
import { PaymentList } from './PaymentList';

export interface SankeyDrillModalProps {
  open: boolean;
  onClose: () => void;
  /** Drill-downs opened so far, the shown one last; Back drops the last. */
  trail: DrillTarget[];
  onTrailChange: (trail: DrillTarget[]) => void;
  ledgers: AnalysisLedgers;
  /** The period shown; the details link opens its page filtered to it. */
  range: { from: string; to: string };
  titleFor: (target: DrillTarget) => string;
  labelFor: (key: string) => string;
  /** A node's colour; `debtsShown` when the same Sankey also draws new debts (their wine is then not reused). */
  colorFor: (key: string, index: number, debtsShown: boolean) => string;
  periodLabel: string;
  locale: string;
  currency: string;
  /** Whether the member may open a page; the Details link is left out for one they may not (DASH-R40, FA-R30). */
  canOpen?: (path: string) => boolean;
}

/**
 * The Sankey behind a tapped node of the money flow, in a dialog over the page.
 * A node or flow in it that leads further opens its own Sankey in the same
 * dialog; Back returns to the one before. A category lists its payments below
 * grouped by what they were for; a group opens its payments day by day, and a
 * payment, in the list or the chart, opens its details in the same way.
 */
export function SankeyDrillModal({
  open,
  onClose,
  trail,
  onTrailChange,
  ledgers,
  range,
  titleFor,
  labelFor,
  colorFor,
  periodLabel,
  locale,
  currency,
  canOpen,
}: SankeyDrillModalProps) {
  const t = useTranslations('financialAnalysis');
  const tc = useTranslations('common');
  const td = useTranslations('dashboard');
  const current = trail.at(-1);
  const sankey = useMemo(() => (current ? buildDrillSankey(current, ledgers) : null), [current, ledgers]);
  const groups = useMemo(
    () => (current?.kind === 'category' ? drillPaymentGroups(current, ledgers.expenseRows) : null),
    [current, ledgers.expenseRows],
  );
  const payments = useMemo(
    () => (current?.kind === 'category' && !groups ? drillExpenseRows(current, ledgers.expenseRows) : null),
    [current, groups, ledgers.expenseRows],
  );

  const detailsTarget = current ? drillDetailsHref(current, range) : null;
  const detailsHref = detailsTarget && (!canOpen || canOpen(detailsTarget.split('?')[0])) ? detailsTarget : null;

  const nodes = (list: DrillNode[] | undefined) => new Map((list ?? []).map((node, index) => [node.key, { node, index }]));
  const sources = nodes(sankey?.sources);
  const targets = nodes(sankey?.targets);
  const go = (node: DrillNode | undefined) => {
    if (node?.open) onTrailChange([...trail, node.open]);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="sm:max-w-4xl"
      title={current ? titleFor(current) : null}
      description={periodLabel}
    >
      {current && sankey && (
        <div className="space-y-5">
          <div className="-mx-2 flex items-center justify-between gap-2">
            {trail.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={<ArrowLeft size={16} aria-hidden="true" />}
                onClick={() => onTrailChange(trail.slice(0, -1))}
              >
                {tc('back')}
              </Button>
            ) : <span />}
            {/* Opens the page behind this flow with its period and category filters applied, when the member may open it. */}
            {detailsHref ? (
              <ButtonLink
                href={detailsHref}
                variant="secondary"
                size="sm"
                iconRight={<ArrowRight size={15} aria-hidden="true" />}
              >
                {td('details')}
              </ButtonLink>
            ) : <span />}
          </div>
          {current.kind === 'payment' ? (
            <PaymentDetails
              row={ledgers.expenseRows.find((row) => row.id === current.id)}
              labelFor={labelFor}
              locale={locale}
              currency={currency}
            />
          ) : sankey.total > 0 ? (
            <SankeyFlowChart
              // A new drill-down draws afresh rather than keeping the last one's hover.
              key={trail.length}
              sankey={sankey}
              hubLabel={titleFor(current)}
              sourceLabel={labelFor}
              targetLabel={labelFor}
              sourceColor={(key) => colorFor(key, sources.get(key)?.index ?? 0, sources.has('debts') || targets.has('debts'))}
              targetColor={(key) => colorFor(key, targets.get(key)?.index ?? 0, sources.has('debts') || targets.has('debts'))}
              locale={locale}
              currency={currency}
              onSourceClick={(key) => go(sources.get(key)?.node)}
              isSourceClickable={(key) => Boolean(sources.get(key)?.node.open)}
              onTargetClick={(key) => go(targets.get(key)?.node)}
              isTargetClickable={(key) => Boolean(targets.get(key)?.node.open)}
              openLabel={(name) => t('openFlow', { name })}
              flowTone={drillFlowTone}
            />
          ) : (
            <ChartEmpty title={t('empty')} />
          )}
          {groups && (
            <section>
              <h3 className="mb-1 text-sm font-semibold text-gray-950">{t('drawerPayments')}</h3>
              <PaymentGroupList groups={groups} locale={locale} currency={currency} onOpen={(group) => onTrailChange([...trail, group.open])} />
            </section>
          )}
          {payments && (
            <section>
              <h3 className="mb-1 text-sm font-semibold text-gray-950">{t('drawerPayments')}</h3>
              <PaymentList
                rows={payments}
                showCategory={current.kind === 'category' && Boolean(current.named)}
                labelFor={labelFor}
                locale={locale}
                currency={currency}
                onOpen={(row) => onTrailChange([...trail, paymentTarget(row)])}
              />
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

