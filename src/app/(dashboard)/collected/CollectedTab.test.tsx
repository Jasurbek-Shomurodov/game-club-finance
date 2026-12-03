import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { summarizeCollectedMoneyThrough, type CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import CollectedTab from './CollectedTab';

const move = (values: Partial<CollectedMoneyMove>): CollectedMoneyMove => ({
  kind: 'collect',
  id: 'r1',
  date: '2026-11-03',
  method: 'cash',
  amount: 0,
  comment: null,
  createdBy: 'u1',
  createdAt: '2026-11-03T10:00:00Z',
  ...values,
});

const moves = [
  move({ id: 'r1', date: '2026-11-02', method: 'cash', amount: 2_000_000, comment: 'for 3 days' }),
  move({ id: 'r1', date: '2026-11-02', method: 'playstation', amount: 500_000 }),
  move({ kind: 'expense', id: 'e1', date: '2026-11-03', method: 'cash', amount: -1_500_000, createdBy: 'u2' }),
  move({ id: 'r2', date: '2026-11-04', method: 'terminal', amount: 1_000_000, createdBy: null }),
  move({ kind: 'reserve', id: 'v1', date: '2026-11-05', method: 'terminal', amount: -200_000 }),
];

const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };

function render(props: { moves?: CollectedMoneyMove[]; isOwner?: boolean; loading?: boolean; range?: { from: string; to: string }; showBar?: boolean } = {}) {
  const list = props.moves ?? moves;
  const range = props.range ?? NOVEMBER;
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CollectedTab
          summary={summarizeCollectedMoneyThrough(list, range)}
          moves={list}
          range={range}
          collectorNames={new Map([['u1', 'Dilya'], ['u2', 'Aziz']])}
          enabledPaymentMethods={['cash', 'terminal']}
          showBar={props.showBar}
          loading={props.loading ?? false}
          isOwner={props.isOwner ?? true}
          businessToday="2026-11-19"
          onUndo={() => undefined}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('CollectedTab', () => {
  it('shows what is still held, each collector and every collection', () => {
    const html = render();
    expect(html).toContain('Still with the collector');
    expect(html).toContain('By collector');
    expect(html).toContain('Dilya');
    // A collection with no known collector is listed under the fallback name.
    expect(html).toContain(messages.reports.unknownCreator);
    expect(html).toContain('for 3 days');
    // PlayStation is not enabled but carries collected money, so it keeps its column.
    expect(html).toContain('PlayStation');
    expect(html).toContain('Collections (2)');
    expect(html).toContain('All movements (4)');
    expect(html).toContain('Give back to the kassa');
    // Moving money on is the page's "With the collector now" card, not the list's.
    expect(html).not.toContain('Move to reserve');
  });

  it('lists only the collections and movements dated within the period', () => {
    const html = render({ range: { from: '2026-11-03', to: '2026-11-30' } });
    // 2 Nov's collect is before the period: neither listed nor counted.
    expect(html).not.toContain('for 3 days');
    expect(html).toContain('Collections (1)');
    expect(html).toContain('All movements (3)');
  });

  it('splits what the period collected by its own moves, while still held stays the end balance', () => {
    // 4 - 30 Nov: 1 000 000 terminal collected, 200 000 of it to the reserve, 800 000 left (80%).
    // The end balance also holds 2 Nov's cash and PlayStation: 1 800 000, which would read 90%.
    const html = render({ range: { from: '2026-11-04', to: '2026-11-30' } });
    expect(html).toContain('aria-label="Total taken: Moved to the reserve 20%, Still with the collector 80%"');
    expect(html).toContain('1 800 000');
  });

  it('hides owner actions from a collector', () => {
    const html = render({ isOwner: false });
    expect(html).not.toContain('Give back to the kassa');
  });

  it('shows the empty state and no collector list without collections', () => {
    const html = render({ moves: [] });
    expect(html).toContain(messages.reports.collectedEmpty);
    expect(html).not.toContain('By collector');
    expect(html).toContain('Nothing left to pay out or move to the reserve');
  });

  it('shows skeletons while loading', () => {
    const html = render({ loading: true });
    expect(html).not.toContain('By collector');
    expect(html).not.toContain('for 3 days');
  });

  it('shows the bar on a line of its own, never inside a Game Club total (201)', () => {
    const withBar = [
      move({ id: 'r1', date: '2026-11-02', method: 'cash', amount: 2_000_000 }),
      move({ id: 'r1', date: '2026-11-02', method: 'bar', amount: 700_000 }),
      move({ kind: 'expense', id: 'e1', date: '2026-11-03', method: 'bar', amount: -300_000 }),
    ];
    const html = render({ moves: withBar, showBar: true });
    // The bar's column and its own figures (collected, and still held in the card's helper).
    expect(html).toContain('>Bar<');
    expect(html).toContain('700 000');
    expect(html).toContain('400 000');
    // Game Club totals stay Game Club money alone: never 2 700 000 or 2 400 000.
    expect(html).toContain('2 000 000');
    expect(html).not.toContain('2 700 000');
    expect(html).not.toContain('2 400 000');
    // Without the bar line nothing of it shows.
    expect(render({ moves: withBar.slice(0, 1) })).not.toContain('>Bar<');
  });
});
