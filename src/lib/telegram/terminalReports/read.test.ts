import { afterEach, describe, expect, it, vi } from 'vitest';
import { providerFromEnv } from 'hoggish-assistant/server';
import type { TerminalReportPhoto } from './prompt';
import { createTerminalReportReader } from './read';

const FREE = { ASSISTANT_PROVIDER: 'gemini', GEMINI_API_KEY: 'test', ASSISTANT_ALLOW_FREE_GEMINI: 'true' };
const IMAGE = new Uint8Array([1, 2, 3]);

type Report = TerminalReportPhoto['reports'][number];
const card = (fields: Partial<Report> = {}): Report => ({
  reportNumber: 12, kind: 'z', openedAt: '14:00:05', closedAt: '2026-01-06T03:10:20',
  cashSales: 0, cardSales: 40_000, cashReturns: 0, cardReturns: 0, totalReceived: null, grossCash: null, grossCard: null, ...fields,
});
const answer = (reports: Report[], terminalNumber: string | null = '1000000001') => ({
  output: { terminalNumber, reports }, usage: { inputTokens: 1_000, outputTokens: 100 },
});

type Options = Parameters<NonNullable<Parameters<typeof createTerminalReportReader>[1]>>[0];
/** A model that gives these answers in turn; an error is thrown. */
function answers(...list: (ReturnType<typeof answer> | Error)[]) {
  return vi.fn(async (options: Options) => {
    void options;
    const next = list.shift();
    if (!next || next instanceof Error) throw next ?? new Error('no more answers');
    return next;
  });
}
const modelOf = (generate: ReturnType<typeof answers>, call: number) => (generate.mock.calls[call][0].model as { modelId: string }).modelId;

afterEach(() => vi.restoreAllMocks());

