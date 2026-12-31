'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Equal, UserRoundMinus } from 'lucide-react';
import {
  Button,
  Checkbox,
  CurrencyInput,
  DetailList,
  EmptyState,
  Field,
  InlineAlert,
  Modal,
  SegmentedControl,
  Skeleton,
  SkeletonStatus,
  StatTile,
  Textarea,
} from '@/components/PresentationFoundation';
import { ProductNameCell } from '@/components/bar/ProductNameCell';
import { amountsByUnit } from '@/lib/calculations/units';
import type { ProductLanguageNames } from '@/lib/productNames';
import type { ProductUnit } from '@/types';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import {
  SHORTAGE_CHARGE_MAX_COMMENT as MAX_COMMENT,
  allocateShortageChargeUnits,
  shortageChargeTotal,
  splitShares,
  unassignedShortageAmount,
  type ShortageChargeBasis,
} from '@/lib/calculations/shortageCharges';
import { formatCurrency, formatCurrencyInput, formatDateOnly, formatNumber, parseCurrencyInput } from '@/lib/formatters';
import { createClient } from '@/lib/supabase/client';
import { fetchShortageChargePeople, type ShortageChargeErrorCode, type ShortageChargePerson } from '@/lib/supabase/shortageCharges';
import { useClubQuery } from '@/lib/useClubQuery';

/** One stock row to charge: a shortage on a day of a product, with the units no live charge has taken. */
export interface ShortageChargeLine {
  date: string;
  productId: string;
  /** Empty for a product that no longer has a name. */
  productName: string;
  productCategory?: string | null;
  productNames?: ProductLanguageNames;
  /** What `units` are counted in; absent means pieces (263). */
  unit?: ProductUnit;
  units: number;
  /** The saved count's prices per unit (what `charge_stock_shortage` prices at). */
  salePrice: number;
  costPrice: number;
}

/** Lines listed in the sheet; a hundred lines read as a summary and the largest few. */
const SHOWN_LINES = 5;
const NO_PEOPLE: ShortageChargePerson[] = [];

type Failure = ShortageChargeErrorCode | 'unauthorized' | 'network';

/**
 * Charges the chosen bar shortages to employees as a debt (migration 215,
 * docs/plans/shortage-charged-to-employee.md). The owner picks the price
 * (sale price preselected), the people and each one's share; whatever no
 * share covers is left as the club's loss. One save, however many lines:
 * the sheet shows a summary and the largest lines, not the whole list.
 */
export function ShortageChargeSheet({ open, clubId, today, lines, onClose, onCharged }: {
  open: boolean;
  clubId: string;
  today: string;
  lines: ShortageChargeLine[];
  onClose: () => void;
  /** After a save: how many people were charged (0 for a retried request that changed nothing new). */
  onCharged: (people: number) => void;
}) {
  return open ? <SheetBody clubId={clubId} today={today} lines={lines} onClose={onClose} onCharged={onCharged} /> : null;
}

