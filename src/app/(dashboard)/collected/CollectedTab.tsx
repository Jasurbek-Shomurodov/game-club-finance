'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, CircleCheck, HandCoins, PiggyBank, ReceiptText, Trash2, UserRound, WalletCards } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CurrencyInput,
  DataTable,
  DatePicker,
  EmptyState,
  Field,
  IconButton,
  InlineAlert,
  MetricCard,
  Modal,
  Money,
  SearchInput,
  SectionHeading,
  SegmentedControl,
  Select,
  TableSkeleton,
  TappableSurface,
  TextLink,
  type BadgeVariant,
  type DataTableColumn,
  metricGridClassName,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { ShareBar } from '@/components/charts/ShareBar';
import { chartColors } from '@/components/dashboard/ChartCard';
import {
  BAR_LINE,
  COLLECTED_METHODS,
  COLLECTED_TAKEN_KEY,
  COLLECTED_TO_RESERVE_KEY,
  buildCollectedLedgerWithin,
  collectedMovesWithin,
  gameClubCollectedMoves,
  summarizeCollectedMoney,
  sumCollectedRows,
  summarizeByCollector,
  type ByCollectedMethod,
  type CollectedLedgerEntry,
  type CollectedLine,
  type CollectedMethod,
  type CollectedMoneySummary,
  type CollectedMoneyMove,
  type CollectionGroup,
} from '@/lib/calculations/collectedMoney';
import { ExportButton, type ExportFile, type ExportSheet } from '@/components/ExportButton';
import { sheetFileName } from '@/lib/sheetExport';
import { formatCurrency, formatCurrencyInput, formatDateOnly, formatDateTime, parseCurrencyInput } from '@/lib/formatters';
import { wholeSumLimit } from '@/lib/withdrawalInput';
import { cn } from '@/lib/utils';
import { isKnownExpenseCategory } from '@/lib/expenseCategories';
import { ownerProfitHref } from '@/lib/detailLinks';
import { CollectedGlance, CollectedGlanceSkeleton, CollectedSplitSkeleton } from './CollectedGlance';
import { scrollBehavior } from '@/lib/scroll';

type CollectedView = 'collections' | 'ledger';
type LedgerKindFilter = 'all' | CollectedMoneyMove['kind'];

const KIND_BADGE: Record<CollectedMoneyMove['kind'], BadgeVariant> = { collect: 'success', expense: 'danger', reserve: 'purple', withdrawal: 'neutral' };

/**
 * The Collected page's period (migration 169): money collectors took out of
 * the admin's kassa, what it paid for, what went into the reserve, and what
 * the collector still held at the period's end. Two views: the collections
 * themselves (filterable by collector) and a ledger of every move with the
 * running balance. Moving money on is the page's "With the collector now" card.
 *
 * The bar's cash (201) is a column of its own: every total, footer, card and
 * chart figure here is Game Club money alone, and the bar's figure stands
 * beside it (its own footer, its own held-after column, a "Bar" helper line).
 */
