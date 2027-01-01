'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PackageMinus, PackagePlus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Field,
  IconButton,
  InlineAlert,
  Modal,
  Money,
  ProductImage,
  SegmentedControl,
  Select,
  Stepper,
  Textarea,
  useConfirm,
} from '@/components/PresentationFoundation';
import { formatDateOnly, formatNumber } from '@/lib/formatters';
import { productDisplayName } from '@/lib/productNames';
import { isIngredientRow, isWholeNumberInput, type ClosingStockRowData } from '@/lib/closingStock';
import { fetchDayBeforeCounts } from '@/lib/repositories/inventory';
import {
  currentRowStock,
  hasSavedSales,
  isWriteOffAddition,
  maxWriteOffQuantity,
  rowStockAdjustment,
  savedRowSales,
  stockCountOutcome,
  unsavedDayBefore,
  writeOffKindVariant,
  type DayBeforeCounts,
  type StockAdjustmentKind,
  type StockWriteOffInput,
} from '@/lib/stockWriteOffs';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery } from '@/lib/useClubQuery';

/** What is entered: how many units there are, or how many were thrown away. Nobody picks "missing" or "extra". */
const ENTRY_MODES = ['count', 'expired'] as const;
type EntryMode = (typeof ENTRY_MODES)[number];

/** How what a count found is told: on its own, and together with sales that were not entered yet. */
const COUNT_COPY = {
  plain: {
    line: { shortage: 'countMissing', correction: 'countExtra', matches: 'countMatches' },
    save: { shortage: 'countSaveMissing', correction: 'countSaveExtra', matches: 'countSaveMatches' },
  },
  sales: {
    line: { shortage: 'countSoldMissing', correction: 'countSoldExtra', matches: 'countSoldMatches' },
    save: { shortage: 'countSaveSoldMissing', correction: 'countSaveSoldExtra', matches: 'countSaveSold' },
  },
} as const;

interface StockWriteOffModalProps {
  open: boolean;
  clubId: string | null;
  /** The day the record is for, and the club's open business day. */
  date: string;
  today: string;
  /** Tracked, writable rows of the selected day. */
  rows: ClosingStockRowData[];
  saving: boolean;
  /**
   * Owners may reduce, remove or switch a recorded write-off; other members
   * can only record one or add to it (migration 164).
   */
  canChangeRecorded: boolean;
  /** Cost and loss amounts are shown to owners only. */
  showCost: boolean;
  /** A count is saved with the day's sales (migration 274). Off, unsaved sales are warned about instead. */
  countsSales: boolean;
  onClose: () => void;
  /** Resolves to an error message to show in the dialog, or `null` on success. */
  onSave: (writeOff: StockWriteOffInput) => Promise<string | null>;
}

/**
 * Records what was counted on the shelf on the selected day, which the app
 * turns into a shortage (kamomad) or a correction, or the units that spoiled
 * (eskirgan). On the open day a count goes with what was sold up to it, so units
 * sold and not entered yet do not look missing and come off stock once.
 */
