'use client';

import { useTranslations } from 'next-intl';
import { ProductNameCell } from '@/components/bar/ProductNameCell';
import { Badge, Card, CardHeader, DataTable, EmptyState, SectionHeading, type DataTableColumn } from '@/components/PresentationFoundation';
import { FlaskConical } from 'lucide-react';
import { normalizeStockCount, type ClosingStockRowData } from '@/lib/closingStock';
import { formatCurrency, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { rowStockAdjustment, writeOffKindVariant } from '@/lib/stockWriteOffs';

/**
 * The sheet's ingredients (migration 263): what the day's made-to-order sales
 * used of each and what is left. Read only: the figures follow the sales
 * entered above, and a count that differs is a write-off or a correction.
 */
export function ClosingStockIngredients({ rows, busy, isOwner, onOpenProduct }: {
  /** Ingredient rows in view (the page's search and category apply here too). */
  rows: ClosingStockRowData[];
  busy: boolean;
  /** Write-off badges are the owner's, as on the products above (CLS-R10). */
  isOwner: boolean;
  onOpenProduct: (productId: string) => void;
}) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const amount = (row: ClosingStockRowData, value: number) => (
    <span className="tabular-nums">
      {formatNumber(value)} <span className="text-xs text-gray-500">{tc(`productUnits.${row.product.unit ?? 'pcs'}`)}</span>
    </span>
  );
  const columns: DataTableColumn<ClosingStockRowData>[] = [
    {
      key: 'name',
      header: t('ingredients.name'),
      className: 'min-w-[200px]',
      render: (row) => {
        const adjustment = isOwner ? rowStockAdjustment(row) : null;
        return (
          <span className="flex flex-wrap items-center gap-2">
            <ProductNameCell name={row.product.name} names={row.product} category={row.product.category} />
            {adjustment && (
              <Badge variant={writeOffKindVariant(adjustment.kind)} size="sm" title={adjustment.note || undefined}>
                {t(`writeOffKinds.${adjustment.kind}`)} {adjustment.sign === 1 ? '+' : '−'}{formatNumber(adjustment.quantity)}
              </Badge>
            )}
          </span>
        );
      },
    },
    { key: 'opening', header: t('facts.opening'), align: 'right', className: 'whitespace-nowrap', render: (row) => amount(row, normalizeStockCount(row.previousStock)) },
    { key: 'added', header: t('facts.added'), align: 'right', className: 'whitespace-nowrap', render: (row) => amount(row, normalizeStockCount(row.addedToday)) },
    { key: 'used', header: t('ingredients.used'), align: 'right', className: 'whitespace-nowrap', render: (row) => amount(row, row.recipeUsed ?? 0) },
    { key: 'left', header: t('unitsLeft'), align: 'right', className: 'whitespace-nowrap', cellClassName: 'font-semibold text-gray-900', render: (row) => amount(row, normalizeStockCount(row.closingStock)) },
    { key: 'cost', header: `${t('costBasis')} (${tc('currency')})`, align: 'right', className: 'whitespace-nowrap', render: (row) => <span className="tabular-nums">{formatUnitCurrency(row.product.cost_price)}</span> },
    { key: 'value', header: `${t('stockValue')} (${tc('currency')})`, align: 'right', className: 'whitespace-nowrap', render: (row) => <span className="tabular-nums">{formatCurrency(normalizeStockCount(row.closingStock) * row.product.cost_price)}</span> },
  ];

  return (
    <Card as="section" padding="none" className="overflow-hidden">
      <CardHeader>
        <SectionHeading size="lg" title={t('ingredients.title')} description={t('ingredients.hint')} />
      </CardHeader>
      <DataTable
        bare
        mobileCards
        label={t('ingredients.title')}
        columns={columns}
        data={rows}
        keyExtractor={(row) => row.product.id}
        onRowClick={(row) => onOpenProduct(row.product.id)}
        busy={busy}
        minWidth={820}
        emptyState={<EmptyState compact icon={FlaskConical} title={t('ingredients.noMatch')} />}
      />
    </Card>
  );
}