export default function CollectedTab({
  summary,
  moves,
  range,
  collectorNames,
  enabledPaymentMethods,
  showBar = false,
  loading,
  isOwner,
  businessToday,
  onUndo,
  ledgerRequest = 0,
  expenseCategories = new Map(),
}: {
  summary: CollectedMoneySummary;
  /**
   * Every move fetched, from `collectedMovesFetchStart` through the period's
   * end: the ledger's running balances count them all (the bar's carries
   * across months, 204), but the ledger and the chart show only those dated
   * within `range`, as `summary` counts them.
   */
  moves: readonly CollectedMoneyMove[];
  /** The period picked on the page. */
  range: { from: string; to: string };
  /** Names of everyone who saved a move (collectors, and who paid or moved collected money). */
  collectorNames: ReadonlyMap<string, string | null>;
  enabledPaymentMethods: readonly string[];
  /** Show the bar's line (201): its column, footer and helper figures, apart from the Game Club totals. */
  showBar?: boolean;
  loading: boolean;
  isOwner: boolean;
  businessToday: string;
  onUndo: (group: CollectionGroup) => void;
  /** Raised by the page (a "With the collector now" tile): show the running ledger, unfiltered, and scroll to it. */
  ledgerRequest?: number;
  /** The category of each expense collected money paid, by expense id: the "where it went" donut and its filter. */
  expenseCategories?: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('reports');
  const tm = useTranslations('reports.collectMoney');
  const tv = useTranslations('reports.collectedView');
  const tp = useTranslations('reports.collectedPage');
  const tc = useTranslations('common');
  const te = useTranslations('expenses.categories');
  const { locale } = useAppLocale();
  const [view, setView] = useState<CollectedView>('collections');
  const [kindFilter, setKindFilter] = useState<LedgerKindFilter>('all');
  /** A collector's user id, '' for an unknown one, or null for everyone. */
  const [collectorFilter, setCollectorFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  /** An expense category from the "where it went" donut: the ledger shows only the Game Club payments of it. */
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

  useEffect(() => {
    if (ledgerRequest === 0) return;
    setView('ledger');
    setKindFilter('all');
    setCategoryFilter(null);
    setCollectorFilter(null);
    setSearch('');
    document.getElementById('collected-list')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  }, [ledgerRequest]);

  // A method the club turned off still shows while it carries collected money.
  const methods = COLLECTED_METHODS.filter((method) => (method !== 'playstation' && enabledPaymentMethods.includes(method))
    || summary.collected[method] !== 0 || summary.held[method] !== 0);
  /** The table columns and helper lines: the Game Club methods, then the bar's own line. */
  const lines: CollectedLine[] = showBar ? [...methods, BAR_LINE] : methods;

  const ledger = useMemo(() => buildCollectedLedgerWithin(moves, range), [moves, range]);
  const periodMoves = useMemo(() => collectedMovesWithin(moves, range), [moves, range]);
  // The chart counts every move it is given, so it gets Game Club money alone.
  const periodGameClubMoves = useMemo(() => gameClubCollectedMoves(periodMoves), [periodMoves]);
  // The split bar's "still held" is what the period's own moves left, so its parts add up to what
  // the period collected; `summary.held` (the balance on the period's end) stays on the card and actions.
  const periodHeld = useMemo(() => summarizeCollectedMoney(periodMoves).held, [periodMoves]);
  const collectors = useMemo(() => summarizeByCollector(summary.collections), [summary.collections]);

  const methodLabel = useCallback(
    (method: CollectedMethod): string => (method === 'playstation' ? t('playstation') : tc(`paymentMethods.${method}`)),
    [t, tc],
  );
  const lineLabel = (line: CollectedLine): string => (line === BAR_LINE ? tp('bar') : methodLabel(line));

  function personName(id: string | null): string {
    return (id && collectorNames.get(id)) || t('unknownCreator');
  }

  function kindLabel(kind: CollectedMoneyMove['kind']): string {
    return tv(`kind.${kind}`);
  }

  const categoryLabel = useCallback(
    (category: string): string => (isKnownExpenseCategory(category) || category === 'other' ? te(category) : category),
    [te],
  );
  /** The category of an expense line, `other` when its expense is not known; null for any other kind. */
  function lineCategory(row: Pick<CollectedLedgerEntry, 'kind' | 'id'>): string | null {
    return row.kind === 'expense' ? expenseCategories.get(row.id) ?? 'other' : null;
  }

  const query = search.trim().toLocaleLowerCase(locale);
  function matchesSearch(row: { createdBy: string | null; comment: string | null }, extra = ''): boolean {
    if (!query) return true;
    return `${personName(row.createdBy)} ${row.comment ?? ''} ${extra}`.toLocaleLowerCase(locale).includes(query);
  }

  const shownCollections = summary.collections.filter((row) => (
    (collectorFilter === null || (row.createdBy ?? '') === collectorFilter) && matchesSearch(row)
  ));
  const shownLedger = ledger.filter((row) => {
    const category = lineCategory(row);
    return (kindFilter === 'all' || row.kind === kindFilter)
      // The donut counts Game Club money alone, so its category shows Game Club payments alone.
      && (categoryFilter === null || (category === categoryFilter && row.total !== 0))
      && (collectorFilter === null || (row.createdBy ?? '') === collectorFilter)
      && matchesSearch(row, `${kindLabel(row.kind)} ${category ? categoryLabel(category) : ''}`);
  });
  const filtered = collectorFilter !== null || query !== '' || (view === 'ledger' && (kindFilter !== 'all' || categoryFilter !== null));
  const kindCounts = ledger.reduce<Record<LedgerKindFilter, number>>((counts, row) => ({
    ...counts, [row.kind]: counts[row.kind] + 1, all: counts.all + 1,
  }), { all: 0, collect: 0, expense: 0, reserve: 0, withdrawal: 0 });

  // The average Game Club collection: a save of bar cash alone takes no part in it.
  const gameClubCollections = summary.collections.filter((group) => group.total !== 0).length;
  const average = gameClubCollections > 0 ? Math.round(summary.collected.total / gameClubCollections) : 0;
  const lastCollection = summary.collections[0];

  function amountCell(amount: number, strong = false, signed = false) {
    return (
      <span className={cn(
        'tabular-nums',
        strong ? 'font-semibold' : 'text-gray-700',
        amount < 0 && 'text-danger-600',
        signed && amount > 0 && 'text-success-700',
        amount === 0 && !strong && 'text-gray-500',
      )}>
        {signed && amount > 0 ? '+' : ''}
        <Money amount={amount} currency={null} />
      </span>
    );
  }

  function byMethodHelper(values: Record<CollectedLine, number>) {
    const shown = lines.filter((method) => values[method] !== 0);
    if (shown.length === 0) return undefined;
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-0.5">
        {shown.map((method) => (
          <span key={method} className="whitespace-nowrap">
            {lineLabel(method)}{' '}
            <Money amount={values[method]} currency={null} className="font-medium text-gray-700" />
          </span>
        ))}
      </span>
    );
  }

  function personCell(row: { createdBy: string | null; createdAt: string; comment: string | null }) {
    return (
      <span className="block">
        <span className="block text-gray-900">{personName(row.createdBy)}</span>
        <span className="mt-0.5 block text-xs text-gray-500">{row.createdAt ? formatDateTime(row.createdAt, locale) : ''}</span>
        {row.comment && <span className="mt-0.5 block text-xs text-gray-600">{row.comment}</span>}
      </span>
    );
  }

  function undoButton(group: CollectionGroup) {
    return (
      <IconButton
        size="sm"
        variant="ghost"
        label={`${tm('undo')}: ${formatDateOnly(group.date, locale)}`}
        icon={<Trash2 size={16} aria-hidden="true" />}
        onClick={(event) => {
          event.stopPropagation();
          onUndo(group);
        }}
      />
    );
  }

  const methodColumns = <R extends ByCollectedMethod>(signed: boolean) => lines.map((method): DataTableColumn<R> => ({
    key: method,
    header: lineLabel(method),
    align: 'right',
    className: 'w-32 whitespace-nowrap',
    render: (row) => amountCell(row[method], false, signed),
  }));

  const collectionColumns: DataTableColumn<CollectionGroup>[] = [
    {
      key: 'date',
      header: t('date'),
      className: 'w-40 whitespace-nowrap',
      render: (row) => (
        <span className="flex items-center gap-2 font-semibold text-gray-900">
          <CircleCheck size={16} className="shrink-0 text-success-600" aria-hidden="true" />
          {formatDateOnly(row.date, locale)}
        </span>
      ),
    },
    { key: 'collector', header: t('collectedByColumn'), className: 'min-w-52', render: personCell },
    ...methodColumns<CollectionGroup>(false),
    {
      key: 'total',
      header: t('collectedTotal'),
      align: 'right',
      className: 'w-36 whitespace-nowrap',
      render: (row) => amountCell(row.total, true),
    },
    ...(isOwner ? [{
      key: 'actions',
      header: <span className="sr-only">{tc('actions')}</span>,
      align: 'right' as const,
      className: 'w-14',
      render: (row: CollectionGroup) => undoButton(row),
    }] : []),
  ];

  const collectionsById = useMemo(() => new Map(summary.collections.map((group) => [group.id, group])), [summary.collections]);
  const ledgerColumns: DataTableColumn<CollectedLedgerEntry>[] = [
    {
      key: 'date',
      header: t('date'),
      className: 'w-40 whitespace-nowrap',
      render: (row) => (
        <span className="flex items-center gap-2 font-semibold text-gray-900">
          {row.kind === 'collect'
            ? <ArrowDownLeft size={16} className="shrink-0 text-success-600" aria-hidden="true" />
            : <ArrowUpRight size={16} className="shrink-0 text-danger-600" aria-hidden="true" />}
          {formatDateOnly(row.date, locale)}
        </span>
      ),
    },
    {
      key: 'kind',
      header: tv('typeColumn'),
      className: 'w-36 whitespace-nowrap',
      render: (row) => (
        <span className="flex flex-col items-start gap-1">
          <Badge size="sm" variant={KIND_BADGE[row.kind]}>{kindLabel(row.kind)}</Badge>
          {/* The owner took it home (218): the withdrawal itself lives on Owner Profit. */}
          {row.kind === 'withdrawal' && <TextLink href={ownerProfitHref()} className="text-xs">{tv('openOwnerProfit')}</TextLink>}
        </span>
      ),
    },
    { key: 'person', header: tv('byColumn'), className: 'min-w-52', render: personCell },
    ...methodColumns<CollectedLedgerEntry>(true),
    {
      key: 'total',
      header: tv('changeColumn'),
      align: 'right',
      className: 'w-36 whitespace-nowrap',
      render: (row) => amountCell(row.total, true, true),
    },
    {
      key: 'heldAfter',
      header: tv('heldAfterColumn'),
      align: 'right',
      className: 'w-36 whitespace-nowrap',
      render: (row) => amountCell(row.heldAfter),
    },
    // The bar's own running balance, never part of the Game Club one.
    ...(showBar ? [{
      key: 'barHeldAfter',
      header: tv('barHeldAfterColumn'),
      align: 'right' as const,
      className: 'w-36 whitespace-nowrap',
      render: (row: CollectedLedgerEntry) => amountCell(row.barHeldAfter),
    }] : []),
    ...(isOwner ? [{
      key: 'actions',
      header: <span className="sr-only">{tc('actions')}</span>,
      align: 'right' as const,
      className: 'w-14',
      render: (row: CollectedLedgerEntry) => {
        const group = row.kind === 'collect' ? collectionsById.get(row.id) : undefined;
        return group ? undoButton(group) : null;
      },
    }] : []),
  ];

  const collectionTotals = sumCollectedRows(shownCollections);
  const collectionFooter: Partial<Record<string, ReactNode>> = {
    date: <span className="font-semibold text-gray-900">{filtered ? tv('shownTotal', { count: shownCollections.length }) : t('collectedFooterTotal')}</span>,
    total: amountCell(collectionTotals.total, true),
  };
  for (const method of lines) collectionFooter[method] = amountCell(collectionTotals[method], true);

  const ledgerTotals = sumCollectedRows(shownLedger);
  const ledgerFooter: Partial<Record<string, ReactNode>> = {
    date: <span className="font-semibold text-gray-900">{filtered ? tv('shownTotal', { count: shownLedger.length }) : tv('netChange')}</span>,
    total: amountCell(ledgerTotals.total, true, true),
    heldAfter: filtered ? undefined : amountCell(summary.held.total, true),
    barHeldAfter: filtered || !showBar ? undefined : amountCell(summary.held.bar, true),
  };
  for (const method of lines) ledgerFooter[method] = amountCell(ledgerTotals[method], true, true);

  /** Both lists as filtered on screen, one sheet each, the open view first. */
  function exportLists(): ExportFile {
    const currency = tc('currency');
    const period = (rows: Array<{ date: string }>) => {
      const from = rows.at(-1)?.date;
      const to = rows[0]?.date;
      if (!from || !to) return currency;
      return `${from === to ? formatDateOnly(from, locale) : `${formatDateOnly(from, locale)} – ${formatDateOnly(to, locale)}`} · ${currency}`;
    };
    const collections: ExportSheet = {
      name: t('collectedTitle'),
      period: period(shownCollections),
      columns: [
        { header: t('date'), type: 'date' },
        { header: t('collectedByColumn') },
        { header: tv('savedAtColumn') },
        ...lines.map((method) => ({ header: lineLabel(method), type: 'money', total: true } as const)),
        { header: t('collectedTotal'), type: 'money', total: true },
        { header: tm('comment'), type: 'longText' },
      ],
      rows: shownCollections.map((row) => [
        row.date, personName(row.createdBy), row.createdAt ? formatDateTime(row.createdAt, locale) : '',
        ...lines.map((method) => row[method]), row.total, row.comment ?? '',
      ]),
    };
    const kindTone = { collect: 'success', expense: 'danger', reserve: 'warning', withdrawal: 'muted' } as const;
    const ledger: ExportSheet = {
      name: tv('ledgerTitle'),
      period: period(shownLedger),
      totalLabel: tv('netChange'),
      columns: [
        { header: t('date'), type: 'date' },
        { header: tv('typeColumn') },
        { header: tv('byColumn') },
        { header: tv('savedAtColumn') },
        ...lines.map((method) => ({ header: lineLabel(method), type: 'money', total: true, signed: true } as const)),
        { header: tv('changeColumn'), type: 'money', total: true, signed: true },
        { header: tv('heldAfterColumn'), type: 'money' },
        ...(showBar ? [{ header: tv('barHeldAfterColumn'), type: 'money' } as const] : []),
        { header: tm('comment'), type: 'longText' },
      ],
      rows: shownLedger.map((row) => [
        row.date, { value: kindLabel(row.kind), tone: kindTone[row.kind] }, personName(row.createdBy), row.createdAt ? formatDateTime(row.createdAt, locale) : '',
        ...lines.map((method) => row[method]), row.total, row.heldAfter, ...(showBar ? [row.barHeldAfter] : []), row.comment ?? '',
      ]),
    };
    const sheets = (view === 'collections' ? [collections, ledger] : [ledger, collections]).filter((sheet) => sheet.rows.length > 0);
    const dates = [...shownCollections, ...shownLedger].map((row) => row.date).sort();
    return { fileName: sheetFileName('collected', dates[0] ?? businessToday, dates.at(-1)), sheets };
  }

  const shownCount = view === 'collections' ? shownCollections.length : shownLedger.length;
  const kindSelected = (kind: LedgerKindFilter) => view === 'ledger' && kindFilter === kind && kind !== 'all';
  /** A summary card opens the list behind its figure: the collections, or the running ledger narrowed to one kind (a second tap shows every kind). */
  const showList = (next: CollectedView, kind: LedgerKindFilter) => {
    setView(next);
    setKindFilter(kindSelected(kind) && categoryFilter === null ? 'all' : kind);
    setCategoryFilter(null);
    document.getElementById('collected-list')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  /** A "where it went" slice opens the ledger's moves to the reserve or to the owner, or the payments of one category. */
  const showSpending = (key: string) => {
    if (key === COLLECTED_TO_RESERVE_KEY || key === COLLECTED_TAKEN_KEY) {
      setView('ledger');
      setKindFilter(key === COLLECTED_TAKEN_KEY ? 'withdrawal' : 'reserve');
      setCategoryFilter(null);
    } else {
      setView('ledger');
      setKindFilter('expense');
      setCategoryFilter(key);
    }
    document.getElementById('collected-list')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  const changeKindFilter = (kind: LedgerKindFilter) => {
    setKindFilter(kind);
    if (kind !== 'expense') setCategoryFilter(null);
  };
  const valueClass = 'text-sm font-medium tracking-normal text-gray-500';

  return (
    <>
      <section className={cn(metricGridClassName, 'sm:grid-cols-2 xl:grid-cols-4')}>
        <MetricCard
          loading={loading}
          label={t('collectedTakenTotal')}
          value={<Money amount={summary.collected.total} currencyClassName={valueClass} />}
          helper={byMethodHelper(summary.collected)}
          tone="success"
          icon={WalletCards}
          onClick={summary.collections.length > 0 ? () => showList('collections', 'all') : undefined}
        />
        <MetricCard
          loading={loading}
          label={tm('paidFromCollected')}
          value={<Money amount={summary.spent.total} currencyClassName={valueClass} />}
          helper={byMethodHelper(summary.spent)}
          icon={ReceiptText}
          onClick={kindCounts.expense > 0 ? () => showList('ledger', 'expense') : undefined}
          selected={kindSelected('expense')}
        />
        <MetricCard
          loading={loading}
          label={tm('movedToReserve')}
          value={<Money amount={summary.toReserve.total} currencyClassName={valueClass} />}
          helper={byMethodHelper(summary.toReserve)}
          icon={PiggyBank}
          accent="reserve"
          onClick={kindCounts.reserve > 0 ? () => showList('ledger', 'reserve') : undefined}
          selected={kindSelected('reserve')}
        />
        <MetricCard
          loading={loading}
          label={tv('stillHeld')}
          value={<Money amount={summary.held.total} currencyClassName={valueClass} />}
          helper={byMethodHelper(summary.held) ?? tv('stillHeldHelper')}
          tone={summary.held.total > 0 || summary.held.bar > 0 ? 'warning' : 'default'}
          icon={HandCoins}
          onClick={ledger.length > 0 ? () => showList('ledger', 'all') : undefined}
        />
      </section>

      {/* Everything taken, as paid out, moved to the reserve and still with the collector. */}
      {!loading && summary.collected.total > 0 && (
        <Card padding="sm">
          <ShareBar
            label={t('collectedTakenTotal')}
            locale={locale}
            parts={[
              { key: 'spent', label: tm('paidFromCollected'), value: summary.spent.total, color: chartColors.danger },
              { key: 'reserve', label: tm('movedToReserve'), value: summary.toReserve.total, color: chartColors.purple },
              // Taken home by the owner as an owner withdrawal (218).
              ...(summary.taken.total > 0
                ? [{ key: 'taken', label: tv('takenByOwner'), value: summary.taken.total, color: chartColors.gray }]
                : []),
              { key: 'held', label: tv('stillHeld'), value: periodHeld.total, color: chartColors.warning },
            ]}
          />
        </Card>
      )}

      {loading && (
        <>
          <CollectedSplitSkeleton />
          <CollectedGlanceSkeleton />
        </>
      )}
      {!loading && (
        <CollectedGlance
          moves={periodGameClubMoves}
          summary={summary}
          methods={methods}
          methodLabel={methodLabel}
          expenseCategories={expenseCategories}
          categoryLabel={categoryLabel}
          onSelectSpending={showSpending}
        />
      )}

      {!loading && summary.collections.length > 0 && (
        <Card as="section" padding="none" className="overflow-hidden">
          <CardHeader>
            <SectionHeading
              title={tv('collectorsTitle')}
              description={tv('collectorsDescription', {
                count: summary.collections.length,
                average: `${formatCurrency(average)} ${tc('currency')}`,
                last: lastCollection ? formatDateOnly(lastCollection.date, locale) : '—',
              })}
            />
          </CardHeader>
          <ul className="grid border-t border-gray-100 sm:grid-cols-2 xl:grid-cols-3">
            {collectors.map((row) => {
              const key = row.collectorId ?? '';
              const selected = collectorFilter === key;
              const share = summary.collected.total > 0 ? Math.round((row.total / summary.collected.total) * 100) : 0;
              return (
                <li key={key || 'unknown'} className="border-b border-gray-100 sm:border-r">
                  <TappableSurface
                    chevron={false}
                    selected={selected}
                    onClick={() => setCollectorFilter(selected ? null : key)}
                    className={cn('h-full px-4 py-3', selected && 'bg-primary-50')}
                  >
                    <span className="flex items-start gap-3">
                    <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500', selected && 'bg-primary-100 text-primary-700')}>
                      <UserRound size={16} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium text-gray-900">{personName(row.collectorId)}</span>
                        <Money amount={row.total} currency={null} className="shrink-0 font-semibold tabular-nums text-gray-900" />
                      </span>
                      {/* The bar's cash this collector took, on a line of its own. */}
                      {showBar && row.bar !== 0 && (
                        <span className="mt-0.5 block text-xs font-medium tabular-nums text-gray-700">
                          {tv('collectorBar', { amount: `${formatCurrency(row.bar)} ${tc('currency')}` })}
                        </span>
                      )}
                      <span className="mt-0.5 block text-xs text-gray-500">
                        {tv('collectorStats', { count: row.count, share, last: formatDateOnly(row.lastDate, locale) })}
                      </span>
                      <ShareBar
                        className="mt-1.5"
                        size="sm"
                        legend={false}
                        label={personName(row.collectorId)}
                        locale={locale}
                        parts={[
                          { key: 'own', label: personName(row.collectorId), value: row.total, color: chartColors.success },
                          { key: 'others', label: t('collectedTakenTotal'), value: summary.collected.total - row.total, color: chartColors.grid },
                        ]}
                      />
                    </span>
                    </span>
                  </TappableSurface>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card as="section" padding="none" id="collected-list" className="scroll-mt-20 overflow-hidden">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionHeading
              title={view === 'collections' ? t('collectedTitle') : tv('ledgerTitle')}
              description={view === 'collections' ? t('collectedDescription') : tv('ledgerDescription')}
            />
            <ExportButton build={exportLists} disabled={loading || shownCount === 0} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <SegmentedControl
              variant="soft"
              size="sm"
              label={tv('viewLabel')}
              value={view}
              onChange={setView}
              className="w-full sm:w-auto"
              options={[
                { value: 'collections', label: tv('collections', { count: summary.collections.length }) },
                { value: 'ledger', label: tv('ledger', { count: ledger.length }) },
              ]}
            />
            <SearchInput
              controlSize="sm"
              className="w-full sm:max-w-xs"
              value={search}
              onChange={setSearch}
              placeholder={tv('searchPlaceholder')}
            />
            {collectorFilter !== null && (
              <Button size="sm" variant="ghost" onClick={() => setCollectorFilter(null)}>
                {tv('clearCollector', { name: personName(collectorFilter || null) })}
              </Button>
            )}
            {view === 'ledger' && categoryFilter !== null && (
              <Button size="sm" variant="ghost" onClick={() => setCategoryFilter(null)}>
                {tv('clearCategory', { category: categoryLabel(categoryFilter) })}
              </Button>
            )}
          </div>
          {view === 'ledger' && (
            <SegmentedControl
              variant="chips"
              size="sm"
              className="mt-3"
              label={tv('kindFilter')}
              value={kindFilter}
              onChange={changeKindFilter}
              // An owner withdrawal (218) is a kind of its own once the period has one.
              options={(['all', 'collect', 'expense', 'reserve', 'withdrawal'] as const).filter((kind) => kind !== 'withdrawal' || kindCounts.withdrawal > 0).map((kind) => ({
                value: kind,
                label: `${kind === 'all' ? tc('all') : kindLabel(kind)} (${kindCounts[kind]})`,
              }))}
            />
          )}
        </CardHeader>
        {loading ? (
          <TableSkeleton bare rows={6} columns={lines.length + 3} />
        ) : view === 'collections' ? (
          <DataTable
            key="collections"
            mobileCards
            bare
            label={t('collectedTitle')}
            minWidth={showBar ? 840 : 720}
            columns={collectionColumns}
            data={shownCollections}
            keyExtractor={(row) => row.id}
            footer={shownCollections.length > 0 ? collectionFooter : undefined}
            emptyState={<EmptyState compact title={filtered ? tv('noMatches') : t('collectedEmpty')} />}
          />
        ) : (
          <DataTable
            key="ledger"
            mobileCards
            bare
            label={tv('ledgerTitle')}
            minWidth={showBar ? 1120 : 880}
            columns={ledgerColumns}
            data={shownLedger}
            keyExtractor={(row) => `${row.kind}:${row.id}`}
            footer={shownLedger.length > 0 ? ledgerFooter : undefined}
            emptyState={<EmptyState compact title={filtered ? tv('noMatches') : t('collectedEmpty')} />}
          />
        )}
      </Card>
    </>
  );
}

/**
 * Owner: moves collected money into the reserve, at most what each line holds
 * (`held`). The bar's line (201) becomes a bar deposit.
 */
export function MoveToReserveModal({
  held,
  methods,
  methodLabel,
  businessToday,
  onClose,
  onSubmit,
}: {
  held: Record<CollectedLine, number>;
  /** The lines offered (only those holding money are listed): Game Club methods and the bar. */
  methods: readonly CollectedLine[];
  methodLabel: (method: CollectedLine) => string;
  businessToday: string;
  onClose: () => void;
  /**
   * Saves the move under `id`. Resolves to null when saved, or to the message and whether the
   * database surely refused it (`refused`): only then may a retry take a new id.
   */
  onSubmit: (input: { id: string; method: CollectedLine; amount: number; date: string }) => Promise<{ message: string; refused: boolean } | null>;
}) {
  const tm = useTranslations('reports.collectMoney');
  const tc = useTranslations('common');
  // What a line offers: the whole sums it can give, rounded down (collected bar money can hold a fraction).
  const limitOf = (line: CollectedLine) => wholeSumLimit(held[line]);
  const withMoney = methods.filter((method) => limitOf(method) > 0);
  const [method, setMethod] = useState<CollectedLine>(withMoney[0] ?? 'cash');
  const [amount, setAmount] = useState(() => formatCurrencyInput(limitOf(withMoney[0] ?? 'cash')));
  const [date, setDate] = useState(businessToday);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // One id for the life of the modal, as ReserveReturnModal keeps it: a retry after an answer that
  // never arrived replays the same move instead of storing it twice (COL-R23). A sure refusal frees it.
  const requestId = useRef<string | null>(null);
  const limit = limitOf(method);
  const value = parseCurrencyInput(amount);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (value <= 0 || value > limit) {
      setError(tm('toReserveTooMuch', { amount: `${formatCurrency(limit)} ${tc('currency')}` }));
      return;
    }
    requestId.current ??= crypto.randomUUID();
    setSaving(true);
    setError('');
    let failure: { message: string; refused: boolean } | null;
    try {
      failure = await onSubmit({ id: requestId.current, method, amount: value, date });
    } catch {
      failure = { message: tm('error'), refused: false };
    }
    setSaving(false);
    if (!failure) return;
    if (failure.refused) requestId.current = null;
    setError(failure.message);
  }

  return (
    <Modal
      open
      onClose={onClose}
      locked={saving}
      title={tm('toReserveTitle')}
      description={tm('toReserveDescription')}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>{tc('cancel')}</Button>
          <Button type="submit" form="to-reserve-form" loading={saving} loadingLabel={tc('saving')} disabled={limit <= 0} icon={<PiggyBank size={18} aria-hidden="true" />}>
            {tm('toReserveSubmit')}
          </Button>
        </>
      )}
    >
      <form id="to-reserve-form" onSubmit={submit} className="space-y-5">
        {error && <InlineAlert variant="danger">{error}</InlineAlert>}
        <Field label={tm('method')} htmlFor="to-reserve-method">
          <Select
            id="to-reserve-method"
            value={method}
            onChange={(event) => {
              const next = event.target.value as CollectedLine;
              setMethod(next);
              setAmount(formatCurrencyInput(limitOf(next)));
            }}
          >
            {withMoney.map((option) => (
              <option key={option} value={option}>{methodLabel(option)}</option>
            ))}
          </Select>
        </Field>
        <Field
          label={tm('amount')}
          htmlFor="to-reserve-amount"
          required
          hint={tm('available', { amount: `${formatCurrency(limit)} ${tc('currency')}` })}
        >
          <CurrencyInput
            id="to-reserve-amount"
            controlSize="lg"
            required
            value={amount}
            onValueChange={(next) => setAmount(parseCurrencyInput(next) > limit ? formatCurrencyInput(limit) : next)}
            trailingAddon={tc('currency')}
          />
        </Field>
        <Field label={tm('date')}>
          <DatePicker ariaLabel={tm('date')} value={date} max={businessToday} onChange={setDate} />
        </Field>
      </form>
    </Modal>
  );
}
