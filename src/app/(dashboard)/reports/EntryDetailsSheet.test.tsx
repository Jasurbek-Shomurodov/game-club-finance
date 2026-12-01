import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { MoneyReportActivity } from '@/lib/calculations/moneyReport';
import { entryReserveActions } from '@/lib/calculations/entryReserve';
import { EntryDetailsBody, EntryDetailsFooter, type EntryDetailsProps } from './EntryDetailsSheet';

const income: MoneyReportActivity = {
  id: 'd1',
  source: 'daily_cash',
  kind: 'income',
  category: null,
  amount: 1_700_000,
  paymentMethod: null,
  comment: 'Long evening\nfull house',
  createdAt: '2026-11-20T10:00:00Z',
  createdByName: 'Dilya',
  paymentBreakdown: { cash: 1_200_000, terminal: 500_000, card: 0, playstation: 0 },
};

const expense: MoneyReportActivity = {
  id: 'e1', source: 'expense', kind: 'expense', category: 'cleaning', amount: -100_000,
  paymentMethod: 'cash', paymentSource: 'game_club', comment: 'Mops', createdAt: '2026-11-20T11:00:00Z',
};

const METHOD_LABELS: Record<string, string> = { cash: 'Cash', terminal: 'Terminal', card: 'Card', playstation: 'PlayStation', usd: 'US dollars' };

