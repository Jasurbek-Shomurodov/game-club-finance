import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import type { DayCloseLedger } from '@/lib/calculations/dayCloseMoney';
import messages from '@/messages/en.json';
import { CLOSE_DAY_NOTE_TIMEOUT_MS, CLOSE_DAY_READ_TIMEOUT_MS, CloseDayDetails, CloseDayDialog, type CloseDayAmounts } from './CloseDayDialog';

interface Read {
  date: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}
interface DialogProps {
  open: boolean;
  confirmDisabled: boolean;
  description: ReactElement<{ date: string; loading: boolean; amounts: CloseDayAmounts | null }> | null;
}

const mocks = vi.hoisted(() => ({
  ledgers: [] as Read[],
  /** The tills answer at once unless a test holds them. */
  balances: { answer: null as unknown },
  flows: [] as Read[],
  /** The day's cash entry answers at once unless a test holds it. */
  entry: { answer: null as unknown },
  dialog: { current: null as unknown },
}));
vi.mock('@/lib/repositories/dailyCash', () => ({ fetchDailyCashEntry: async () => (mocks.entry.answer instanceof Promise ? mocks.entry.answer : mocks.entry.answer ?? null) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/supabase/moneyCollections', () => {
  const pending = (list: Read[]) => (_supabase: unknown, _clubId: string, date: string) => (
    new Promise((resolve, reject) => { list.push({ date, resolve, reject }); }));
  return { fetchDayCloseLedger: pending(mocks.ledgers), fetchCollectionBalances: async () => mocks.balances.answer, fetchBarDayFlows: pending(mocks.flows) };
});
// The dialog's own props are what is checked: the repo has no DOM test environment to draw a modal in.
vi.mock('@/components/PresentationFoundation', async (original) => ({
  ...await original<typeof import('@/components/PresentationFoundation')>(),
  ConfirmDialog: (props: unknown) => {
    mocks.dialog.current = props;
    return null;
  },
}));

const DATE = '2026-12-22';
const both: CloseDayAmounts = { gameClub: 1_353_000, bar: 436_501, openDays: [], rest: { gameClub: 0, bar: 0 }, barUncounted: false, qrUncounted: false, terminalMissing: false };

function render(props: { loading?: boolean; amounts?: CloseDayAmounts | null } = {}) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CloseDayDetails date={DATE} loading={props.loading ?? false} amounts={props.amounts === undefined ? both : props.amounts} />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('CloseDayDetails', () => {
  it('names the Game Club money and the bar\'s cash on lines of their own, never added together', () => {
    const html = render();
    expect(html).toContain('Game Club');
    expect(html).toContain('1 353 000');
    expect(html).toContain('Bar (cash)');
    expect(html).toContain('436 501');
    expect(html).not.toContain('1 789 501');
    expect(html).not.toContain(messages.reports.collectionMarkNotIncluded);
    expect(html).not.toContain('/closing-stock');
  });

  it('has no bar line for a club or day without one', () => {
    expect(render({ amounts: { ...both, bar: null } })).not.toContain('Bar (cash)');
    expect(render({ amounts: { ...both, bar: 0 } })).toContain('Bar (cash)');
  });

  it('names what stays in the till: each open day, then the rest, with the sides never added', () => {
    const text = render({ amounts: {
      ...both,
      openDays: [{ date: '2026-12-20', gameClub: 2_000_000, bar: 60_000 }, { date: '2026-12-21', gameClub: 1_555_000, bar: 0 }],
      rest: { gameClub: 0, bar: 9_190_000 },
    } }).replace(/<[^>]*>/g, '|');
    const order = [
      'Not included, stays in the kassa', '20 December 2026', '2 000 000', '60 000', '21 December 2026', '1 555 000',
      'Other bar money, from before', '9 190 000', messages.reports.collectionMarkNotIncludedHint,
    ].map((part) => text.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).not.toContain('2 060 000');
    expect(text).not.toContain('Other Game Club money');
    expect(render({ amounts: { ...both, rest: { gameClub: 40_000, bar: 0 } } })).toContain('Other Game Club money');
  });

  it('says the day\'s bar sales are not in the sum when its stock is not counted, with a link to Closing Stock', () => {
    const html = render({ amounts: { ...both, barUncounted: true } });
    expect(html).toContain('so not all of that day’s bar sales are in this sum');
    expect(html).toContain(`href="/closing-stock?date=${DATE}"`);
  });

  it('warns that a day\'s uncounted QR payments are not in the sum, and that a closed day has to be reopened to count them', () => {
    const html = render({ amounts: { ...both, qrUncounted: true } });
    expect(html).toContain('The QR payments of 22 December 2026 could not be counted, so they are not in this sum.');
    expect(html).toContain('a closed day has to be reopened for that');
    expect(render()).not.toContain('QR payments');
  });

  it('warns that Terminal is saved as 0 without an approved report, and that a photo can be approved after closing', () => {
    const html = render({ amounts: { ...both, terminalMissing: true } });
    expect(html).toContain('No terminal report of 22 December 2026 was approved, so its Terminal will be saved as 0. The day can be closed.');
    expect(html).toContain('with the caption /terminal 22.12.2026 can still be approved there after closing');
    expect(render()).not.toContain('No terminal report');
  });

  it('says the sums are unknown after a failed read, and shows none while loading', () => {
    const failed = render({ amounts: null });
    expect(failed).toContain(messages.reports.collectionMarkUnknown);
    expect(failed).not.toContain('Bar (cash)');
    const loading = render({ loading: true });
    expect(loading.match(/skeleton /g)).toHaveLength(2);
    expect(loading).not.toContain('1 353 000');
  });
});

describe('CloseDayDialog', () => {
  // The probe renders nothing, so React DOM needs only a bare container and the window fields its commit phase reads.
  const CONTAINER = {
    nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
    addEventListener() {}, removeEventListener() {},
  } as unknown as Element;
  const barTill = (till: number) => ({ bar: { till, shownTill: till, collected: 0, monthSales: 0 } });
  /** The day's own 1 353 000 cash and `bar`, all still in the till. */
  const ledgerOf = (bar: number, date = DATE): DayCloseLedger => ({
    lines: {
      cash: [{ day: date, net: 1_353_000, collected: 0, collectedOwn: 0, balance: 1_353_000 }], terminal: [], card: [], playstation: [],
      bar: bar === 0 ? [] : [{ day: date, net: bar, collected: 0, collectedOwn: 0, balance: bar }],
    },
    carried: 0, closed: [], requests: { gameClub: [], bar: [] },
  });
  const LEDGER = ledgerOf(436_501);
  const unknown = { disabled: false, loading: false, amounts: null };

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
  });
  let unmount: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.balances.answer = barTill(500_000);
  });
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    mocks.ledgers.length = 0;
    mocks.flows.length = 0;
    mocks.entry.answer = null;
    vi.useRealTimers();
  });

  function open(date: string) {
    const root = createRoot(CONTAINER);
    const show = (next: string | null) => act(() => root.render(
      <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <CloseDayDialog clubId="club" date={next} onCancel={() => undefined} onConfirm={() => undefined} />
        </NextIntlClientProvider>
      </AppLocaleContext.Provider>,
    ));
    show(date);
    unmount = () => act(() => root.unmount());
    return show;
  }
  const shown = () => {
    const { confirmDisabled, description } = mocks.dialog.current as DialogProps;
    return { disabled: confirmDisabled, loading: description?.props.loading, amounts: description?.props.amounts };
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('waits for the sums, then names them with the not-counted note', async () => {
    open(DATE);
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await act(async () => {
      mocks.ledgers[0].resolve(LEDGER);
      mocks.flows[0].resolve({ counted: false });
    });
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: { ...both, barUncounted: true } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads whether the day\'s QR payments are counted, and neither fails nor waits for long without that', async () => {
    const answer = async (entry: unknown) => {
      mocks.entry.answer = entry;
      const { length } = mocks.ledgers;
      const show = open(DATE);
      await act(async () => {
        mocks.ledgers[length].resolve(LEDGER);
        mocks.flows[length].resolve({ counted: true });
      });
      return show;
    };
    await answer({ qr_kind: 'auto', qr_income: null });
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: { ...both, qrUncounted: true } });
    for (const entry of [{ qr_kind: 'auto', qr_income: 0 }, { qr_kind: 'manual', qr_income: 5 }, { qr_kind: null, qr_income: null }]) {
      unmount?.();
      await answer(entry);
      expect(shown().amounts).toEqual(both);
    }
    unmount?.();
    await answer(new Promise(() => undefined));
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await wait(CLOSE_DAY_NOTE_TIMEOUT_MS);
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: both });
  });

  it('lets a day without an approved terminal report be closed, and says so only of such a day', async () => {
    for (const [entry, terminalMissing] of [
      [{ terminal_kind: 'missing', terminal_income: 0 }, true], [{ terminal_kind: 'report', terminal_income: 0 }, false], [{ terminal_kind: null, terminal_income: 0 }, false], [null, false],
    ] as const) {
      mocks.entry.answer = entry;
      const { length } = mocks.ledgers;
      open(DATE);
      await act(async () => {
        mocks.ledgers[length].resolve(LEDGER);
        mocks.flows[length].resolve({ counted: true });
      });
      expect(shown()).toEqual({ disabled: false, loading: false, amounts: { ...both, terminalMissing } });
      unmount?.();
    }
  });

  it('shows the bar line whenever there is bar cash to collect, and at zero only for a club whose bar holds or sold something', async () => {
    const answer = async (balances: unknown, bar: number) => {
      mocks.balances.answer = balances;
      const { length } = mocks.ledgers;
      open(DATE);
      await act(async () => {
        mocks.ledgers[length].resolve(ledgerOf(bar));
        mocks.flows[length].resolve({ counted: true });
      });
      const { amounts } = shown();
      unmount?.();
      return amounts?.bar;
    };
    expect(await answer(barTill(500_000), 0)).toBe(0);
    expect(await answer(barTill(0), 0)).toBeNull();
    expect(await answer(Promise.reject(new Error('down')), 436_501)).toBe(436_501);
  });

  it('keeps the bar line and the not-counted warning when the tills cannot be read in time but the day\'s bar flows can', async () => {
    const close = async (date: string, flows: unknown) => {
      const { length } = mocks.ledgers;
      open(date);
      await act(async () => {
        mocks.ledgers[length].resolve(ledgerOf(0, date));
        mocks.flows[length].resolve(flows);
      });
      await wait(CLOSE_DAY_NOTE_TIMEOUT_MS);
      const { amounts } = shown();
      unmount?.();
      return amounts;
    };
    for (const till of [Promise.reject(new Error('down')), new Promise(() => undefined)]) {
      mocks.balances.answer = till;
      expect(await close(DATE, { counted: false })).toMatchObject({ bar: 0, barUncounted: true });
      expect(await close(DATE, { counted: true })).toMatchObject({ bar: 0, barUncounted: false });
      // Neither read, or a day before bar money was collected: no line.
      expect(await close(DATE, null)).toMatchObject({ bar: null, barUncounted: false });
      expect(await close('2026-11-30', { counted: false })).toMatchObject({ bar: null, barUncounted: false });
    }
  });

  it('lets the day be closed with the sums unknown when the read of the day\'s money hangs, and drops its late answer', async () => {
    open(DATE);
    await act(async () => mocks.flows[0].resolve({ counted: true }));
    await wait(CLOSE_DAY_READ_TIMEOUT_MS - 1);
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await wait(1);
    expect(shown()).toEqual(unknown);
    await act(async () => mocks.ledgers[0].resolve(LEDGER));
    expect(shown()).toEqual(unknown);
  });

  it('names the sums without the note when only the bar flows fail or hang', async () => {
    const show = open(DATE);
    await act(async () => {
      mocks.ledgers[0].resolve(LEDGER);
      mocks.flows[0].reject(new Error('boom'));
    });
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: both });

    show('2026-12-21');
    await act(async () => mocks.ledgers[1].resolve(ledgerOf(436_501, '2026-12-21')));
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await wait(CLOSE_DAY_NOTE_TIMEOUT_MS);
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: both });
  });

  it('ignores the read of a day it no longer asks about, and leaves no timer behind once shut', async () => {
    const show = open(DATE);
    show('2026-12-21');
    expect(mocks.ledgers.map((read) => read.date)).toEqual([DATE, '2026-12-21']);
    // The first day's timers are gone: only the second day's four run.
    expect(vi.getTimerCount()).toBe(4);
    await act(async () => mocks.ledgers[0].resolve(ledgerOf(1)));
    expect(shown()).toMatchObject({ disabled: true, loading: true });

    show(null);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => mocks.ledgers[1].resolve(LEDGER));
    expect(mocks.dialog.current).toMatchObject({ open: false, description: null });
  });
});
