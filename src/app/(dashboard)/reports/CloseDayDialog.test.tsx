import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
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
  balances: [] as Read[],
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
  return { fetchCollectionBalances: pending(mocks.balances), fetchBarDayFlows: pending(mocks.flows) };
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
const both: CloseDayAmounts = { gameClub: 1_353_000, bar: 436_501, barUncounted: false, qrUncounted: false };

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
    expect(html).toContain(messages.reports.collectionMarkIncludesEarlier);
    expect(html).not.toContain('/closing-stock');
  });

  it('has no bar line for a club or day without one', () => {
    expect(render({ amounts: { ...both, bar: null } })).not.toContain('Bar (cash)');
    expect(render({ amounts: { ...both, bar: 0 } })).toContain('Bar (cash)');
  });

  it('says the day\'s bar sales are not in the sum when its stock is not counted, with a link to Closing Stock', () => {
    const html = render({ amounts: { ...both, barUncounted: true } });
    expect(html).toContain('that day’s bar sales are not in this sum');
    expect(html).toContain(`href="/closing-stock?date=${DATE}"`);
  });

  it('warns that a day\'s uncounted QR payments are not in the sum, and that a closed day has to be reopened to count them', () => {
    const html = render({ amounts: { ...both, qrUncounted: true } });
    expect(html).toContain('The QR payments of 22 December 2026 could not be counted, so they are not in this sum.');
    expect(html).toContain('a closed day has to be reopened for that');
    expect(render()).not.toContain('QR payments');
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
  const BALANCES = {
    cash: { till: 1_353_000, collected: 0 },
    bar: { till: 500_000, shownTill: 436_501, collected: 0, monthSales: 900_000 },
  };
  const unknown = { disabled: false, loading: false, amounts: null };

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
  });
  let unmount: (() => void) | undefined;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    mocks.balances.length = 0;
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
      mocks.balances[0].resolve(BALANCES);
      mocks.flows[0].resolve({ counted: false });
    });
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: { ...both, barUncounted: true } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads whether the day\'s QR payments are counted, and neither fails nor waits for long without that', async () => {
    const answer = async (entry: unknown) => {
      mocks.entry.answer = entry;
      const { length } = mocks.balances;
      const show = open(DATE);
      await act(async () => {
        mocks.balances[length].resolve(BALANCES);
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

  it('lets the day be closed with the sums unknown when the till read hangs, and drops its late answer', async () => {
    open(DATE);
    await act(async () => mocks.flows[0].resolve({ counted: true }));
    await wait(CLOSE_DAY_READ_TIMEOUT_MS - 1);
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await wait(1);
    expect(shown()).toEqual(unknown);
    await act(async () => mocks.balances[0].resolve(BALANCES));
    expect(shown()).toEqual(unknown);
  });

  it('names the sums without the note when only the bar flows fail or hang', async () => {
    const show = open(DATE);
    await act(async () => {
      mocks.balances[0].resolve(BALANCES);
      mocks.flows[0].reject(new Error('boom'));
    });
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: both });

    show('2026-12-21');
    await act(async () => mocks.balances[1].resolve(BALANCES));
    expect(shown()).toMatchObject({ disabled: true, loading: true });
    await wait(CLOSE_DAY_NOTE_TIMEOUT_MS);
    expect(shown()).toEqual({ disabled: false, loading: false, amounts: both });
  });

  it('ignores the read of a day it no longer asks about, and leaves no timer behind once shut', async () => {
    const show = open(DATE);
    show('2026-12-21');
    expect(mocks.balances.map((read) => read.date)).toEqual([DATE, '2026-12-21']);
    // The first day's timers are gone: only the second day's three run.
    expect(vi.getTimerCount()).toBe(3);
    await act(async () => mocks.balances[0].resolve({ cash: { till: 1, collected: 0 } }));
    expect(shown()).toMatchObject({ disabled: true, loading: true });

    show(null);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => mocks.balances[1].resolve(BALANCES));
    expect(mocks.dialog.current).toMatchObject({ open: false, description: null });
  });
});