export function StockWriteOffModal({ open, clubId, date, today, rows, saving, canChangeRecorded, showCost, countsSales, onClose, onSave }: StockWriteOffModalProps) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [productId, setProductId] = useState('');
  const [mode, setMode] = useState<EntryMode>('count');
  const [quantity, setQuantity] = useState('');
  /** The day's sold number as typed; null while it is the saved one. */
  const [typedSales, setTypedSales] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { confirm, confirmDialog } = useConfirm();

  // Only the open day: sales of the day before that are entered later come off today's count too.
  // A failed read only drops the warning.
  const loadDayBefore = useCallback(
    () => fetchDayBeforeCounts(createClient(), clubId ?? '', date),
    [clubId, date],
  );
  const { data: dayBefore } = useClubQuery<DayBeforeCounts | null>(open && clubId && date === today ? loadDayBefore : null, null);
  const unsavedDay = unsavedDayBefore(dayBefore, rows.length);

  const rowsById = useMemo(() => new Map(rows.map((row) => [row.product.id, row])), [rows]);
  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => productDisplayName(a.product, locale).localeCompare(productDisplayName(b.product, locale))),
    [locale, rows],
  );
  const recorded = useMemo(() => sortedRows.flatMap((row) => {
    const writeOff = rowStockAdjustment(row);
    return writeOff ? [{ row, writeOff }] : [];
  }), [sortedRows]);

  useEffect(() => {
    if (!open) return;
    setProductId('');
    setMode('count');
    setQuantity('');
    setTypedSales(null);
    setNote('');
    setError('');
  }, [open]);

  const selectedRow = rowsById.get(productId) ?? null;
  const existing = selectedRow ? rowStockAdjustment(selectedRow) : null;
  const available = selectedRow ? maxWriteOffQuantity(selectedRow) : 0;
  const quantityValue = Number(quantity || 0);
  const unitLabel = (row: ClosingStockRowData | null) => tc(`productUnits.${row?.product.unit ?? 'pcs'}`);
  /** What a count is compared with, and what can be thrown away: two numbers once the row carries a record. */
  const stockLabel = (row: ClosingStockRowData) => t('countStockNow', { count: formatNumber(currentRowStock(row)), unit: unitLabel(row) });
  const leftLabel = (row: ClosingStockRowData) => t('bulkAvailable', { count: formatNumber(maxWriteOffQuantity(row)), unit: unitLabel(row) });

  const recordedCount = existing?.kind === 'shortage' || existing?.kind === 'correction' ? existing : null;
  const exceeds = selectedRow !== null && mode === 'expired' && quantityValue > available;
  // One row holds one adjustment: a count cannot join an expired or free-text one (migration 269).
  const countRefused = mode === 'count' && existing !== null && !recordedCount;

  // What was sold up to the count is asked for on the open day, except of an ingredient: tech cards work its use out.
  const asksSales = countsSales && mode === 'count' && date === today && selectedRow !== null && !countRefused && !isIngredientRow(selectedRow);
  const savedSales = selectedRow ? savedRowSales(selectedRow) : 0;
  // Nothing saved yet is not 0 sold: somebody has to say so.
  const sales = typedSales ?? (savedSales > 0 ? String(savedSales) : '');
  const salesValue = Number(sales || 0);
  const salesBelowSaved = asksSales && sales !== '' && salesValue < savedSales;

  // An empty count or sold number is not 0: nothing is worked out until both are entered.
  const outcome = selectedRow && mode === 'count' && quantity !== '' && (!asksSales || (sales !== '' && !salesBelowSaved))
    ? stockCountOutcome(selectedRow, quantityValue, asksSales ? salesValue : undefined) : null;
  const newSales = outcome?.newSales ?? 0;
  // The count matches: what is recorded stays, and its note may still be changed.
  const savesNote = outcome !== null && recordedCount !== null && note.trim() !== recordedCount.note;
  const savesNoteOnly = savesNote && !outcome.kind && newSales === 0;
  /** What saving would leave recorded for the day; quantity 0 removes or leaves no record, null saves nothing. */
  const entry: { kind: StockAdjustmentKind; quantity: number } | null = mode === 'expired'
    ? (quantityValue > 0 ? { kind: 'expired', quantity: quantityValue } : null)
    : outcome && (outcome.kind || newSales > 0 || savesNote) ? outcome.total : null;
  // A member who cannot change a recorded write-off may only add to it.
  const ownerOnlyChange = entry !== null && existing !== null && !canChangeRecorded && !isWriteOffAddition(existing, entry);
  const canSave = selectedRow !== null && entry !== null && !exceeds && !countRefused && !ownerOnlyChange;
  const fieldError = !selectedRow ? undefined
    : exceeds ? t('writeOffExceedsStock', { product: productDisplayName(selectedRow.product, locale), unit: unitLabel(selectedRow), available: formatNumber(available) })
      : countRefused ? t('countHasWriteOff', { product: productDisplayName(selectedRow.product, locale) })
        : ownerOnlyChange && existing ? t('writeOffOwnerOnlyChange', { quantity: formatNumber(existing.quantity), unit: unitLabel(selectedRow) })
          : undefined;
  const quantityLabel = t(mode === 'count' ? 'countQuantity' : 'writeOffQuantity', { unit: unitLabel(selectedRow) });
  const salesLabel = t('countSoldToday', { unit: unitLabel(selectedRow) });
  const lostUnits = outcome ? outcome.newlyMissing : mode === 'expired' ? quantityValue : 0;

  // Sales entered after the count come off it, and until then look like missing units (WO-R47).
  // Where the sales are entered with the count there is nothing to warn about.
  const todayWarning = mode === 'count' && date === today && selectedRow && !countRefused && !asksSales && !hasSavedSales(selectedRow)
    ? t('countTodayUnsaved') : null;
  const salesWarning = mode !== 'count' ? '' : [
    unsavedDay && t('countDayBeforeUnsaved', { date: formatDateOnly(unsavedDay, locale) }),
    todayWarning,
  ].filter(Boolean).join(' ');

  const outcomeValues = outcome && {
    expected: formatNumber(outcome.expected), counted: formatNumber(quantityValue), quantity: formatNumber(outcome.quantity),
    sold: formatNumber(newSales), left: formatNumber(outcome.left), saved: savedSales,
  };
  // More was sold than the app had: a delivery that is not entered yet would be added on top of the correction.
  const checkDelivery = outcome && outcome.left < 0 ? t('countCheckDelivery') : null;
  const found = outcome?.kind ?? 'matches';
  const copy = newSales > 0 ? COUNT_COPY.sales : COUNT_COPY.plain;
  const outcomeLine = !outcomeValues ? null
    : checkDelivery ? `${t('countSoldOver', outcomeValues)} ${checkDelivery}` : t(copy.line[found], outcomeValues);
  const saveLabel = mode === 'expired' ? (existing ? t('writeOffUpdate') : t('writeOffSave'))
    : !outcomeValues ? t('countSave')
      : savesNoteOnly ? t('countSaveNote') : t(copy.save[found], outcomeValues);
  // A note belongs to a shortage or a correction; sales alone have no place for it.
  const noteHint = newSales > 0 && entry?.quantity === 0 && note.trim() ? t('countNoteNotKept') : undefined;

  // A reload behind the dialog can bring a record saved elsewhere to the chosen product. The
  // entry then goes to where that record is changed: a member who is not the owner cannot switch.
  const recordedKind = existing?.kind ?? null;
  const [known, setKnown] = useState<{ productId: string; kind: typeof recordedKind }>({ productId: '', kind: null });
  if (known.productId !== productId || known.kind !== recordedKind) {
    setKnown({ productId, kind: recordedKind });
    if (known.productId === productId && existing) {
      if (recordedKind === 'expired' && mode === 'count') {
        setMode('expired');
        setQuantity(String(existing.quantity));
        setNote(existing.note);
      } else if (recordedCount && mode === 'expired' && !canChangeRecorded) {
        setMode('count');
        setQuantity('');
        setNote(existing.note);
      }
    }
  }

  function selectProduct(value: string) {
    setProductId(value);
    setError('');
    const row = rowsById.get(value);
    const current = row ? rowStockAdjustment(row) : null;
    // Expired units already recorded today are edited from their number. A count always starts
    // empty: the recorded difference is not a count.
    setMode(current?.kind === 'expired' ? 'expired' : 'count');
    setTypedSales(null);
    setQuantity(current?.kind === 'expired' ? String(current.quantity) : '');
    setNote(current?.note ?? '');
  }

  function changeMode(next: EntryMode) {
    setError('');
    setMode(next);
    setTypedSales(null);
    setQuantity(next === 'expired' && existing?.kind === 'expired' ? String(existing.quantity) : '');
  }

  function updateQuantity(value: string) {
    if (!isWholeNumberInput(value)) return;
    setError('');
    setQuantity(value);
  }

  function updateSales(value: string) {
    if (!isWholeNumberInput(value)) return;
    setError('');
    setTypedSales(value);
  }

  async function submit(input: StockWriteOffInput) {
    setError('');
    const saveError = await onSave(input);
    if (saveError) {
      setError(saveError);
      return false;
    }
    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The button is disabled then and the field says why.
    if (!canSave || !selectedRow || !entry) return;
    // What is saved is what was on screen, whatever loads behind the question.
    const input: StockWriteOffInput = {
      productId, ...entry, note, ...(outcome ? {
        count: { counted: quantityValue, expected: outcome.expected, ...(asksSales ? { sold: { total: salesValue, shown: savedSales } } : {}) },
      } : {}),
    };
    if (!outcome || (!outcome.kind && newSales === 0)) {
      if (await submit(input)) onClose();
      return;
    }
    const unit = unitLabel(selectedRow);
    const amount = { quantity: formatNumber(outcome.quantity), sold: formatNumber(newSales), unit };
    const confirmed = await confirm({
      title: newSales > 0
        ? t(!outcome.kind ? 'countConfirmSold' : outcome.kind === 'shortage' ? 'countConfirmSoldMissing' : 'countConfirmSoldExtra', amount)
        : t(outcome.kind === 'shortage' ? 'countConfirmMissing' : 'countConfirmExtra', amount),
      description: [
        t(newSales > 0 ? 'countConfirmSoldBody' : 'countConfirmBody', {
          product: productDisplayName(selectedRow.product, locale), unit,
          expected: formatNumber(outcome.expected), sold: formatNumber(newSales), counted: formatNumber(quantityValue),
        }),
        newSales > 0 && savedSales > 0 && t('countConfirmSoldTotal', { count: formatNumber(salesValue), unit }),
        checkDelivery,
        // With something recorded already, the day's total is not this difference.
        recordedCount && outcome.kind && (outcome.total.quantity === 0 ? t('countConfirmRemoved')
          : t(outcome.total.kind === 'shortage' ? 'countConfirmTotalMissing' : 'countConfirmTotalExtra', { quantity: formatNumber(outcome.total.quantity), unit })),
        outcome.kind === 'shortage' && todayWarning,
      ].filter(Boolean).join(' '),
      confirmLabel: saveLabel,
      tone: 'primary',
    });
    if (confirmed && await submit(input)) onClose();
  }

  function kindLabel(value: string) {
    return value === 'shortage' || value === 'expired' || value === 'correction'
      ? t(`writeOffKinds.${value}`)
      : t('writeOffKinds.other');
  }

  return (
    <>
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title={t('writeOffTitle')}
      description={t('writeOffDescription')}
      size="xl"
      footer={(
        <div className="flex w-full flex-col-reverse gap-2 short:flex-row short:justify-end short:[&>*]:flex-1 sm:flex-row sm:justify-end sm:short:[&>*]:flex-none">
          <Button variant="outline" disabled={saving} onClick={onClose}>{tc('cancel')}</Button>
          <Button
            type="submit"
            form="stock-write-off-form"
            loading={saving}
            loadingLabel={tc('saving')}
            disabled={!canSave}
            icon={outcome?.kind === 'correction' ? <PackagePlus size={16} aria-hidden="true" /> : <PackageMinus size={16} aria-hidden="true" />}
          >
            {saveLabel}
          </Button>
        </div>
      )}
    >
      <form id="stock-write-off-form" onSubmit={handleSubmit} className="space-y-4">
        <Field label={t('product')} htmlFor="write-off-product" required>
          <div className="flex items-center gap-3">
            {selectedRow && <ProductImage name={selectedRow.product.name} category={selectedRow.product.category} />}
            <div className="min-w-0 flex-1">
              <Select
                id="write-off-product"
                value={productId}
                disabled={saving}
                onChange={(event) => selectProduct(event.target.value)}
              >
                <option value="">{t('writeOffChooseProduct')}</option>
                {sortedRows.map((row) => (
                  <option
                    key={row.product.id}
                    value={row.product.id}
                    // An older free-text correction can only be changed by the owner.
                    disabled={!canChangeRecorded && rowStockAdjustment(row)?.kind === 'other'}
                  >
                    {productDisplayName(row.product, locale)} · {mode === 'count' ? stockLabel(row) : leftLabel(row)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </Field>

        <Field label={t('writeOffMode')}>
          <SegmentedControl
            label={t('writeOffMode')}
            options={ENTRY_MODES.map((value) => ({ value, label: t(`writeOffModes.${value}`) }))}
            value={mode}
            disabled={saving || (!canChangeRecorded && existing !== null)}
            onChange={changeMode}
          />
        </Field>

        {salesWarning && <InlineAlert variant="warning" size="sm">{salesWarning}</InlineAlert>}

        {selectedRow && recordedCount && (
          <InlineAlert size="sm">
            {t(mode === 'count'
              ? (recordedCount.kind === 'shortage' ? 'countRecordedMissing' : 'countRecordedExtra')
              : (recordedCount.kind === 'shortage' ? 'countRecordedMissingReplaced' : 'countRecordedExtraReplaced'), {
              quantity: formatNumber(recordedCount.quantity), unit: unitLabel(selectedRow),
            })}
          </InlineAlert>
        )}

        <Field
          label={quantityLabel}
          required
          hint={mode === 'expired' && selectedRow ? leftLabel(selectedRow) : undefined}
          error={fieldError}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Stepper
              label={quantityLabel}
              decreaseLabel={t(mode === 'count' ? 'countDecrease' : 'writeOffDecrease')}
              increaseLabel={t(mode === 'count' ? 'countIncrease' : 'writeOffIncrease')}
              value={quantity}
              max={selectedRow && mode === 'expired' ? available : null}
              disabled={saving || !selectedRow || countRefused}
              invalid={exceeds}
              onChange={updateQuantity}
              onStep={(delta) => updateQuantity(String(Math.max(0, quantityValue + delta)))}
            />
            {showCost && selectedRow && lostUnits > 0 && (
              <span className="text-sm text-gray-500">
                {t('writeOffLoss')}{' '}
                <span className="font-semibold text-danger-600">
                  <Money amount={lostUnits * Number(selectedRow.product.cost_price ?? 0)} />
                </span>
              </span>
            )}
          </div>
        </Field>

        {asksSales && (
          <Field
            label={salesLabel}
            required
            hint={savedSales > 0 ? t('countSoldSavedHint', { count: formatNumber(savedSales), unit: unitLabel(selectedRow) }) : t('countSoldHint')}
            error={salesBelowSaved ? t('countSoldBelowSaved', { count: formatNumber(savedSales), unit: unitLabel(selectedRow) }) : undefined}
          >
            <Stepper
              label={salesLabel}
              decreaseLabel={t('countSoldDecrease')}
              increaseLabel={t('countSoldIncrease')}
              value={sales}
              min={savedSales}
              disabled={saving}
              invalid={salesBelowSaved}
              onChange={updateSales}
              onStep={(delta) => updateSales(String(Math.max(savedSales, salesValue + delta)))}
            />
          </Field>
        )}

        {outcome && !countRefused && (
          <InlineAlert size="sm" variant={outcome.kind === 'shortage' ? 'warning' : outcome.kind === 'correction' ? 'success' : 'info'}>
            {outcomeLine}
          </InlineAlert>
        )}

        <Field label={t('writeOffNote')} htmlFor="write-off-note" hint={noteHint}>
          <Textarea
            id="write-off-note"
            rows={2}
            value={note}
            maxLength={200}
            placeholder={t('writeOffNotePlaceholder')}
            disabled={saving}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>

        {error && <InlineAlert variant="danger">{error}</InlineAlert>}

        {recorded.length > 0 && (
          <div className="border-t border-gray-100 pt-4">
            <p className="mb-2 text-sm font-medium text-gray-700">{t('writeOffRecorded')}</p>
            <ul className="space-y-2">
              {recorded.map(({ row, writeOff }) => (
                <li key={row.product.id} className="flex items-center justify-between gap-3 rounded-xl border border-gray-100 p-3">
                  <ProductImage name={row.product.name} category={row.product.category} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-gray-900">{productDisplayName(row.product, locale)}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                      <Badge variant={writeOffKindVariant(writeOff.kind)} size="sm">{kindLabel(writeOff.kind)}</Badge>
                      <span>{writeOff.sign === 1 ? '+' : '−'}{formatNumber(writeOff.quantity)} {unitLabel(row)}</span>
                      {showCost && writeOff.sign === -1 && (
                        <span className="font-medium text-danger-600">
                          <Money amount={writeOff.quantity * Number(row.product.cost_price ?? 0)} />
                        </span>
                      )}
                      {writeOff.note && <span className="truncate">{writeOff.note}</span>}
                    </div>
                  </div>
                  {canChangeRecorded && (
                  <IconButton
                    variant="danger"
                    size="sm"
                    label={t('writeOffRemove', { product: productDisplayName(row.product, locale) })}
                    icon={<Trash2 size={15} aria-hidden="true" />}
                    disabled={saving}
                    onClick={() => {
                      void submit({
                        productId: row.product.id,
                        kind: writeOff.kind === 'other' ? (writeOff.sign === 1 ? 'correction' : 'shortage') : writeOff.kind,
                        quantity: 0,
                        note: '',
                      }).then((ok) => {
                        if (ok && productId === row.product.id) selectProduct('');
                      });
                    }}
                  />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
    {confirmDialog}
    </>
  );
}
