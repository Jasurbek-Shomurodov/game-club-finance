'use client';

import { ArrowRight, UserRoundPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge, Button, ButtonLink, DetailHero, DetailList, InlineAlert, Modal, Money, ProductImage, TextLink, type BadgeVariant } from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatCurrency, formatDateOnly, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { recordedProductName } from '@/lib/productNames';
import { closingStockHref, employeeSalaryHref } from '@/lib/detailLinks';
import type { ShortageChargeStatus } from '@/lib/calculations/shortageCharges';
import type { StockShortageChargePart } from '@/lib/supabase/shortageCharges';
import { writeOffKindVariant, writeOffUnitCost, type StockAdjustmentReportKind, type StockWriteOffEntry } from '@/lib/stockWriteOffs';

/** A write-off, or a correction (`sign` +1) that added units back. */
type AdjustmentDetails = Omit<StockWriteOffEntry, 'kind'> & { kind: StockAdjustmentReportKind; sign?: 1 | -1 };

/** Who answers for a shortage (migration 215): the owner's, on the Write-offs ledger. */
export interface WriteOffChargeDetails {
  status: ShortageChargeStatus | null;
  /** Each live charge's part on this row. */
  parts: StockShortageChargePart[];
  /** The same product found again on later days: the owner may reverse a charge. */
  foundLater: { date: string; quantity: number }[];
  /** Charges this row's units still to charge; absent when none are left. */
  onCharge?: () => void;
  /** Rows of this day with units still to charge. */
  dayCount: number;
  /** Charges every shortage of the day; absent when the day has no other row to charge. */
  onChargeDay?: () => void;
}

const STATUS_BADGE: Record<ShortageChargeStatus, BadgeVariant> = { not_charged: 'neutral', partly_charged: 'warning', charged: 'success' };

/** Long uz/ru labels wrap onto a second line instead of widening the sheet. */
const WRAP_LABEL = 'min-w-0 whitespace-normal py-2 text-center';

/**
 * One bar write-off's or correction's details, with a link to the closing
 * stock count it was recorded on. `showCost` false hides the money (non-owners).
 */
export function WriteOffDetailsModal({ entry, onClose, showCost = true, charge }: {
  entry: AdjustmentDetails | null;
  onClose: () => void;
  showCost?: boolean;
  charge?: WriteOffChargeDetails;
}) {
  const t = useTranslations('reports');
  const tw = useTranslations('writeOffs.charge');
  const tcs = useTranslations('closingStock');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const unitCost = entry ? writeOffUnitCost(entry) : null;
  const added = entry?.sign === 1;
  // An ingredient may be counted in grams or millilitres (263); everything else in pieces.
  const measure = entry?.unit && entry.unit !== 'pcs' ? tc(`productUnits.${entry.unit}`) : null;
  const amountText = (count: number, pieces: string) => (measure ? `${formatNumber(count)} ${measure}` : pieces);
  const quantityText = entry ? `${added ? '+' : ''}${amountText(entry.quantity, t('writeOffsUnits', { count: formatNumber(entry.quantity) }))}` : '';
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  // Only the owner gets `charge`; the money stays hidden from everyone else.
  const charges = showCost ? charge : undefined;
  const foundUnits = charges?.foundLater.reduce((sum, row) => sum + row.quantity, 0) ?? 0;

  return (
    <Modal open={Boolean(entry)} onClose={onClose} title={added ? t('correctionDetails') : t('writeOffDetails')}>
      {entry && (
        // `min-w-0` and wrapping labels keep every line inside the sheet: a
        // nowrap button row wider than the sheet scrolled the body sideways.
        <div className="min-w-0 space-y-5">
          <div className="flex items-start gap-3">
            <ProductImage name={entry.productName} category={entry.productCategory} size="lg" />
            <DetailHero
              className="flex-1"
              badge={(
                <>
                  <Badge variant={writeOffKindVariant(added ? 'correction' : entry.kind)}>{tcs(`writeOffKinds.${added ? 'correction' : entry.kind}`)}</Badge>
                  {charges?.status && (
                    <Badge variant={STATUS_BADGE[charges.status]} aria-label={`${tw('statusLabel')}: ${tw(`status.${charges.status}`)}`}>
                      {tw(`status.${charges.status}`)}
                    </Badge>
                  )}
                </>
              )}
              title={recordedProductName(entry, locale) || tcs('unknownProduct')}
              subtitle={formatDateOnly(entry.date, locale)}
              tone={added ? 'success' : 'danger'}
              amount={showCost
                ? <Money amount={entry.cost} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />
                : quantityText}
            />
          </div>
          <DetailList
            stack
            items={[
              { label: t('writeOffsQuantity'), value: quantityText },
              showCost && {
                label: t('writeOffsUnitCost'),
                value: unitCost === null ? '—' : `${formatUnitCurrency(unitCost)} ${tc('currency')}`,
              },
              { label: t('writeOffsNote'), value: entry.note || '—' },
            ]}
          />
          {charges && charges.parts.length > 0 && (
            <section className="space-y-2" aria-label={tw('chargedTo')}>
              <h3 className="text-sm font-semibold text-gray-900">{tw('chargedTo')}</h3>
              <DetailList
                stack
                items={charges.parts.map((part) => ({
                  key: part.chargeId,
                  label: <TextLink href={employeeSalaryHref(part.employeeId)}>{part.employeeName || '—'}</TextLink>,
                  value: tw('partValue', {
                    amount: money(part.amount),
                    units: amountText(part.units, tw('units', { count: formatNumber(part.units) })),
                    basis: tw(`basisShort.${part.basis}`),
                  }),
                }))}
              />
            </section>
          )}
          {charges && foundUnits > 0 && (
            <InlineAlert variant="info">
              {tw('foundLater', {
                units: amountText(foundUnits, tw('units', { count: formatNumber(foundUnits) })),
                dates: charges.foundLater.map((row) => formatDateOnly(row.date, locale)).join(', '),
              })}
            </InlineAlert>
          )}
          <div className="flex flex-col gap-2 border-t border-gray-100 pt-5">
            {charges?.onCharge && (
              <Button variant="primary" fullWidth className={WRAP_LABEL} icon={<UserRoundPlus size={15} aria-hidden="true" />} onClick={charges.onCharge}>
                {tw('action')}
              </Button>
            )}
            {charges?.onChargeDay && (
              <Button variant="secondary" fullWidth className={WRAP_LABEL} onClick={charges.onChargeDay}>
                {tw('actionDay', { count: charges.dayCount })}
              </Button>
            )}
            <ButtonLink
              href={closingStockHref(entry.date)}
              variant={charges?.onCharge || charges?.onChargeDay ? 'ghost' : 'secondary'}
              className={`w-full ${WRAP_LABEL}`}
              iconRight={<ArrowRight size={15} aria-hidden="true" />}
            >
              {t('writeOffsOpenDay')}
            </ButtonLink>
          </div>
        </div>
      )}
    </Modal>
  );
}
