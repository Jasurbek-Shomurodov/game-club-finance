import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { MoneyReportActivity } from '@/lib/calculations/moneyReport';
import { entryCollectActions } from '@/lib/calculations/entryCollect';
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

const METHOD_LABELS: Record<string, string> = { cash: 'Cash', terminal: 'Terminal', card: 'Card', qr: 'QR Code', playstation: 'PlayStation', usd: 'US dollars' };

function render(props: Partial<Omit<EntryDetailsProps, 'entry' | 'onClose'>> & { activity?: MoneyReportActivity } = {}) {
  const { activity = income, ...rest } = props;
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsBody
          entry={{ activity, date: '2026-11-20' }}
          error=""
          closedBy={null}
          monthClosed={false}
          lockedByClose={false}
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
          canCollect
          collectedMethods={[]}
          reservedMethods={[]}
          collectedAmounts={{}}
          till={null}
          tillLoading={false}
          collectedThatDay={0}
          collecting={null}
          onCollect={() => undefined}
          {...rest}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('EntryDetailsBody', () => {
  it('lists an income entry by method, and gives a member who may collect a collect action on each method that brought money in', () => {
    const html = render();
    expect(html).toContain(messages.reports.entryReserve.methodsTitle);
    expect(html).toContain('Cash');
    expect(html).toContain('1 200 000');
    expect(html).toContain('aria-label="Collect Cash"');
    expect(html).toContain('aria-label="Collect Terminal"');
    // A method that moved nothing is not listed.
    expect(html).not.toContain('Collect Card');
    expect(html).not.toContain('>Card<');
    // The one-tap action collects; nothing on the sheet puts money into the reserve.
    expect(html).not.toContain('to reserve');
    // The description reads as text under the facts.
    expect(html).toContain('Long evening\nfull house');
  });

  it('gives a member who may not collect no collect actions and no day\'s collections', () => {
    const html = render({ canCollect: false, collectedThatDay: 300_000 });
    expect(html).toContain('Cash');
    expect(html).not.toContain('aria-label="Collect ');
    expect(html).not.toContain(messages.reports.entryCollect.collectedThatDay);
  });

  it('says on the income entry of a day without a terminal report that Terminal is missing', () => {
    const missing = messages.dailyCash.terminalReport.missing;
    const activity = { ...income, amount: 1_200_000, paymentBreakdown: { cash: 1_200_000, terminal: 0, card: 0, playstation: 0 } };
    expect(render({ activity, terminalMissing: true })).toContain(`>${missing}</span>`);
    expect(render({ activity })).not.toContain(missing);
    // Another entry of that day has nothing to do with it.
    expect(render({ activity: expense, terminalMissing: true })).not.toContain(missing);
  });

  it('gives an expense no collect actions and keeps its payment method', () => {
    const html = render({ activity: expense });
    expect(html).not.toContain('aria-label="Collect ');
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

  it('says a salary payment is deleted from the employee\'s salary history, and links there', () => {
    const salary: MoneyReportActivity = { ...expense, id: 's1', category: 'salary', comment: 'Izzat' };
    const html = render({ activity: salary, salaryHref: '/salaries/employees/emp-1' });
    expect(html).toContain(messages.reports.salaryPaymentProtected.replace(/'/g, '&#x27;'));
    expect(html).toContain('href="/salaries/employees/emp-1"');
    // Before the employee is known, it links to Salaries.
    expect(render({ activity: salary })).toContain('href="/salaries"');
    // An ordinary expense has no such note.
    expect(render({ activity: expense })).not.toContain('href="/salaries');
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

  it('keeps the collect actions on a closed day: closing moves no money, the database checks the till', () => {
    const html = render({ closedBy: 'Aziz', lockedByClose: true });
    expect(html).toContain(messages.reports.dayClosed);
    expect(html).toContain(messages.reports.dayClosedDetails.replace('{name}', 'Aziz'));
    expect(html).toContain('aria-label="Collect Cash"');
    expect(html).toContain('aria-label="Collect Terminal"');
  });

  it('says an expense the day\'s till did not pay can still be changed on a closed day, and lets it be corrected', () => {
    const html = render({
      activity: expense, closedBy: 'Aziz', moneySource: 'collected', canCorrectExpense: true, canCorrectPaymentMethod: true,
      categoryOptions: ['cleaning', 'repair'], paymentMethodOptions: ['cash', 'terminal'],
    });
    expect(html).toContain(messages.reports.dayClosedOtherMoney.replace('{name}', 'Aziz'));
    expect(html).not.toContain(messages.reports.dayClosedDetails.replace('{name}', 'Aziz'));
    expect(html).toContain(`aria-label="${messages.reports.category}"`);
    expect(html).toContain(`aria-label="${messages.reports.paymentMethod}"`);
  });

  it('names the closed month, not its closed day, and keeps the collect actions: moving the money changes no result (278)', () => {
    const html = render({ closedBy: 'Aziz', lockedByClose: true, monthClosed: true });
    expect(html).toContain(messages.reports.monthClosedDetails);
    expect(html).not.toContain(messages.reports.dayClosedDetails.replace('{name}', 'Aziz'));
    expect(html).toContain('aria-label="Collect Cash"');
  });

  it('corrects the date and category of what the reserve paid, and shows its method as it is', () => {
    const html = render({ activity: expense, moneySource: 'reserve', canCorrectExpense: true, canCorrectPaymentMethod: false, categoryOptions: ['cleaning', 'repair'] });
    expect(html).toContain(`aria-label="${messages.reports.category}"`);
    expect(html).not.toContain(`aria-label="${messages.reports.paymentMethod}"`);
  });

  it('links what was collected that day to the Collected page on that day', () => {
    const html = render({ collectedThatDay: 300_000 });
    expect(html).toContain(messages.reports.entryCollect.collectedThatDay);
    expect(html).toContain('300 000');
    expect(html).toContain('href="/collected?from=2026-11-20&amp;to=2026-11-20"');
    expect(render()).not.toContain(messages.reports.entryCollect.collectedThatDay);
    // No card says what went into the reserve that day any more.
    expect(render({ collectedThatDay: 300_000 })).not.toContain('href="/reserve');
  });

  it('shows a collected method as a "Collected" badge instead of its action, and keeps the others collectable', () => {
    const html = render({ collectedMethods: ['cash'] });
    expect(html).not.toContain('aria-label="Collect Cash"');
    expect(html).toMatch(/<span[^>]*role="img"[^>]*aria-label="Cash collected"[^>]*>.*Collected<\/span>/);
    expect(html).not.toMatch(/<button[^>]*aria-label="Cash collected"/);
    expect(html).toContain('aria-label="Collect Terminal"');
    expect(html).not.toContain('aria-label="Terminal collected"');
  });

  it('shows a method in the reserve as "In the reserve", read-only, with no collect action', () => {
    const html = render({ reservedMethods: ['cash'], collectedMethods: ['cash'] });
    expect(html).not.toContain('aria-label="Collect Cash"');
    expect(html).toMatch(/<span[^>]*role="img"[^>]*aria-label="Cash moved to reserve"[^>]*>.*In the reserve<\/span>/);
    expect(html).not.toContain('aria-label="Cash collected"');
    expect(html).toContain('aria-label="Collect Terminal"');
  });

  it('gives a method the till holds nothing more of a muted "Money collected" badge and no action', () => {
    const html = render({ till: { cash: 0, terminal: 500_000 } });
    expect(html).not.toContain('aria-label="Collect Cash"');
    expect(html).toMatch(/<span[^>]*role="img"[^>]*aria-label="Cash: money collected"[^>]*>Money collected<\/span>/);
    expect(html).toContain('aria-label="Collect Terminal"');
    // A collected method keeps its own badge, whatever the till holds.
    const collected = render({ till: { cash: 0, terminal: 0 }, collectedMethods: ['cash'] });
    expect(collected).toContain('aria-label="Cash collected"');
    expect(collected).not.toContain('aria-label="Cash: money collected"');
    expect(collected).toContain('aria-label="Terminal: money collected"');
  });

  it('offers no more of a method than its day\'s net, and says what a collect takes when that is less than the row', () => {
    // The day's cash salaries took 682 000 of the entry's 1 200 000 cash; the till also holds an earlier day's cash.
    const day = { left: { cash: 518_000, terminal: 500_000 }, collected: {} };
    const html = render({ till: { cash: 3_000_000, terminal: 500_000 }, day });
    expect(html).toContain('aria-label="Collect Cash"');
    expect(html).toContain('To collect: 518 000 UZS');
    // The terminal's whole part is due: no extra line.
    expect(html.match(/To collect:/g)).toHaveLength(1);
    // What the day's collections already took comes off.
    expect(render({ day: { left: day.left, collected: { cash: 18_000 } } })).toContain('To collect: 500 000 UZS');
    expect(render()).not.toContain('To collect:');
  });

  describe('on a day with a QR amount', () => {
    // Square, 26 December 2026.
    const qrEntry = (terminal: number, qr: number): MoneyReportActivity => ({ ...income, amount: 1_848_000 + terminal + qr, paymentBreakdown: { cash: 1_848_000, terminal, card: 0, playstation: 0, qr } });
    const labels = (html: string) => [...html.matchAll(/truncate text-gray-700">([^<]+)</g)].map(([, name]) => name);

    it('lists Terminal and QR apart with their own amounts, and collects them together under both names', () => {
      const day = { left: { cash: 1_368_000, terminal: 898_500 }, collected: {} };
      const html = render({ activity: qrEntry(120_000, 778_500), day });
      expect(labels(html)).toEqual(['Cash', 'Terminal', 'QR Code']);
      for (const amount of ['120 000', '778 500']) expect(html).toContain(amount);
      expect(html).toContain('<p>Terminal + QR Code</p>');
      expect(html).toContain('To collect: 898 500 UZS');
      expect(html.match(/aria-label="Collect [^"]+"/g)).toEqual(['aria-label="Collect Cash"', 'aria-label="Collect Terminal + QR Code"']);
      const actions = entryCollectActions({ canCollect: true, activity: qrEntry(120_000, 778_500), day });
      expect(actions).toMatchObject({ kind: 'open', all: { cash: 1_368_000, terminal: 898_500 } });
    });

    it('says both when Terminal itself had nothing, and what its expenses left', () => {
      const html = render({ activity: qrEntry(0, 778_500), day: { left: { cash: 1_848_000, terminal: 678_500 }, collected: {} } });
      expect(labels(html)).toEqual(['Cash', 'QR Code']);
      expect(html).toContain('<p>Terminal + QR Code</p>');
      expect(html).toContain('To collect: 678 500 UZS');
    });

    it('has one badge for both once collected or in the reserve, and no such line for who may not collect', () => {
      expect(render({ activity: qrEntry(120_000, 778_500), collectedMethods: ['terminal'] })).toContain('aria-label="Terminal + QR Code collected"');
      expect(render({ activity: qrEntry(120_000, 778_500), reservedMethods: ['terminal'] })).toContain('aria-label="Terminal + QR Code moved to reserve"');
      expect(render({ activity: qrEntry(120_000, 778_500), canCollect: false })).not.toContain('Terminal + QR Code');
    });

    it('is as before when no QR money came in', () => {
      const html = render({ activity: qrEntry(120_000, 0) });
      expect(labels(html)).toEqual(['Cash', 'Terminal']);
      expect(html).toContain('aria-label="Collect Terminal"');
      expect(html).not.toContain('QR');
      expect(html).not.toContain('To collect:');
    });
  });

  it('gives a method whose day\'s net is zero or less no action and no badge', () => {
    const html = render({ day: { left: { cash: -50_000, terminal: 500_000 }, collected: {} } });
    expect(html).not.toContain('aria-label="Collect Cash"');
    expect(html).not.toContain('aria-label="Cash collected"');
    expect(html).not.toContain('aria-label="Cash: money collected"');
    expect(html).toContain('aria-label="Collect Terminal"');
  });

  it('holds every collect action while the till is read', () => {
    const buttons = [...render({ tillLoading: true }).matchAll(/<button[^>]*aria-label="Collect (\w+)"[^>]*>/g)];
    expect(buttons.map((match) => match[1])).toEqual(['Cash', 'Terminal']);
    for (const [button] of buttons) expect(button).toMatch(/ disabled=""/);
  });

  it('holds every collect action while a collect is sent, with a spinner on the tapped one', () => {
    const idle = render();
    expect(idle).not.toMatch(/ disabled=""/);
    const html = render({ collecting: 'cash' });
    const buttons = [...html.matchAll(/<button[^>]*aria-label="Collect (\w+)"[^>]*>/g)];
    expect(buttons.map((match) => match[1])).toEqual(['Cash', 'Terminal']);
    for (const [button] of buttons) expect(button).toMatch(/ disabled=""/);
    expect(html).toContain('animate-spin');
  });
});

describe('EntryDetailsFooter', () => {
  const footer = (actions: ReturnType<typeof entryCollectActions>, collecting: 'all' | 'cash' | null = null, waiting = false) => {
    if (actions.kind !== 'open') throw new Error('expected actions');
    return renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}>
        <EntryDetailsFooter actions={actions} collecting={collecting} waiting={waiting} onCollect={() => undefined} />
      </NextIntlClientProvider>,
    );
  };

  it('collects every method the entry brought in', () => {
    const actions = entryCollectActions({ canCollect: true, activity: income });
    if (actions.kind !== 'open') throw new Error('expected actions');
    expect(actions.all).toEqual({ cash: 1_200_000, terminal: 500_000 });
    const html = footer(actions);
    expect(html).toContain(messages.reports.entryCollect.collectAll);
    expect(html).not.toMatch(/ disabled=""/);
  });

  it('waits while any collect from the sheet is being sent, or the till is read', () => {
    const actions = entryCollectActions({ canCollect: true, activity: income });
    expect(footer(actions, 'cash')).toMatch(/ disabled=""/);
    expect(footer(actions, null, true)).toMatch(/ disabled=""/);
    expect(footer(actions, 'all')).toContain('aria-busy="true"');
  });

  it('collects only what is neither collected nor in the reserve, and waits once nothing is left', () => {
    const some = entryCollectActions({ canCollect: true, activity: income, collected: ['terminal'] });
    if (some.kind !== 'open') throw new Error('expected actions');
    expect(some.all).toEqual({ cash: 1_200_000 });
    expect(footer(entryCollectActions({ canCollect: true, activity: income, collected: ['terminal'], reserved: ['cash'] }))).toMatch(/ disabled=""/);
    expect(footer(entryCollectActions({ canCollect: true, activity: income, collected: ['cash', 'terminal'] }))).toMatch(/ disabled=""/);
    expect(footer(entryCollectActions({ canCollect: true, activity: income, till: { cash: 0, terminal: 0 } }))).toMatch(/ disabled=""/);
  });

  it('collects only each method\'s day\'s net left', () => {
    const actions = entryCollectActions({ canCollect: true, activity: income, day: { left: { cash: 518_000, terminal: 0 }, collected: {} } });
    if (actions.kind !== 'open') throw new Error('expected actions');
    expect(actions.all).toEqual({ cash: 518_000 });
    expect(footer(actions)).not.toMatch(/ disabled=""/);
  });

  it('collects only what the till can still give, and the rest of a part an earlier collect took some of', () => {
    const actions = entryCollectActions({ canCollect: true, activity: income, stored: { cash: 200_000 }, till: { cash: 5_000_000, terminal: 300_000 } });
    if (actions.kind !== 'open') throw new Error('expected actions');
    expect(actions.all).toEqual({ cash: 1_000_000, terminal: 300_000 });
  });
});