describe('createTerminalReportReader', () => {
  it('is off without a key, and on the free tier without its opt-in', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(createTerminalReportReader({ ASSISTANT_PROVIDER: 'gemini' })).toBeNull();
    expect(log).not.toHaveBeenCalled();
    expect(createTerminalReportReader({ ...FREE, ASSISTANT_ALLOW_FREE_GEMINI: undefined })).toBeNull();
    expect(createTerminalReportReader({ ...FREE, ASSISTANT_ALLOW_FREE_GEMINI: 'false' })).toBeNull();
    expect(createTerminalReportReader(FREE)).not.toBeNull();
    // A paid model needs no opt-in.
    expect(createTerminalReportReader({ ASSISTANT_PROVIDER: 'gemini', GEMINI_API_KEY: 'test', ASSISTANT_MODEL: 'paid-model' })).not.toBeNull();
  });

  it('reads a photo twice with one model and returns what both readings have', async () => {
    const generate = answers(answer([card()], '1000 000001'), answer([card({ closedAt: '03:10:20', cashSales: null })]));
    const reading = await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({
      reports: [{ terminalNumber: '1000000001', reportNumber: 12, cardSales: 40_000, closedAt: '03:10:20', cashSales: null }],
      confirmed: true,
      usage: { inputTokens: 2_000, outputTokens: 200 },
      failures: [],
      droppedReports: [],
      unnumberedReports: 0,
    });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(modelOf(generate, 1)).toBe(modelOf(generate, 0));
    expect(reading.model).toBe(modelOf(generate, 0));
    expect(generate.mock.calls[0][0].messages[0].content).toEqual([
      { type: 'file', mediaType: 'image/jpeg', data: IMAGE },
      expect.objectContaining({ type: 'text' }),
    ]);
  });

  it('is unsure when the readings differ in an amount or in the reports', async () => {
    for (const second of [[card({ cardSales: 46_000 })], [card(), card({ reportNumber: 11 })], []]) {
      const generate = answers(answer([card()]), answer(second));
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'readings_differ' });
      expect(generate).toHaveBeenCalledTimes(2);
    }
  });

  it('is unsure after one reading of a photo without a report', async () => {
    const generate = answers(answer([], null));
    expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'no_report' });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('names the reports it leaves out', async () => {
    const cut = card({ reportNumber: 11, cardSales: null, cardReturns: null });
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    // Only one of the readings saw the second report.
    expect(await read(answer([card(), cut]), answer([card()]))).toMatchObject({ reports: [{ reportNumber: 12 }], droppedReports: [11] });
    expect(await read(answer([card()]), answer([card(), cut]))).toMatchObject({ reports: [{ reportNumber: 12 }], droppedReports: [11] });
    expect(await read(answer([card()]), answer([card({ cardSales: 46_000 }), card({ reportNumber: 11 })])))
      .toMatchObject({ unsure: 'readings_differ', droppedReports: [12, 11] });
    expect(await read(answer([cut, card({ reportNumber: null })]))).toMatchObject({ unsure: 'no_report', droppedReports: [11] });
    // What a failed model saw is not carried over.
    expect(await read(answer([card(), cut]), new Error('down'), answer([card()]), answer([card()]))).toMatchObject({ confirmed: true, droppedReports: [] });
  });

  it('does not confirm a photo with a report whose number it cannot read', async () => {
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    const unreadable = card({ reportNumber: null });
    // One card seen by both readings is one report, and one reading is enough to know of it.
    for (const [first, second] of [[[card(), unreadable], [card(), unreadable]], [[card(), unreadable], [card()]], [[card()], [card(), card({ reportNumber: 0 })]]]) {
      expect(await read(answer(first), answer(second)))
        .toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: false, unnumberedReports: 1, droppedReports: [] });
    }
    expect(await read(answer([unreadable, unreadable]))).toMatchObject({ unsure: 'no_report', unnumberedReports: 2 });
    // What a failed model saw is not carried over.
    expect(await read(answer([card(), unreadable]), new Error('down'), answer([card()]), answer([card()]))).toMatchObject({ confirmed: true, unnumberedReports: 0 });
  });

  it('takes no report with a number a terminal cannot have', async () => {
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    const absurd = card({ reportNumber: 3_000_000_000 });
    expect(await read(answer([absurd]))).toMatchObject({ unsure: 'no_report', unnumberedReports: 1, droppedReports: [] });
    expect(await read(answer([card(), absurd]), answer([card(), absurd]))).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: false, droppedReports: [] });
  });

  it.each([[1, 1, false], [0, 1, false], [-3, 1, false], [Number.NaN, 1, false], [Number.POSITIVE_INFINITY, 1, false], [1.9, 1, false], [2.5, 2, true], [3, 3, true]])(
    'asked for %d readings makes %d, confirmed: %s',
    async (reads, calls, confirmed) => {
      const generate = answers(answer([card()]), answer([card()]), answer([card()]));
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg', { reads })).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed });
      expect(generate).toHaveBeenCalledTimes(calls);
    },
  );

  it('drops a card cut off by the edge, and a time it cannot read', async () => {
    const cut = card({ reportNumber: 11, cardSales: null, cardReturns: null });
    const generate = answers(answer([card({ openedAt: '14:0', closedAt: '2026-02-31T03:10:20' }), cut]), answer([card()]));
    expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg'))
      .toMatchObject({ reports: [{ reportNumber: 12, openedAt: null, closedAt: null }] });
  });

  it('turns around the day-first dates of a printed report, and takes none that cannot be', async () => {
    const read = (openedAt: string, closedAt: string) => {
      const slip = answer([card({ openedAt, closedAt })]);
      return createTerminalReportReader(FREE, answers(slip, slip))!(IMAGE, 'image/jpeg');
    };
    expect(await read('01-02-2026 17:20:05', '02-02-2026T11:05:40')).toMatchObject({ reports: [{ openedAt: '2026-02-01T17:20:05', closedAt: '2026-02-02T11:05:40' }] });
    // A month that is not one, a day that is not in the month, and a date without its clock time.
    for (const time of ['01-13-2026 11:05:40', '31-02-2026 11:05:40', '02-02-2026']) expect(await read('17:20:05', time), time).toMatchObject({ reports: [{ closedAt: null }] });
  });

  it('takes the whole sums of a printed report, and refuses one with a fraction instead of rounding it', async () => {
    const read = (cardSales: number) => {
      const slip = answer([card({ cardSales, totalReceived: cardSales })]);
      return createTerminalReportReader(FREE, answers(slip, slip))!(IMAGE, 'image/jpeg');
    };
    expect(await read(Number('40000.00'))).toMatchObject({ reports: [{ cardSales: 40_000 }], confirmed: true });
    expect(await read(40_000.5)).toMatchObject({ unsure: 'readings_differ', droppedReports: [12] });
  });

  it('starts over with the next model when one fails, and never tells what the error said', async () => {
    const generate = answers(answer([card({ cardSales: 1 })]), new Error('Value: secret'), answer([card()]), answer([card()]));
    const reading = await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({ reports: [{ cardSales: 40_000 }], failures: [{ model: modelOf(generate, 0), reason: 'error' }] });
    expect(modelOf(generate, 2)).not.toBe(modelOf(generate, 0));
    expect(JSON.stringify(reading)).not.toContain('secret');
  });

  it('asks the lite models first, then the full ones, each in their own order', async () => {
    const generate = answers();
    await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg');
    const asked = generate.mock.calls.map((_, call) => modelOf(generate, call));
    const chain = providerFromEnv(FREE).models.map(({ model }) => model);
    const lite = chain.filter((model) => model.endsWith('-lite'));
    expect(lite.length).toBeGreaterThan(1);
    expect(asked).toEqual([...lite, ...chain.filter((model) => !lite.includes(model))]);
    // The shared chain itself, which the assistant's chat uses, starts with a full one.
    expect(lite).not.toContain(chain[0]);
  });

  it('moves on when a model runs out of time', async () => {
    const generate = vi.fn((options: Options) => (generate.mock.calls.length === 1
      ? new Promise<ReturnType<typeof answer>>((_, reject) => options.abortSignal.addEventListener('abort', () => reject(new Error('aborted'))))
      : Promise.resolve(answer([card()]))));
    const reading = await createTerminalReportReader(FREE, generate, 20)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({ reports: [{ reportNumber: 12 }], failures: [{ reason: 'timeout' }] });
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('stops at the deadline for all models together, in the middle of one and before the next', async () => {
    const hanging = vi.fn((options: Options) => new Promise<ReturnType<typeof answer>>((_, reject) => {
      options.abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const read = createTerminalReportReader(FREE, hanging)!;
    expect(await read(IMAGE, 'image/jpeg', { deadlineAt: Date.now() + 30 })).toMatchObject({ unsure: 'no_answer', failures: [{ reason: 'timeout' }] });
    expect(hanging).toHaveBeenCalledTimes(1);
    expect(await read(IMAGE, 'image/jpeg', { deadlineAt: Date.now() - 1 })).toMatchObject({ unsure: 'no_answer', failures: [] });
    expect(hanging).toHaveBeenCalledTimes(1);
  });

  it('makes an attempt the deadline cut short the last one, also when the timer fires before the clock shows the deadline', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hanging = vi.fn((options: Options) => new Promise<ReturnType<typeof answer>>((_, reject) => {
        options.abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
      }));
      const reading = await createTerminalReportReader(FREE, hanging)!(IMAGE, 'image/jpeg', { deadlineAt: Date.now() + 20 });
      expect(reading).toMatchObject({ unsure: 'no_answer', failures: [{ reason: 'timeout' }] });
      expect(hanging).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no answer when every model fails', async () => {
    const generate = answers();
    const reading = await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({ unsure: 'no_answer', model: null });
    expect(reading.failures).toHaveLength(generate.mock.calls.length);
    expect(reading.failures.length).toBeGreaterThan(1);
  });

  it('keeps to a pinned model and number of readings', async () => {
    const read = createTerminalReportReader(FREE, answers(answer([card()])))!;
    const unknown = read(IMAGE, 'image/jpeg', { model: 'nope' });
    await expect(unknown).rejects.toThrow('Unknown model');
    const lite = 'gemini-3.1-flash-lite';
    expect(await read(IMAGE, 'image/jpeg', { model: lite, reads: 1 })).toMatchObject({ model: lite, reports: [{ reportNumber: 12 }] });
    expect(await read(IMAGE, 'image/jpeg', { model: lite })).toMatchObject({ unsure: 'no_answer', failures: [{ model: lite }] });
  });
});