function render(props: Partial<Omit<EntryDetailsProps, 'entry' | 'onClose'>> & { activity?: MoneyReportActivity } = {}) {
  const { activity = income, ...rest } = props;
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsBody
          entry={{ activity, date: '2026-11-20' }}
          error=""
          closedBy={null}
          canCorrectExpense={false}
          canCorrectPaymentMethod={false}
          saving={false}
          businessToday="2026-11-24"
          categoryOptions={[]}
          paymentMethodOptions={[]}
          activityTypeLabel={(item) => (item.kind === 'income' ? 'Income' : 'Expense')}
          categoryLabel={(item) => (item.kind === 'income' ? 'Daily club income' : 'Cleaning')}
          expenseCategoryLabel={(category) => category}
          paymentLabel={(method) => (method ? METHOD_LABELS[method] ?? method : '')}
          exchangeAmountLabel={() => ''}
          onCorrect={() => undefined}
          canMoveToReserve
          movedMethods={[]}
          canOpenReserve
          reservedThatDay={0}
          moving={null}
          onMoveToReserve={() => undefined}
          {...rest}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('EntryDetailsBody', () => {
  it('lists an income entry by method, and gives a member with Move to reserve an action on each method that brought money in', () => {
    const html = render();
    expect(html).toContain(messages.reports.entryReserve.methodsTitle);
    expect(html).toContain('Cash');
    expect(html).toContain('1 200 000');
    expect(html).toContain('Move Cash to reserve');
    expect(html).toContain('Move Terminal to reserve');
    // A method that moved nothing is not listed.
    expect(html).not.toContain('Move Card to reserve');
    expect(html).not.toContain('>Card<');
    // The description reads as text under the facts.
    expect(html).toContain('Long evening\nfull house');
  });

  it('gives a member without Move to reserve no reserve actions', () => {
    const html = render({ canMoveToReserve: false, reservedThatDay: 300_000 });
    expect(html).toContain('Cash');
    expect(html).not.toContain('to reserve');
    expect(html).not.toContain(messages.reports.entryReserve.reservedThatDay);
  });

  it('gives an expense no reserve actions and keeps its payment method', () => {
    const html = render({ activity: expense });
    expect(html).not.toContain('to reserve');
    expect(html).not.toContain(messages.reports.entryReserve.methodsTitle);
    expect(html).toContain(messages.reports.paymentMethod);
    expect(html).toContain('Mops');
  });

  it('says which money paid an expense', () => {
    for (const source of ['game_club', 'bar', 'collected', 'reserve'] as const) {
      const html = render({ activity: expense, moneySource: source });
      expect(html).toContain(messages.expenses.paymentSource);
      expect(html).toContain(messages.expenses.paymentSources[source]);
    }
  });

  it('shows no paid-from row without a money source', () => {
    expect(render({ activity: expense, moneySource: null })).not.toContain(messages.expenses.paymentSource);
    expect(render()).not.toContain(messages.expenses.paymentSource);
  });

  it('leads a USD-account expense with its dollars and what they count as, with no exchange rate', () => {
    const html = render({
      activity: {
        ...expense, category: 'equipment', amount: -1_082_003, paymentMethod: 'usd', comment: 'Game',
        dollars: { amount: 90, rate: 12_022.26 },
      },
    });
    expect(html).toContain('−$90');
    expect(html).toContain('Counted as 1 082 003 UZS · cost 12 022,26 per $1');
    expect(html).not.toContain(messages.reports.exchangeRate);
    expect(html).toContain('US dollars');
  });

  it('keeps the reserve actions on a closed day: closing moves no money, the database checks the till', () => {
    const html = render({ closedBy: 'Aziz' });
    expect(html).toContain(messages.reports.dayClosed);
    expect(html).toContain('Move Cash to reserve');
    expect(html).toContain('Move Terminal to reserve');
    expect(html).not.toContain('view=collected');
  });

  it('links what went into the reserve that day to the reserve history', () => {
    const html = render({ reservedThatDay: 300_000 });
    expect(html).toContain(messages.reports.entryReserve.reservedThatDay);
    expect(html).toContain('300 000');
    expect(html).toContain('href="/reserve?view=history"');
    expect(render()).not.toContain(messages.reports.entryReserve.reservedThatDay);
  });

  it('shows what went in that day plain to a member who cannot open the reserve page', () => {
    const html = render({ reservedThatDay: 300_000, canOpenReserve: false });
    expect(html).toContain(messages.reports.entryReserve.reservedThatDay);
    expect(html).toContain('300 000');
    expect(html).not.toContain('href="/reserve');
  });

  it('shows a method already in the reserve as an "In the reserve" badge instead of its action, and keeps the others movable', () => {
    const html = render({ movedMethods: ['cash'] });
    expect(html).not.toContain('Move Cash to reserve');
    expect(html).toMatch(/<span[^>]*role="img"[^>]*aria-label="Cash moved to reserve"[^>]*>.*In the reserve<\/span>/);
    expect(html).not.toMatch(/<button[^>]*aria-label="Cash moved to reserve"/);
    expect(html).toContain('Move Terminal to reserve');
    expect(html).not.toContain('aria-label="Terminal moved to reserve"');
  });

  it('holds every reserve action while a move is sent, with a spinner on the tapped one', () => {
    const idle = render();
    expect(idle).not.toMatch(/ disabled=""/);
    const html = render({ moving: 'cash' });
    const buttons = [...html.matchAll(/<button[^>]*aria-label="Move (\w+) to reserve"[^>]*>/g)];
    expect(buttons.map((match) => match[1])).toEqual(['Cash', 'Terminal']);
    for (const [button] of buttons) expect(button).toMatch(/ disabled=""/);
    expect(html).toContain('animate-spin');
  });
});

describe('EntryDetailsFooter', () => {
  it('moves every method the entry brought in', () => {
    const actions = entryReserveActions({ canMoveToReserve: true, activity: income });
    if (actions.kind !== 'open') throw new Error('expected actions');
    expect(actions.all).toEqual({ cash: 1_200_000, terminal: 500_000 });
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsFooter actions={actions} moving={null} onMoveToReserve={() => undefined} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain(messages.reports.entryReserve.moveAll);
    expect(html).not.toMatch(/ disabled=""/);
  });

  it('waits while any move from the sheet is being sent', () => {
    const actions = entryReserveActions({ canMoveToReserve: true, activity: income });
    if (actions.kind !== 'open') throw new Error('expected actions');
    const footer = (moving: 'all' | 'cash') => renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsFooter actions={actions} moving={moving} onMoveToReserve={() => undefined} />
      </NextIntlClientProvider>,
    );
    expect(footer('cash')).toMatch(/ disabled=""/);
    expect(footer('all')).toContain('aria-busy="true"');
  });

  it('moves only what is not yet moved, and waits once everything is', () => {
    const some = entryReserveActions({ canMoveToReserve: true, activity: income, moved: ['terminal'] });
    if (some.kind !== 'open') throw new Error('expected actions');
    expect(some.all).toEqual({ cash: 1_200_000 });
    const done = entryReserveActions({ canMoveToReserve: true, activity: income, moved: ['cash', 'terminal'] });
    if (done.kind !== 'open') throw new Error('expected actions');
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsFooter actions={done} moving={null} onMoveToReserve={() => undefined} />
      </NextIntlClientProvider>,
    );
    expect(html).toMatch(/ disabled=""/);
  });
});
