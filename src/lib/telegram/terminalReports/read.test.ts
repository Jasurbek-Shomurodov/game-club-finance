import { afterEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_FREE_MODELS } from 'hoggish-assistant/server';
import type { TerminalReportPhoto } from './prompt';
import { createTerminalReportReader } from './read';

const FREE = { GEMINI_API_KEY: 'test' };
const IMAGE = new Uint8Array([1, 2, 3]);

type Report = TerminalReportPhoto['reports'][number];
const card = (fields: Partial<Report> = {}): Report => ({
  reportNumber: 12, kind: 'z', openedAt: '14:00:05', closedAt: '2026-01-06T03:10:20',
  cashSales: 0, cardSales: 40_000, cashReturns: 0, cardReturns: 0, totalReceived: null, grossCash: null, grossCard: null, ...fields,
});
const answer = (reports: Report[], terminalNumber: string | null = '1000000001') => ({
  output: { layout: 'screen', terminalNumber, reports, paper: null } as TerminalReportPhoto, usage: { inputTokens: 1_000, outputTokens: 100 },
});

type Options = Parameters<NonNullable<Parameters<typeof createTerminalReportReader>[1]>>[0];
/** An answer about a printed report. */
const paper = (output: Partial<TerminalReportPhoto>) => ({ ...answer([]), output: { layout: 'paper' as const, terminalNumber: null, reports: [], paper: null, ...output } });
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
  it('is off without a key, and needs no other setting', () => {
    expect(createTerminalReportReader({})).toBeNull();
    expect(createTerminalReportReader({ GEMINI_API_KEY: ' ' })).toBeNull();
    expect(createTerminalReportReader(FREE)).not.toBeNull();
  });

  it('never sends a photo to Groq or to paid Claude, also when every Gemini model fails, and is off with Groq alone', async () => {
    const generate = answers();
    const reading = await createTerminalReportReader({ ...FREE, GROQ_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' }, generate)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({ unsure: 'no_answer' });
    const asked = generate.mock.calls.map((_, call) => modelOf(generate, call));
    expect(asked.sort()).toEqual(GEMINI_FREE_MODELS.map(({ model }) => model).sort());

    expect(createTerminalReportReader({ GROQ_API_KEY: 'test' })).toBeNull();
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
    for (const second of [[card({ cardSales: 46_000 })], [card(), card({ reportNumber: 11 })]]) {
      const generate = answers(answer([card()]), answer(second));
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'readings_differ' });
      expect(generate).toHaveBeenCalledTimes(2);
    }
  });

  it('asks the next model when one finds no usable report, and its two readings must agree', async () => {
    const unusable = card({ cardSales: null });
    for (const first of [answer([], null), answer([unusable]), answer([card()], null)]) {
      const generate = answers(first, answer([card()]), answer([card()]));
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: true, droppedReports: [] });
      expect([0, 1, 2].map((call) => modelOf(generate, call))).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite']);
    }
    const differ = answers(answer([], null), answer([card()]), answer([card({ cardSales: 46_000 })]));
    expect(await createTerminalReportReader(FREE, differ)!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'readings_differ' });
    // One reading alone is no amount: the next model starts over with two.
    const lost = answers(answer([card()]), answer([], null), answer([card()]), answer([card()]));
    expect(await createTerminalReportReader(FREE, lost)!(IMAGE, 'image/jpeg')).toMatchObject({ confirmed: true });
    expect(lost).toHaveBeenCalledTimes(4);
  });

  it('has no report after three models found none, and tells what each of them gave', async () => {
    const generate = answers(...Array.from({ length: 7 }, () => answer([], null)));
    expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({
      unsure: 'no_report', model: 'gemini-2.5-flash-lite', usage: { inputTokens: 3_000 }, looks: Array(3).fill({ reports: 0, paperValues: null, rejected: [] }),
    });
    expect(generate).toHaveBeenCalledTimes(3);
    // One that fails has not looked. It is no report also when nobody is left to ask.
    const failing = answers(answer([card({ cardSales: null })]), new Error('down'));
    const reading = await createTerminalReportReader(FREE, failing)!(IMAGE, 'image/jpeg');
    expect(reading).toMatchObject({ unsure: 'no_report', looks: [{ rejected: [{ cause: 'no_card_figure', empty: expect.arrayContaining(['cardSales', 'grossCard']) }] }], problems: [{ cause: 'no_card_figure', reportNumber: 12 }] });
    expect(reading.failures.length).toBe(failing.mock.calls.length - 1);
    // Figures that one of the models saw, but not for certain, are not "no report".
    for (const unclear of [[answer([card({ cardSales: 40_000.5 })])], [answer([card()]), answer([], null)]]) {
      expect(await createTerminalReportReader(FREE, answers(...unclear, answer([], null), answer([], null)))!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'readings_differ' });
    }
  });

  it('takes no printed report from the reports of a screen, however well it adds up', async () => {
    // Cash 40 000 and no card, each paired with the line next to it.
    const moved = card({ cashSales: 0, cardSales: 40_000, totalReceived: 40_000 });
    const unsaid = (report: Report) => ({ ...answer([report]), output: { ...answer([report]).output, layout: null } });
    const dayFirst = { ...moved, openedAt: '05-01-2026 14:00:05', closedAt: '06-01-2026 03:10:20' };
    for (const [look, cause] of [
      [paper({ terminalNumber: '1000000001', reports: [moved] }), 'paper_head'],
      [paper({ terminalNumber: '1000000001', reports: [moved], paper: { kind: 'z', values: [] } }), 'paper_head'],
      [answer([dayFirst]), 'paper_unread'],
      [answer([{ ...dayFirst, openedAt: null }]), 'paper_unread'],
      [unsaid(dayFirst), 'paper_unread'],
      // The dates turned around by the model, or left out.
      [answer([{ ...moved, openedAt: '2026-01-05T14:00:05' }]), 'paper_unread'],
      [answer([{ ...moved, openedAt: '2026-01-05T14:00:05', totalReceived: null }]), 'paper_unread'],
      // Written in some other way, without anything else that a screen does not show.
      ...['31.12.26', '31.12.26 14:00:05', '2026/12/31', '2026/12/31 14:00', '31 12 2026', '5 января 14:00'].map((openedAt) => [answer([card({ openedAt })]), 'paper_unread'] as const),
      [answer([{ ...moved, closedAt: '03:10:20' }]), 'paper_unread'],
      [answer([{ ...moved, openedAt: null, closedAt: null, grossCash: 5_000, grossCard: 900_000 }]), 'paper_unread'],
      [unsaid({ ...moved, openedAt: '2026-01-05T14:00:05' }), 'paper_unread'],
      [unsaid(card()), 'unknown_layout'],
    ] as const) {
      const generate = answers(look, look, look, look);
      const reading = await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg');
      expect(reading).toMatchObject({ unsure: 'no_report', problems: [{ cause }] });
      expect(generate).toHaveBeenCalledTimes(3);
    }
  });

  it('takes a card of the list with any clock time of its opening, or none', async () => {
    for (const openedAt of ['14:00:05', ' 9:05 ', '14:0', '', ' ', null]) {
      expect(await createTerminalReportReader(FREE, answers(answer([card({ openedAt })]), answer([card({ openedAt })])))!(IMAGE, 'image/jpeg'), String(openedAt)).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: true });
    }
  });

  it('takes every part of a screen: the list, and the top and the lower part of one report', async () => {
    const top = card({ kind: null, openedAt: null, closedAt: null, cashSales: 3_000, totalReceived: 43_000 });
    const lower = card({ kind: null, openedAt: '2026-01-05T14:00:05', cashSales: null, cardSales: null, totalReceived: 43_000, grossCash: 5_000, grossCard: 900_000 });
    for (const report of [card(), card({ closedAt: '03:10:20' }), top, lower]) {
      expect(await createTerminalReportReader(FREE, answers(answer([report]), answer([report])))!(IMAGE, 'image/jpeg')).toMatchObject({ reports: [report], confirmed: true });
    }
  });

  it('names the other reports a model saw beside a slip', async () => {
    const values = ['12', '1000000001', '4', '0.00', '40 000.00', '40 000.00', '0.00', '0', '0.00', '40 000.00', '0.00', '100', '103'];
    const look = paper({ reports: [card({ reportNumber: 12 }), card({ reportNumber: 11 }), card({ reportNumber: 1_000_000_001 })], paper: { kind: 'z', values } });
    expect(await createTerminalReportReader(FREE, answers(look, look))!(IMAGE, 'image/jpeg')).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: true, droppedReports: [11], besidePaper: [11] });
    // One cut off by the edge of a screen is not beside anything.
    const cut = answer([card(), card({ reportNumber: 11, cardSales: null })]);
    expect(await createTerminalReportReader(FREE, answers(cut, cut))!(IMAGE, 'image/jpeg')).toMatchObject({ droppedReports: [11], besidePaper: [] });
  });

  it('does not offer a slip whose title no model read', async () => {
    const slip = (kind: 'z' | null) => paper({ paper: { kind, values: ['12', '1000000001', '4', '0.00', '40 000.00', '40 000.00', '0.00', '0', '0.00', '40 000.00', '0.00', '100', '103'] } });
    const read = (...kinds: Array<'z' | null>) => createTerminalReportReader(FREE, answers(...kinds.map(slip)))!(IMAGE, 'image/jpeg');
    expect(await read(null, null, null)).toMatchObject({ unsure: 'no_report', problems: [{ cause: 'paper_kind', reportNumber: 12 }] });
    // The next model read it.
    expect(await read(null, 'z', 'z')).toMatchObject({ reports: [{ reportNumber: 12, kind: 'z' }], confirmed: true });
  });

  it('keeps the reports of a screen beside an empty printed one', async () => {
    for (const values of [[], ['', ' ']]) {
      const look = { ...answer([card()]), output: { ...answer([card()]).output, paper: { kind: null, values } } };
      expect(await createTerminalReportReader(FREE, answers(look, look))!(IMAGE, 'image/jpeg')).toMatchObject({ reports: [{ reportNumber: 12, cardSales: 40_000 }], confirmed: true, looks: [{ paperValues: null }, {}] });
    }
  });

  it('names a report that only an earlier model saw, but not what one took for the number of a slip', async () => {
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    const unusable = (reportNumber: number | null) => card({ reportNumber, cardSales: null });
    const both = [answer([card()]), answer([card()])];
    expect(await read(answer([unusable(11), unusable(12)]), ...both)).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: true, droppedReports: [11] });
    expect(await read(answer([unusable(null), unusable(12)]), ...both)).toMatchObject({ confirmed: false, unnumberedReports: 1 });

    const slip = paper({ paper: { kind: 'z', values: ['12', '1000000001', '4', '0.00', '40 000.00', '40 000.00', '0.00', '0', '0.00', '40 000.00', '0.00', '100', '103'] } });
    const misread = paper({ paper: { kind: 'z', values: ['72', '1000000001', '?'] } });
    for (const first of [misread, paper({}), answer([card({ reportNumber: 1_000_000_001 })], null)]) {
      expect(await read(first, slip, slip)).toMatchObject({ reports: [{ reportNumber: 12 }], confirmed: true, droppedReports: [], unnumberedReports: 0 });
    }
  });

  it('tells what was wrong with the reports it saw: of the last look that saw any, or what two looks differ in', async () => {
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    expect((await read(answer([card({ cardSales: 40_000.5 })]), answer([], null), answer([], null))).problems).toMatchObject([{ cause: 'bad_amount', reportNumber: 12, amount: 40_000.5 }]);
    // A terminal's number read as the report's is not repeated.
    expect((await read(answer([card({ reportNumber: 1_000_000_001 })], null), answer([], null), answer([], null))).problems).toMatchObject([{ cause: 'no_terminal_number', reportNumber: null }]);
    expect((await read(answer([card()]), answer([card({ cardSales: 46_000 })]))).problems).toEqual([{ cause: 'differs', reportNumber: 12, field: 'cardSales', first: 40_000, second: 46_000 }]);
    expect((await read(answer([card()]), answer([card({ openedAt: '14:00:06' })]))).problems).toEqual([{ cause: 'times_differ', reportNumber: 12 }]);
    expect((await read(answer([card()]), answer([card({ reportNumber: 11 })]))).problems).toEqual([]);
  });

  it('asks no further model for a missed report when the time is up', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    try {
      const generate = vi.fn(async () => { vi.setSystemTime(1_000); return answer([], null); });
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg', { deadlineAt: 1_000 })).toMatchObject({ unsure: 'no_report' });
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a printed report from its column of values, twice', async () => {
    const column = ['12345678901234', 'AB000000000001', '12', '1000000001', '4', '3 000.00', '40 000.00', '43 000.00', '0.00', '0', '0.00', '0.00', '0.00', '0.00',
      '43 000.00', '0.00', '100', '103', '31-12-2026', '17:20:05', '01-01-2027', '11:05:40', '5 000.00', '900 000.50'];
    const slip = (...values: string[]) => paper({ paper: { kind: 'z', values } });
    expect(await createTerminalReportReader(FREE, answers(slip(...column), slip(...column)))!(IMAGE, 'image/jpeg')).toMatchObject({
      confirmed: true, looks: [{ reports: 1, paperValues: 24, rejected: [] }, {}],
      reports: [{
        terminalNumber: '1000000001', reportNumber: 12, kind: 'z', cashSales: 3_000, cardSales: 40_000, cashReturns: 0, cardReturns: 0, totalReceived: 43_000,
        openedAt: '2026-12-31T17:20:05', closedAt: '2027-01-01T11:05:40', grossCash: null, grossCard: null,
      }],
    });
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

  it('takes the heading\'s date as the list writes it, and is as sure of it as of one in digits', async () => {
    const read = (first: string | null, second: string | null) => createTerminalReportReader(FREE, answers(answer([card({ closedAt: first })]), answer([card({ closedAt: second })])))!(IMAGE, 'image/jpeg');
    const inDigits = '2026-01-06T03:10:20';
    for (const written of ['6 января 202603:10:20', '6 января 2026 03:10:20', '06 Января 2026, 03:10:20', ' 6 января 2026T03:10:20 ', '6 января 2026 г. 03:10:20', '6 января 2026 г 03:10:20', '6 января 2026г.03:10:20']) {
      for (const other of [inDigits, written]) expect(await read(written, other), written).toMatchObject({ reports: [{ closedAt: inDigits }], unclearClosings: [], confirmed: true });
    }
    for (const [index, month] of 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ').entries()) {
      const date = `2026-${String(index + 1).padStart(2, '0')}-28T03:10:20`;
      expect(await read(`28 ${month} 202603:10:20`, date), month).toMatchObject({ reports: [{ closedAt: date }], confirmed: true });
    }
    // It can differ like any other.
    expect(await read('7 января 2026 03:10:20', inDigits)).toMatchObject({ unsure: 'no_close_date' });
    // Nothing is filled in: no year, no clock time, no such day or month.
    for (const part of ['6 января 03:10:20', '6 января 2603:10:20', '6 января 2026', '31 февраля 2026 03:10:20', '6 янв 2026 03:10:20']) {
      expect(await read(part, inDigits), part).toMatchObject({ reports: [{ closedAt: null }], unclearClosings: [12], looks: [{ closings: ['unreadable'] }, { closings: ['dated'] }] });
    }
  });

  it('tells a closing that only one reading saw from an open shift, and confirms neither', async () => {
    const read = (...closings: Array<string | null>) => createTerminalReportReader(FREE, answers(...closings.map((closedAt) => answer([card({ closedAt }), card({ reportNumber: 11 })]))))!(IMAGE, 'image/jpeg');
    for (const [first, second] of [['2026-01-06T03:10:20', null], [null, '2026-01-06T03:10:20'], [null, '03:10:20']]) {
      expect(await read(first, second)).toMatchObject({ reports: [{ closedAt: null }, { closedAt: '2026-01-06T03:10:20' }], unclearClosings: [12], confirmed: true });
    }
    for (const nothing of [null, '', '-', 'нет']) expect(await read(nothing, null)).toMatchObject({ reports: [{ closedAt: null }, {}], unclearClosings: [], looks: [{ closings: ['none', 'dated'] }, {}] });
    // The clock time was seen twice and its date once: the date is not confirmed.
    expect(await read('2026-01-06T03:10:20', '03:10:20')).toMatchObject({ reports: [{ closedAt: '03:10:20' }, {}], unclearClosings: [] });
  });

  it('remembers a closing an earlier model saw on a screen, but not for a printed report', async () => {
    const read = (...list: Parameters<typeof answers>) => createTerminalReportReader(FREE, answers(...list))!(IMAGE, 'image/jpeg');
    const open = answer([card({ closedAt: null })]);
    // The first model found no usable report, or failed at its second reading.
    for (const first of [[answer([card({ cardSales: null })])], [answer([card()]), new Error('down')]]) {
      expect(await read(...first, open, open)).toMatchObject({ reports: [{ closedAt: null }], unclearClosings: [12], confirmed: true });
    }
    expect(await read(answer([card({ cardSales: null, closedAt: null })]), open, open)).toMatchObject({ unclearClosings: [] });
    const slip = paper({ paper: { kind: 'z', values: ['12', '1000000001', '4', '0.00', '40 000.00', '40 000.00', '0.00', '0', '0.00', '40 000.00', '0.00', '100', '103'] } });
    expect(await read(answer([card({ cardSales: null })]), slip, slip)).toMatchObject({ reports: [{ closedAt: null }], unclearClosings: [], confirmed: true });
  });

  it('is unsure of the closing alone when two readings have another date or clock time for it, and asks no more', async () => {
    for (const second of ['2026-01-05T03:10:20', '2026-01-06T03:10:26', '03:10:26']) {
      const generate = answers(answer([card()]), answer([card({ closedAt: second })]));
      expect(await createTerminalReportReader(FREE, generate)!(IMAGE, 'image/jpeg')).toMatchObject({
        unsure: 'no_close_date', problems: [{ cause: 'closings_differ', reportNumber: 12, first: '2026-01-06T03:10:20', second }],
      });
      expect(generate).toHaveBeenCalledTimes(2);
    }
    // An amount that differs, also of another report, is the cause before a closing.
    const both = (closedAt: string, cardSales: number) => answer([card({ closedAt }), card({ reportNumber: 11, cardSales })]);
    expect(await createTerminalReportReader(FREE, answers(both('03:10:20', 5_000), both('03:10:26', 6_000)))!(IMAGE, 'image/jpeg'))
      .toMatchObject({ unsure: 'readings_differ', problems: [{ cause: 'differs', reportNumber: 11, field: 'cardSales' }] });
    // So is another kind or terminal, which another photo of the date would not settle.
    for (const second of [answer([card({ closedAt: '03:10:26', kind: 'x' })]), answer([card({ closedAt: '03:10:26' })], '1000000007')]) {
      expect(await createTerminalReportReader(FREE, answers(answer([card()]), second))!(IMAGE, 'image/jpeg')).toMatchObject({ unsure: 'readings_differ', problems: [] });
    }
  });

  it('turns around the day-first dates of a printed report, and takes none that cannot be', async () => {
    const read = (openedAt: string, closedAt: string) => {
      const slip = paper({ paper: { kind: 'z', values: ['12', '1000000001', '4', '0.00', '40 000.00', '40 000.00', '0.00', '0', '0.00', '40 000.00', '0.00', '100', '103', openedAt, closedAt] } });
      return createTerminalReportReader(FREE, answers(slip, slip))!(IMAGE, 'image/jpeg');
    };
    expect(await read('01-02-2026 17:20:05', '02-02-2026 11:05:40')).toMatchObject({ reports: [{ openedAt: '2026-02-01T17:20:05', closedAt: '2026-02-02T11:05:40' }] });
    // A month that is not one, a day that is not in the month, and a date without its clock time.
    for (const time of ['01-13-2026 11:05:40', '31-02-2026 11:05:40', '02-02-2026']) expect(await read('01-02-2026 17:20:05', time), time).toMatchObject({ reports: [{ closedAt: null }] });
  });

  it('takes the whole sums of a printed report, and refuses one with a fraction instead of rounding it', async () => {
    const read = (sum: string) => {
      const slip = paper({ paper: { kind: 'z', values: ['12', '1000000001', '4', '0.00', sum, sum, '0.00', '0', '0.00', sum, '0.00', '100', '103'] } });
      return createTerminalReportReader(FREE, answers(slip, slip))!(IMAGE, 'image/jpeg');
    };
    expect(await read('40 000.00')).toMatchObject({ reports: [{ cardSales: 40_000 }], confirmed: true });
    expect(await read('40 000.50')).toMatchObject({ unsure: 'readings_differ', droppedReports: [12], problems: [{ cause: 'bad_amount', amount: 40_000.5 }] });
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
    const chain = GEMINI_FREE_MODELS.map(({ model }) => model);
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
