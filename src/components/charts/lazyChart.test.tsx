import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';

const mocks = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: mocks.report }));
import { ChartLoadNote, loadChart } from './lazyChart';

const Chart = () => null;
const failure = new Error('Loading chunk 2925 failed.');

beforeEach(() => { vi.useFakeTimers(); mocks.report.mockReset(); });
afterEach(() => vi.useRealTimers());

describe('loadChart', () => {
  it('gives the chart, or the module whose default it is', async () => {
    const load = vi.fn().mockResolvedValue(Chart);
    expect(await loadChart(load)).toBe(Chart);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await loadChart(async () => ({ default: Chart }))).toEqual({ default: Chart });
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it('asks again after a pause, and records nothing when that works', async () => {
    const load = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(Chart);
    const loaded = loadChart(load);
    await vi.advanceTimersByTimeAsync(500);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(await loaded).toBe(Chart);
    expect(load).toHaveBeenCalledTimes(2);
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it('gives the note and one record when it fails twice, never a rejection', async () => {
    const load = vi.fn().mockRejectedValue(failure);
    const loaded = loadChart(load);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await loaded).toBe(ChartLoadNote);
    expect(load).toHaveBeenCalledTimes(2);
    expect(mocks.report.mock.calls).toEqual([['chart', failure]]);
  });
});

describe('ChartLoadNote', () => {
  it.each([['en', en], ['ru', ru], ['uz', uz]])('says it in %s', (locale, messages) => {
    const html = renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={messages}><ChartLoadNote /></NextIntlClientProvider>);
    expect(html).toContain(messages.charts.loadFailed);
  });
});