function SheetBody({ clubId, today, lines, onClose, onCharged }: {
  clubId: string;
  today: string;
  lines: ShortageChargeLine[];
  onClose: () => void;
  onCharged: (people: number) => void;
}) {
  const t = useTranslations('writeOffs.charge');
  const tcs = useTranslations('closingStock');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const [basis, setBasis] = useState<ShortageChargeBasis>('sale');
  const [chosen, setChosen] = useState<string[]>([]);
  const [shares, setShares] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Set before the first await, so a second tap on Save sends nothing while the first is on its way.
  const inFlight = useRef(false);
  // One request id per payload: a retry of the same save is answered with the first, a changed one is new.
  const request = useRef<{ key: string; id: string } | null>(null);

  const dates = useMemo(() => [...new Set(lines.map((line) => line.date))].sort(), [lines]);
  const loadPeople = useCallback(() => fetchShortageChargePeople(createClient(), clubId, dates, today), [clubId, dates, today]);
  const people = useClubQuery(loadPeople, NO_PEOPLE);

  const totals = useMemo(() => ({
    sale: shortageChargeTotal(lines, 'sale'),
    cost: shortageChargeTotal(lines, 'cost'),
  }), [lines]);
  const total = totals[basis];
  // Pieces, grams and millilitres apart: they do not add up to one number.
  const amounts = amountsByUnit(lines.map((line) => ({ quantity: line.units, unit: line.unit })));
  const products = new Set(lines.map((line) => line.productId)).size;
  const period = dates.length === 0 ? '' : dates[0] === dates[dates.length - 1]
    ? formatDateOnly(dates[0], locale)
    : `${formatDateOnly(dates[0], locale)} – ${formatDateOnly(dates[dates.length - 1], locale)}`;
  const largest = [...lines].sort((a, b) => b.units * b.salePrice - a.units * a.salePrice).slice(0, SHOWN_LINES);
  const more = lines.length - largest.length;

  const shareAmounts = chosen.map((id) => parseCurrencyInput(shares[id]));
  const assigned = shareAmounts.reduce((sum, amount) => sum + amount, 0);
  const leftToClub = unassignedShortageAmount(total, shareAmounts);
  const tooLarge = assigned > total;
  const emptyShare = shareAmounts.some((amount) => amount <= 0);
  // Every person's share must carry at least a thousandth of a unit on every line, as the database splits them.
  const tooSmall = chosen.length > 0 && !emptyShare && !tooLarge && allocateShortageChargeUnits(lines.map((line) => line.units), shareAmounts) === null;
  const canSave = !saving && lines.length > 0 && total > 0 && chosen.length > 0 && !emptyShare && !tooLarge && !tooSmall && comment.trim().length <= MAX_COMMENT;

  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const unitsText = (count: number, unit: ProductUnit = 'pcs') => (
    unit === 'pcs' ? t('units', { count: formatNumber(count) }) : `${formatNumber(count)} ${tc(`productUnits.${unit}`)}`
  );

  function splitEqually(ids = chosen, amount = total) {
    const parts = splitShares(amount, ids.length);
    setShares(Object.fromEntries(ids.map((id, index) => [id, formatCurrencyInput(parts[index])])));
  }

  function togglePerson(id: string, on: boolean) {
    const next = on ? [...chosen, id] : chosen.filter((other) => other !== id);
    setChosen(next);
    // Choosing people splits the whole charge between them; the owner then edits any share.
    splitEqually(next);
    setFailure(null);
  }

  function changeBasis(next: ShortageChargeBasis) {
    setBasis(next);
    // A new price changes the total; untouched equal shares follow it.
    if (chosen.length > 0) splitEqually(chosen, totals[next]);
    setFailure(null);
  }

  async function save() {
    if (inFlight.current || !canSave) return;
    inFlight.current = true;
    const body = {
      clubId,
      basis,
      lines: lines.map((line) => ({ date: line.date, productId: line.productId, units: line.units })),
      shares: chosen.map((id, index) => ({ employeeId: id, amount: shareAmounts[index] })),
      comment: comment.trim(),
    };
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setSaving(true);
    setFailure(null);
    try {
      const response = await fetch('/api/stock-shortage-charges', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, requestId: request.current.id }),
      });
      const result = await response.json().catch(() => null) as { failure?: Failure; charges?: unknown[]; created?: boolean } | null;
      if (!response.ok) {
        setFailure(result?.failure ?? 'failed');
        return;
      }
      onCharged(result?.created ? chosen.length : 0);
    } catch {
      setFailure('network');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const absentNote = (person: ShortageChargePerson) => (person.absentDates.length === 0 ? undefined
    : t('absentOn', { dates: person.absentDates.map((date) => formatDateOnly(date, locale)).join(', ') }));

  return (
    <Modal
      open
      onClose={onClose}
      locked={saving}
      size="lg"
      title={t('title')}
      description={t('description')}
      footer={(
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>{tc('cancel')}</Button>
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!canSave}>
            {t('save', { amount: money(Math.min(assigned, total)) })}
          </Button>
        </div>
      )}
    >
      <div className="space-y-5">
        <DetailList
          items={[
            { label: t('summary'), value: t('summaryValue', { units: amounts.map(({ unit, quantity }) => unitsText(quantity, unit)).join(' + '), products }) },
            { label: t('days'), value: period },
          ]}
        />
        <DetailList
          items={[
            ...largest.map((line) => ({
              key: `${line.date}:${line.productId}`,
              label: <ProductNameCell name={line.productName} names={line.productNames} category={line.productCategory} fallback={tcs('unknownProduct')} nameClassName="font-normal text-gray-500" />,
              value: unitsText(line.units, line.unit),
            })),
            more > 0 ? { key: 'more', label: t('moreLines', { count: more }), value: '' } : null,
          ]}
        />

        <Field label={t('basis')} hint={t('basisHint')}>
          <SegmentedControl
            label={t('basis')}
            variant="solid"
            value={basis}
            onChange={changeBasis}
            options={[
              { value: 'sale', label: t('basisSale', { amount: money(totals.sale) }) },
              { value: 'cost', label: t('basisCost', { amount: money(totals.cost) }) },
            ]}
          />
        </Field>

        <fieldset className="space-y-2">
          <legend className="mb-1.5 flex w-full items-center justify-between gap-2 text-[13px] font-medium text-gray-700">
            <span>{t('people')}</span>
            {chosen.length > 1 && (
              <Button variant="ghost" size="sm" icon={<Equal size={14} aria-hidden="true" />} onClick={() => splitEqually()}>{t('splitEqually')}</Button>
            )}
          </legend>
          {people.loading ? (
            <SkeletonStatus className="space-y-2">
              {Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-12 w-full rounded-xl" />)}
            </SkeletonStatus>
          ) : people.error ? (
            <InlineAlert variant="danger">{t('peopleLoadError')}</InlineAlert>
          ) : people.data.length === 0 ? (
            <EmptyState compact bordered icon={UserRoundMinus} title={t('noPeople')} />
          ) : people.data.map((person) => {
            const on = chosen.includes(person.id);
            return (
              <div key={person.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-start">
                <Checkbox
                  variant="card"
                  label={person.name}
                  description={absentNote(person)}
                  checked={on}
                  disabled={saving}
                  onChange={(event) => togglePerson(person.id, event.target.checked)}
                />
                {on && (
                  <CurrencyInput
                    aria-label={t('shareOf', { name: person.name })}
                    value={shares[person.id] ?? ''}
                    onValueChange={(value) => { setShares((current) => ({ ...current, [person.id]: value })); setFailure(null); }}
                    disabled={saving}
                    invalid={parseCurrencyInput(shares[person.id]) <= 0 || tooLarge}
                  />
                )}
              </div>
            );
          })}
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <StatTile variant="soft" label={t('charged')} value={formatCurrency(Math.min(assigned, total))} unit={tc('currency')} tone="warning" />
          <StatTile variant="soft" label={t('leftToClub')} value={formatCurrency(leftToClub)} unit={tc('currency')} tone={leftToClub > 0 ? 'danger' : 'default'} />
        </div>
        {tooLarge && <InlineAlert variant="danger">{t('sharesTooLarge', { max: money(total) })}</InlineAlert>}
        {tooSmall && <InlineAlert variant="danger">{t('shareTooSmall')}</InlineAlert>}

        <Field label={t('comment')} htmlFor="shortage-charge-comment">
          <Textarea
            id="shortage-charge-comment"
            value={comment}
            maxLength={MAX_COMMENT}
            showCount
            rows={2}
            placeholder={t('commentPlaceholder')}
            onChange={(event) => setComment(event.target.value)}
            disabled={saving}
          />
        </Field>

        {failure && <InlineAlert variant="danger">{t(`errors.${failure}`)}</InlineAlert>}
      </div>
    </Modal>
  );
}
