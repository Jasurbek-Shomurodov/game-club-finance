import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcceptedTerminalReport, ReportProblem } from '@/lib/calculations/terminalReports';
import type { TerminalDecision, TerminalPhoto } from '../paymentsBot/update';
import { fakeReportsDb } from './__tests__/fakeReportsDb';
import { CUT_OFF_AFTER_MS, CUT_OFF_WAIT_MS, MAX_PHOTOS_A_DAY } from './config';
import { answerTerminalDecision, answerTerminalPhoto, type TerminalTools } from './intake';
import type { TerminalPhotoReading } from './read';
import { TelegramFileError } from './telegramFile';
import { amountText, beforeStartText, cancelledTogetherText, dateHelpText, decidedText, failedText, limitText, nothingNewText, PRESS_TEXTS, shiftOpenText, soonText, terminalChangedText, uncountedLine, unsureText, type AskAgainReason } from './texts';

const SQUARE_GROUP = -1;
const ALGORITM_GROUP = -2;
const SENDER = 50;
const ADMIN = 42;
const TERMINAL = '1000000001';
// 02:00 on 1 January in Tashkent: still the business date of 31 December.
const NOW = new Date('2026-12-31T21:00:00Z');
const DEADLINE = NOW.getTime() + 25_000;

/** Each report was closed at a moment of its own: two closed in the same second are one report. */
const report = (reportNumber: number, cardSales: number | null, over: Partial<AcceptedTerminalReport> = {}): AcceptedTerminalReport => ({
  terminalNumber: TERMINAL, reportNumber, kind: 'z', openedAt: '10:00:00', closedAt: `2026-12-31T23:00:${String(reportNumber % 60).padStart(2, '0')}`,
  cardSales, cardReturns: 0, cashSales: 0, cashReturns: 0, totalReceived: null, grossCash: null, grossCard: null, ...over,
});
/** The lower part of a report: its counter and no sales lines. */
const lowerPart = (reportNumber: number, grossCard: number, over: Partial<AcceptedTerminalReport> = {}) => report(reportNumber, null, { cardReturns: 0, cashSales: null, cashReturns: null, grossCard, ...over });
const cost = { model: 'flash', seconds: 1, usage: { inputTokens: 1, outputTokens: 1 }, failures: [], droppedReports: [], besidePaper: [], unnumberedReports: 0, looks: [], problems: [] };
const seen = (...reports: AcceptedTerminalReport[]): TerminalPhotoReading => ({ ...cost, reports, unclearClosings: [], confirmed: true });

let nextMessage = 100;
const photo = (over: Partial<TerminalPhoto> = {}): TerminalPhoto => ({
  kind: 'terminalPhoto', chatId: SQUARE_GROUP, messageId: (nextMessage += 1), telegramUserId: SENDER, botName: null, fileId: 'file', words: '31.12.2026', ...over,
});

function setUp(reading: TerminalPhotoReading | null = seen(report(12, 40_000)), stored: Parameters<typeof fakeReportsDb>[0] = {}) {
  const fake = fakeReportsDb(stored);
  const read = vi.fn(async (...args: unknown[]) => { void args; return reading!; });
  const tools = {
    createReader: vi.fn(() => (reading ? read : null)),
    download: vi.fn(async () => new Uint8Array([1])),
    reply: vi.fn<TerminalTools['reply']>(async () => 900),
    showReading: vi.fn<TerminalTools['showReading']>(async () => undefined),
    isGroupAdmin: vi.fn<TerminalTools['isGroupAdmin']>(async ({ telegramUserId }) => telegramUserId === ADMIN),
    answerPress: vi.fn<TerminalTools['answerPress']>(async () => undefined),
    redraw: vi.fn<TerminalTools['redraw']>(async () => undefined),
    wait: vi.fn<TerminalTools['wait']>(async (ms) => { vi.setSystemTime(Date.now() + ms); }),
  };
  let repliesBefore = 0;
  return {
    ...fake, tools, read,
    send: (over?: Partial<TerminalPhoto>) => answerTerminalPhoto(fake.db, photo(over), DEADLINE, tools),
    texts: () => tools.reply.mock.calls.map(([, text]) => text),
    async press(decision: TerminalDecision['decision'], over: Partial<TerminalDecision> = {}) {
      tools.answerPress.mockClear();
      tools.redraw.mockClear();
      repliesBefore = tools.reply.mock.calls.length;
      await answerTerminalDecision(fake.db, {
        kind: 'terminalDecision', callbackId: 'q', chatId: SQUARE_GROUP, messageId: 900, telegramUserId: SENDER, personName: 'Али', decision,
        photoId: fake.photos.at(-1)?.id as string, text: 'Текст\n❓ Сумма верна?', ...over,
      }, DEADLINE, tools);
      expect(tools.answerPress).toHaveBeenCalledTimes(1);
      const [, answer, alert] = tools.answerPress.mock.calls[0];
      expect(answer.length).toBeLessThanOrEqual(200);
      return { answer, alert, redrawn: tools.redraw.mock.calls.map(([, text]) => text) };
    },
    /** The buttons the last press left under the bot's message, and the new messages it sent, with what they reply to. */
    left: () => tools.redraw.mock.calls.map(([, , , keyboard]) => keyboard?.inline_keyboard.flat().map(({ text }) => text) ?? []),
    notices: () => tools.reply.mock.calls.slice(repliesBefore).map(([{ messageId }, text]) => [messageId, text]),
  };
}

let logged: string[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  for (const [name, value] of Object.entries({
    PAYMENTS_BOT_TOKEN: 'payments-token', PIXEL_CLUB_ID: 'sq', PIXEL_CHAT_ID: String(SQUARE_GROUP), PIXEL_STAFF_CHAT_ID: '-3', PIXEL_OWNER_CHAT_ID: '-4',
    MAIN_CLUB_ID: 'al', MAIN_CHAT_ID: String(ALGORITM_GROUP), MAIN_STAFF_CHAT_ID: '-3', MAIN_OWNER_CHAT_ID: '',
  })) vi.stubEnv(`TELEGRAM_${name}`, value);
  logged = [];
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('a terminal report photo', () => {
  it('is read, kept as figures and answered with its amount and two buttons', async () => {
    const test = setUp(seen(report(12, 450_000), report(11, 800_000)));
    await test.send();
    expect(test.texts()).toEqual([[
      '💳 Терминал за 31.12.2026: 1 250 000 сум',
      '🧾 Отчёт № 12: наличные 0 сум, безналичные 450 000 сум',
      '🧾 Отчёт № 11: наличные 0 сум, безналичные 800 000 сум',
      '❓ Сумма верна?',
    ].join('\n')]);
    const [kept] = test.photos;
    expect(kept).toMatchObject({
      club_id: 'sq', chat_id: SQUARE_GROUP, sender_telegram_user_id: SENDER, business_date: '2026-12-31', status: 'read', unsure_reason: null,
      card_amount: 1_250_000, model: 'flash', reply_message_id: 900,
    });
    expect(test.tools.reply.mock.calls[0][3]).toEqual({ inline_keyboard: [[
      { text: '✅ Верно', callback_data: `tr:a:${kept.id}` }, { text: '❌ Неверно', callback_data: `tr:d:${kept.id}` },
    ]] });
    expect(test.readings).toMatchObject([
      { photo_id: kept.id, club_id: 'sq', terminal_number: TERMINAL, report_number: 12, card_amount: 450_000, counted: true },
      { report_number: 11, card_amount: 800_000, counted: true },
    ]);
    // Read by 20 seconds of the webhook's 25.
    expect(test.read).toHaveBeenCalledWith(new Uint8Array([1]), 'image/jpeg', { deadlineAt: NOW.getTime() + 20_000 });
    expect(logged).toEqual([]);
  });

  it('takes the club\'s business date without one in the caption, and yesterday by its word', async () => {
    const test = setUp();
    await test.send({ words: '' });
    await test.send({ words: 'вчера' });
    expect(test.photos.map(({ business_date }) => business_date)).toEqual(['2026-12-31', '2026-12-30']);
  });

  it('is not read when the date is wrong', async () => {
    const test = setUp();
    for (const words of ['01.01.2027', '25.11.2026', '31.02.2026', 'square', '1-5.12']) await test.send({ words });
    expect(test.texts()).toEqual(Array(5).fill(dateHelpText('2026-12-31')));
    expect([test.photos, test.tools.download.mock.calls]).toEqual([[], []]);
  });

  it('has no amount and no buttons when it was not read for certain', async () => {
    const noAnswer: TerminalPhotoReading = { ...cost, model: null, failures: [{ model: 'flash', reason: 'timeout' }], unsure: 'no_answer' };
    for (const [reading, reason] of [
      [{ ...cost, unsure: 'no_report' }, 'no_report'],
      [{ ...cost, unsure: 'readings_differ' }, 'readings_differ'],
      [noAnswer, 'no_answer'],
      [{ ...cost, reports: [report(12, 40_000)], unclearClosings: [], confirmed: false }, 'not_confirmed'],
      // One report without a certain amount is enough.
      [seen(report(12, 40_000), lowerPart(13, 900_000)), 'no_amount'],
    ] satisfies Array<[TerminalPhotoReading, AskAgainReason]>) {
      const test = setUp(reading);
      await test.send();
      // The report whose counter alone was read says so.
      const problems: ReportProblem[] = reason === 'no_amount' ? [{ cause: 'no_card_figure', reportNumber: 13 }] : [];
      expect(test.tools.reply.mock.calls.map(([, text, , keyboard]) => [text, keyboard]), reason).toEqual([[unsureText('2026-12-31', reason, problems), undefined]]);
      expect(test.photos).toMatchObject([{ status: 'unsure', unsure_reason: reason, card_amount: null }]);
      expect(test.readings.every(({ counted }) => counted === false)).toBe(true);
    }
    expect(logged).toEqual([...Array(2).fill('[telegram/terminal-reports] no usable report: '), '[telegram/terminal-reports] no model answered: flash timeout']);
  });

  it('that no model could use is logged with each one\'s reason, and no figure', async () => {
    await setUp({
      ...cost, unsure: 'no_report', failures: [{ model: 'full', reason: 'unavailable' }], droppedReports: [1_000_000_001],
      looks: [
        { model: 'lite', reports: 1, paperValues: 24, closings: ['none'], rejected: [{ cause: 'sums', of: 'sales', reportNumber: 12, cash: 777_000, card: 1, total: 2, empty: ['terminalNumber'] }] },
        { model: 'lite-2', reports: 0, paperValues: null, closings: [], rejected: [] },
        { model: 'lite-3', reports: 1, paperValues: null, closings: ['clock'], rejected: [] },
      ],
    }).send();
    expect(logged).toEqual(['[telegram/terminal-reports] no usable report: lite sums (paper, 24 values), lite-2 no reports, lite-3 usable, full unavailable']);
  });

  it('counts the lower part of a report from the approved one before it, not from one that waits', async () => {
    const test = setUp(seen(report(12, 40_000, { grossCard: 900_000 })));
    await test.send();
    test.read.mockResolvedValue(seen(lowerPart(13, 970_000, { totalReceived: 80_000 })));
    await test.send();
    expect(test.photos[1]).toMatchObject({ status: 'unsure', unsure_reason: 'no_amount' });
    await test.press('approved', { photoId: test.photos[0].id as string });
    await test.send();
    expect(test.photos[2]).toMatchObject({ status: 'read', card_amount: 70_000 });
  });

  it('does not count a report an approved photo has already', async () => {
    const test = setUp(seen(report(12, 40_000)));
    await test.send({ words: '30.12.2026' });
    await test.press('approved');
    test.read.mockResolvedValue(seen(report(13, 60_000), report(12, 40_000)));
    await test.send();
    expect(test.texts()[1]).toBe([
      '💳 Терминал за 31.12.2026: 60 000 сум',
      '🧾 Отчёт № 13: наличные 0 сум, безналичные 60 000 сум',
      '♻️ Отчёт № 12 уже подтверждён за 30.12.2026, второй раз не считаю',
      '❓ Сумма верна?',
    ].join('\n'));
    expect(test.photos[1]).toMatchObject({ card_amount: 60_000 });
    expect(test.readings.slice(1)).toMatchObject([{ report_number: 13, counted: true }, { report_number: 12, counted: false }]);
    // Nothing new on it: nothing to approve.
    test.read.mockResolvedValue(seen(report(12, 40_000)));
    await test.send();
    expect(test.tools.reply.mock.calls[2].slice(1)).toEqual([
      '♻️ Отчёт № 12 уже подтверждён за 30.12.2026, второй раз не считаю\n📷 Если нужен другой отчёт, отправьте его фото.', DEADLINE,
    ]);
    expect(test.photos[2]).toMatchObject({ status: 'unsure', unsure_reason: 'already_counted' });
    // The same number on another terminal is another report.
    test.read.mockResolvedValue(seen(report(12, 10_000, { terminalNumber: '2', closedAt: '2026-12-31T22:00:00' })));
    await test.send();
    expect(test.photos[3]).toMatchObject({ status: 'read', card_amount: 10_000 });
  });

  it('is not called an open shift when its closing was seen but not read alike: it says so and asks for the date above the report', async () => {
    const unclear = (reports: AcceptedTerminalReport[], unclearClosings = [12]): TerminalPhotoReading => ({
      ...cost, reports, unclearClosings, confirmed: true, looks: (['unreadable', 'dated'] as const).map((closing) => ({ model: 'lite', reports: 1, paperValues: null, closings: [closing], rejected: [] })),
    });
    const test = setUp(unclear([report(12, 40_000, { closedAt: null }), report(11, 800_000)]));
    await test.send();
    expect(test.texts()).toEqual([[
      '⚠️ Непонятно, когда закрыт отчёт, сумма не записана.',
      '🧾 Отчёт № 12: дата и время закрытия читаются неуверенно. Если смена ещё открыта, сначала закройте её (Z-отчёт)',
      '📷 Отправьте новое фото: список Z-отчётов, где над отчётом видна дата, а в нём время закрытия, или бумажный Z-отчёт с датой и временем «Vaqt yopilish».',
      '✏️ Подпись та же: /terminal 31.12.2026',
      '🆘 Если и второе фото не получится, напишите владельцу.',
    ].join('\n')]);
    expect(test.tools.reply.mock.calls[0][3]).toBeUndefined();
    expect(test.photos).toMatchObject([{ status: 'unsure', unsure_reason: 'no_close_date', card_amount: null }]);
    expect(test.readings.map(({ counted }) => counted)).toEqual([false, false]);
    expect(logged).toEqual(['[telegram/terminal-reports] closing not read alike: lite unreadable, lite dated']);

    // An X report is open whatever its closing, and so is one beside it that no reading saw closed.
    for (const reading of [unclear([report(12, 40_000, { kind: 'x', closedAt: null })]), unclear([report(12, 40_000, { closedAt: null }), report(13, 5_000, { closedAt: null })])]) {
      test.read.mockResolvedValue(reading);
      await test.send();
      expect(test.photos.at(-1)).toMatchObject({ status: 'unsure', unsure_reason: 'shift_open', card_amount: null });
    }
    expect(test.texts().at(-1)).toMatch(/^🔓 Отчёт № 13: [^№]*$/);
  });

  it('says in which two ways a closing was read', async () => {
    const look = { model: 'lite', reports: 1, paperValues: null, closings: ['dated' as const], rejected: [] };
    const test = setUp({ ...cost, unsure: 'no_close_date', looks: [look, look], problems: [{ cause: 'closings_differ', reportNumber: 12, first: '2026-12-31T03:10:20', second: '2026-12-30T03:10:20' }] });
    await test.send();
    expect(test.texts()[0].split('\n').slice(0, 2)).toEqual(['⚠️ Непонятно, когда закрыт отчёт, сумма не записана.', '🧾 Отчёт № 12: закрытие читается то как 31.12.2026 03:10:20, то как 30.12.2026 03:10:20']);
    expect(test.photos).toMatchObject([{ status: 'unsure', unsure_reason: 'no_close_date' }]);
    expect(logged).toEqual(['[telegram/terminal-reports] no usable report: lite usable, lite usable', '[telegram/terminal-reports] closing not read alike: lite dated, lite dated']);
    expect(unsureText('2026-12-31', 'no_close_date', [{ cause: 'closings_differ', reportNumber: 12, first: '03:10:20', second: '03:10:26' }])).toContain('то как 03:10:20, то как 03:10:26');
  });

  it('is not counted while the shift of a report on it is open, and the closed report counts in full later', async () => {
    const test = setUp();
    for (const open of [{ kind: 'x' }, { kind: 'x', closedAt: null }, { closedAt: null }, { kind: null, closedAt: null }] as const) {
      test.read.mockResolvedValue(seen(report(12, 15_000, open), report(11, 800_000)));
      await test.send();
      expect(test.tools.reply.mock.calls.at(-1)!.slice(1)).toEqual([[
        '🔓 Отчёт № 12: смена ещё открыта или не видно время закрытия.',
        '⚠️ Сумма не записана.',
        '🧾 Закройте смену на терминале (Z-отчёт) и отправьте фото ещё раз.',
        '📷 Если она уже закрыта, отправьте фото, где видны дата и время закрытия (на бумаге «Vaqt yopilish»).',
        '✏️ Подпись та же: /terminal 31.12.2026',
      ].join('\n'), DEADLINE]);
      expect(test.photos.at(-1)).toMatchObject({ status: 'unsure', unsure_reason: 'shift_open', card_amount: null });
      expect(await test.press('approved')).toMatchObject({ answer: PRESS_TEXTS.unknown() });
    }
    expect(test.readings.some(({ counted }) => counted)).toBe(false);
    test.read.mockResolvedValue(seen(report(12, 40_000)));
    await test.send();
    expect(test.photos.at(-1)).toMatchObject({ status: 'read', card_amount: 40_000 });
  });

  it('names a report that was seen but left out, before the question', async () => {
    const test = setUp({ ...seen(report(12, 40_000)), droppedReports: [13, 11] });
    await test.send();
    expect(test.texts()).toEqual([[
      '💳 Терминал за 31.12.2026: 40 000 сум',
      '🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум',
      '⚠️ Не посчитан отчёт № 13: виден не полностью',
      '⚠️ Не посчитан отчёт № 11: виден не полностью',
      '❓ Сумма верна?',
    ].join('\n')]);
    expect(test.photos[0]).toMatchObject({ status: 'read', card_amount: 40_000 });
    expect(test.readings).toHaveLength(1);
    // One beside a printed report is whole: it only has to be sent alone.
    const beside = setUp({ ...seen(report(12, 40_000)), droppedReports: [13, 11], besidePaper: [13] });
    await beside.send();
    expect(beside.texts()[0].split('\n').slice(2, 4)).toEqual(['⚠️ Отчёт № 13 не посчитан, отправьте его отдельным фото', '⚠️ Не посчитан отчёт № 11: виден не полностью']);
    // Also when the rest of the photo was counted before.
    await test.press('approved');
    await test.send();
    expect(test.texts()[1].split('\n')).toEqual([
      expect.stringContaining('№ 12 уже подтверждён'), '⚠️ Не посчитан отчёт № 13: виден не полностью', '⚠️ Не посчитан отчёт № 11: виден не полностью', expect.stringContaining('отправьте его фото'),
    ]);
  });

  it('is read once when Telegram sends the same message again', async () => {
    const test = setUp();
    await Promise.all([test.send({ messageId: 5 }), test.send({ messageId: 5 })]);
    await test.send({ messageId: 5 });
    expect([test.photos.length, test.read.mock.calls.length, test.texts().length]).toEqual([1, 1, 1]);
  });

  describe('whose run was cut off in the middle of the reading', () => {
    /** The row such a run leaves; Telegram then sends the message again. */
    const cutOff = (age: number, over: Record<string, unknown> = {}) => setUp(undefined, { photos: [{
      id: 'p', club_id: 'sq', chat_id: SQUARE_GROUP, message_id: 5, business_date: '2026-12-31', status: 'unsure', unsure_reason: 'not_finished', card_amount: null,
      created_at: new Date(Date.now() - age).toISOString(), ...over,
    }] });

    it('is answered once, also when Telegram sends it twice at the same moment', async () => {
      const test = cutOff(CUT_OFF_AFTER_MS);
      await Promise.all([test.send({ messageId: 5 }), test.send({ messageId: 5 })]);
      await test.send({ messageId: 5 });
      expect(test.texts()).toEqual([failedText()]);
      expect(test.photos).toMatchObject([{ status: 'unsure', unsure_reason: 'cut_off' }]);
      expect([test.read.mock.calls, test.tools.wait.mock.calls]).toEqual([[], []]);
    });

    it('is waited for until no run can still be reading it, and not for long', async () => {
      // The run was cut off a moment ago.
      const test = cutOff(29_500);
      await test.send({ messageId: 5 });
      expect(test.tools.wait.mock.calls).toEqual([[CUT_OFF_AFTER_MS - 29_500]]);
      expect(test.texts()).toEqual([failedText()]);

      const reading = cutOff(CUT_OFF_AFTER_MS - CUT_OFF_WAIT_MS - 1);
      await reading.send({ messageId: 5 });
      expect([reading.texts(), reading.tools.wait.mock.calls, reading.photos[0].unsure_reason]).toEqual([[], [], 'not_finished']);
    });

    it('gets nothing when the reading ended meanwhile, or the photo was answered', async () => {
      const test = cutOff(29_500);
      test.tools.wait.mockImplementation(async () => { Object.assign(test.photos[0], { status: 'read', unsure_reason: null, card_amount: 5 }); });
      await test.send({ messageId: 5 });
      for (const over of [{ status: 'read', unsure_reason: null }, { unsure_reason: 'no_report' }, { unsure_reason: 'cut_off' }, { status: 'approved', unsure_reason: null }]) {
        const ended = cutOff(600_000, over);
        await ended.send({ messageId: 5 });
        expect(ended.texts(), JSON.stringify(over)).toEqual([]);
      }
      expect([test.texts(), test.photos[0].status]).toEqual([[], 'read']);
    });
  });

  it('shows once that it is being read, beside the reading, and only when it is read', async () => {
    const test = setUp();
    // Telegram takes its time with the reaction: the reading and its answer do not wait for it.
    let finish = () => {};
    test.tools.showReading.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const sending = test.send({ messageId: 5 });
    await vi.waitFor(() => expect(test.texts()).toHaveLength(1));
    finish();
    await sending;
    expect(test.tools.showReading.mock.calls).toEqual([[expect.objectContaining({ chatId: SQUARE_GROUP, messageId: 5 }), DEADLINE, expect.any(AbortSignal)]]);
    await test.send({ messageId: 5 });
    await test.send({ words: '01.01.2027' });
    expect(test.tools.showReading).toHaveBeenCalledTimes(1);

    const started = setUp(undefined, { clubs: [{ id: 'sq', business_day_start_hour: 6, terminal_reports_from: '2026-12-31' }] });
    await started.send({ words: '30.12.2026' });
    const unset = setUp(null);
    await unset.send();
    const full = setUp(undefined, { photos: Array.from({ length: MAX_PHOTOS_A_DAY }, (_, index) => ({
      id: `p${index}`, club_id: 'sq', chat_id: SQUARE_GROUP, message_id: -index - 1, business_date: '2026-12-20', created_at: '2026-12-31T10:00:00.000Z',
    })) });
    await full.send();
    for (const { tools } of [started, unset, full]) expect(tools.showReading).not.toHaveBeenCalled();
  });

  it('is shown as being read until the reading ends, also when it fails, and not while it is answered', async () => {
    const isRead = (test: ReturnType<typeof setUp>) => test.tools.showReading.mock.calls[0][2].aborted;
    const read = setUp();
    read.read.mockImplementation(async () => { expect(isRead(read)).toBe(false); return seen(report(12, 40_000)); });
    const lost = setUp();
    lost.tools.download.mockRejectedValue(new TelegramFileError('timeout'));
    const broken = setUp();
    broken.read.mockRejectedValue(new Error('down'));
    for (const test of [read, lost, broken]) {
      test.tools.reply.mockImplementation(async () => { expect(isRead(test)).toBe(true); return 900; });
      await test.send();
      expect(test.texts()).toHaveLength(1);
    }
  });

  it('shows the figures to compare: returns, the total, and card money counted from the counter', async () => {
    const line = async (read: AcceptedTerminalReport) => {
      const test = setUp(seen(read), {
        photos: [{ id: 'p', club_id: 'sq', chat_id: SQUARE_GROUP, message_id: 1, business_date: '2026-12-30', status: 'approved', withdrawn_at: null, created_at: '2026-12-30T10:00:00.000Z' }],
        readings: [{ photo_id: 'p', club_id: 'sq', terminal_number: TERMINAL, report_number: 11, kind: 'z', closed_at: '2026-12-30T23:00:00', gross_cash: 5_000, gross_card: 900_000, counted: true }],
      });
      await test.send();
      return test.texts()[0].split('\n').slice(0, 2);
    };
    expect(await line(report(12, 45_000, { cardReturns: 5_000, cashSales: 7_000, totalReceived: 52_000 }))).toEqual([
      '💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: наличные 7 000 сум, безналичные 45 000 сум, возврат безналичных 5 000 сум, всего 52 000 сум',
    ]);
    expect(await line({ ...lowerPart(12, 940_000), totalReceived: 43_000 })).toEqual([
      '💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: безналичные 40 000 сум, всего 43 000 сум',
    ]);
  });

  it('asks for a second look at an amount no shift has had, and still offers to approve it', async () => {
    const test = setUp(seen(report(12, 24_000_000), report(11, 240_000)));
    await test.send();
    expect(test.texts()[0].split('\n').slice(-2)).toEqual([
      '⚠️ Необычно большая сумма: № 12. Сверьте с отчётом, нет ли лишних нулей, и только потом нажимайте «Верно».', '❓ Сумма верна?',
    ]);
    await test.press('approved');
    expect(test.photos[0]).toMatchObject({ status: 'approved', card_amount: 24_240_000 });
  });

  describe('whose shift is of another date than the caption', () => {
    // 10:00 on 2 January in Tashkent, an hour after the business day of 2 January began: a photo without a date is for it.
    beforeEach(() => { vi.setSystemTime(new Date('2027-01-02T05:00:00Z')); });
    const club = { clubs: [{ id: 'sq', business_day_start_hour: 8 }] };
    const shift = (reportNumber: number, openedAt: string, closedAt = '2027-01-02T09:00:00') => report(reportNumber, 40_000, { openedAt, closedAt });
    const cautions = async (words: string, ...reports: AcceptedTerminalReport[]) => {
      const test = setUp(seen(...reports), club);
      await test.send({ words });
      expect(test.photos[0]).toMatchObject({ status: 'read' });
      expect(test.tools.reply.mock.calls[0][3]).toBeDefined();
      return test.texts()[0].split('\n').filter((line) => line.startsWith('⚠️'));
    };

    it('is offered with both times and the date it was sent for, above the question', async () => {
      const test = setUp(seen(shift(12, '2027-01-01T16:30:00')), club);
      await test.send({ words: '' });
      expect(test.texts()[0].split('\n').slice(-2)).toEqual([
        '⚠️ Отчёт № 12: смена открыта 01.01 16:30, закрыта 02.01 09:00, а фото за 02.01.2027. Проверьте дату.', '❓ Сумма верна?',
      ]);
      await test.press('approved');
      expect(test.photos[0]).toMatchObject({ status: 'approved', business_date: '2027-01-02' });
    });

    it('says which date the list does not show, and the closing as it was read', async () => {
      expect(await cautions('', shift(12, '16:30:00'))).toEqual(['⚠️ Отчёт № 12: смена открыта 16:30 (вероятно, 01.01), закрыта 02.01 09:00, а фото за 02.01.2027. Проверьте дату.']);
      expect(await cautions('', shift(12, '2026-12-31T16:30:00', '09:00:00'))).toEqual(['⚠️ Отчёт № 12: смена открыта 31.12.2026 16:30, закрыта 09:00, а фото за 02.01.2027. Проверьте дату.']);
    });

    it('is not asked about on a usual night, or when no date is known', async () => {
      for (const reading of [shift(12, '16:30:00'), shift(12, '2027-01-01T16:30:00'), shift(12, '02:10:00', '2027-01-02T04:30:00')]) expect(await cautions('01.01.2027', reading)).toEqual([]);
      expect(await cautions('', shift(12, '16:30:00', '09:00:00'))).toEqual([]);
      expect(await cautions('', report(12, 40_000, { openedAt: null, closedAt: '2027-01-02T09:00:00' }))).toEqual([]);
    });

    it('is asked about for three reports of a list at most', async () => {
      const lines = await cautions('', ...[16, 15, 14, 13, 12].map((number) => shift(number, '10:00:00', `2026-12-${number}T20:00:00`)));
      expect(lines).toHaveLength(4);
      expect(lines.at(-1)).toBe('⚠️ И ещё отчётов с другой датой: 2');
    });
  });

  it('is counted once when its terminal\'s number or its own was misread, and the reply says so before the buttons', async () => {
    const closedAt = '2026-12-31T22:10:18';
    const first = report(12, 40_000, { closedAt });
    for (const [again, said] of [
      [{ terminalNumber: '1000000007' }, '♻️ Отчёт № 12 уже подтверждён за 31.12.2026 с тем же временем закрытия, но с другим номером терминала: второй раз не считаю. Если это разные отчёты, напишите владельцу.'],
      [{ terminalNumber: '1000000007', closedAt: '2026-12-31T22:10:16' }, expect.stringContaining('с другим номером терминала')],
      [{ reportNumber: 17 }, '♻️ Отчёт № 17 закрыт в то же время, что и отчёт № 12, подтверждённый за 31.12.2026: второй раз не считаю. Если это разные отчёты, напишите владельцу.'],
    ] as const) {
      const test = setUp(seen(first));
      await test.send();
      await test.press('approved');
      test.read.mockResolvedValue(seen({ ...first, ...again }));
      await test.send();
      expect(test.tools.reply.mock.calls.at(-1)!.slice(1)).toEqual([expect.any(String), DEADLINE]);
      expect(test.texts().at(-1)!.split('\n')).toEqual([said, '📷 Если нужен другой отчёт, отправьте его фото.']);
      expect(test.photos[1]).toMatchObject({ status: 'unsure', unsure_reason: 'already_counted' });
    }
  });

  it('beside a report that is counted with another terminal number, can be approved and is cancelled with that one', async () => {
    const closedAt = '2026-12-31T22:10:18';
    const test = setUp(seen(report(12, 40_000, { closedAt })), {
      clubs: [{ id: 'sq', business_day_start_hour: 6, terminal_reports_from: '2026-12-31' }], entries: [{ club_id: 'sq', date: '2026-12-31', terminal_income: 0, terminal_kind: 'missing' }],
    });
    await test.send();
    await test.press('approved');
    const misread = { terminalNumber: '1000000007' };
    test.read.mockResolvedValue(seen(report(13, 5_000, misread), report(12, 40_000, { closedAt, ...misread })));
    await test.send();
    expect(test.photos[1]).toMatchObject({ status: 'read', card_amount: 5_000 });
    // Kept with the numbers it is counted with, or no photo would seem to count it.
    expect(test.readings.slice(1)).toMatchObject([{ report_number: 13, terminal_number: '1000000007', counted: true }, { report_number: 12, terminal_number: TERMINAL, counted: false }]);
    expect(await test.press('approved')).toMatchObject({ answer: '✅ Подтверждено' });
    expect(test.entries[0]).toMatchObject({ terminal_income: 45_000 });
    await test.press('withdrawn', { photoId: test.photos[0].id as string });
    expect(test.photos.map(({ withdrawn_at }) => Boolean(withdrawn_at))).toEqual([true, true]);
  });

  it('is not read above the day\'s limit, whatever date it is for', async () => {
    const sent = (count: number, over: Record<string, unknown> = {}) => Array.from({ length: count }, (_, index) => ({
      id: `p${index}`, club_id: 'sq', chat_id: SQUARE_GROUP, message_id: -index - 1, business_date: '2026-12-20', created_at: '2026-12-31T10:00:00.000Z', ...over,
    }));
    const full = setUp(undefined, { photos: sent(MAX_PHOTOS_A_DAY) });
    await full.send();
    expect([full.texts(), full.tools.download.mock.calls]).toEqual([[limitText()], []]);
    expect(full.photos.at(-1)).toMatchObject({ status: 'unsure', unsure_reason: 'too_many' });
    // The business day began at 06:00 in Tashkent; another club's photos do not count.
    const free = setUp(undefined, { photos: [...sent(MAX_PHOTOS_A_DAY - 1), ...sent(5, { created_at: '2026-12-31T00:59:00.000Z', chat_id: -9 }), ...sent(5, { club_id: 'al', chat_id: -8 })] });
    await free.send();
    expect(free.photos.at(-1)).toMatchObject({ status: 'read' });
  });

  it('is read in the other club\'s group too, as that club\'s', async () => {
    const test = setUp(undefined, { clubs: [{ id: 'sq', business_day_start_hour: 6 }, { id: 'al', business_day_start_hour: 6 }] });
    await test.send({ chatId: ALGORITM_GROUP });
    expect(test.photos).toMatchObject([{ club_id: 'al', chat_id: ALGORITM_GROUP, status: 'read', card_amount: 40_000 }]);
  });

  it('is ignored anywhere else or for another bot', async () => {
    const test = setUp();
    for (const over of [{ chatId: -100_500 }, { chatId: -3 }, { chatId: -4 }, { botName: 'other_bot' }]) await test.send(over);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', String(SQUARE_GROUP));
    await test.send();
    expect([test.texts().length, test.calls, logged]).toEqual([0, [], []]);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', String(ALGORITM_GROUP));
    await test.send({ botName: 'hoggish_hisobchi_bot' });
    expect(test.photos).toHaveLength(1);
  });

  it('asks to try later when nothing can read it or the database fails, and never throws', async () => {
    const unset = setUp(null);
    await unset.send();
    expect([unset.texts(), unset.photos]).toEqual([[failedText()], []]);
    for (const call of ['clubs.select', 'terminal_report_photos.insert', 'terminal_report_photos.select', 'terminal_report_readings.select', 'terminal_report_readings.insert', 'terminal_report_photos.update']) {
      const test = setUp();
      test.failing.add(call);
      await test.send();
      expect(test.texts(), call).toEqual([failedText()]);
      expect(test.photos.every(({ status }) => status === 'unsure')).toBe(true);
    }
    expect(logged).toEqual([
      '[telegram/terminal-reports] photo not read: no model is configured', ...Array(6).fill('[telegram/terminal-reports] photo not handled: 57P01'),
    ]);
  });

  it('asks for the photo again when Telegram does not give it, and keeps one whose reply was not sent', async () => {
    const test = setUp();
    test.tools.download.mockRejectedValueOnce(new TelegramFileError('timeout'));
    await test.send();
    expect(test.texts()).toEqual([unsureText('2026-12-31', 'no_file')]);
    expect(test.photos[0]).toMatchObject({ status: 'unsure', unsure_reason: 'no_file' });
    expect(logged).toEqual(['[telegram/terminal-reports] photo not downloaded: timeout']);
    test.tools.reply.mockResolvedValueOnce(null);
    await test.send();
    expect(test.photos[1]).toMatchObject({ status: 'read' });
    expect(test.photos[1]).not.toHaveProperty('reply_message_id');
  });
});

describe('a day whose Terminal comes from the reports', () => {
  const DAY = '2026-12-31';
  const HEAD = 'Текст\n✅ Подтвердил(а): Али';
  const CANCELLED = `↩️ Отменено, сумма не считается\n${HEAD}`;
  const on = (terminal?: Record<string, unknown>) => ({
    clubs: [{ id: 'sq', business_day_start_hour: 6, terminal_reports_from: DAY }],
    entries: terminal ? [{ club_id: 'sq', date: DAY, terminal_income: 0, terminal_kind: 'missing', ...terminal }] : [],
  });
  /** The day was closed a moment ago. */
  const CLOSING = () => ({ club_id: 'sq', date: DAY, collected_at: new Date(Date.now() - 1).toISOString() });
  /** A waiting photo of this amount and report, and its place among the photos. */
  async function sent(test: ReturnType<typeof setUp>, cardSales: number, reportNumber: number) {
    test.read.mockResolvedValue(seen(report(reportNumber, cardSales)));
    await test.send();
    return test.photos.at(-1) as { id: string; message_id: number };
  }

  it('is filled by an approval: the message says the sum and keeps only Cancel, and the group is told once what changed', async () => {
    const test = setUp(undefined, on({}));
    const first = await sent(test, 1_200_000, 12);
    expect(await test.press('approved')).toEqual({ answer: '✅ Подтверждено', alert: false, redrawn: [`${HEAD}\n📥 В кассу за 31.12.2026 записано: Терминал 1 200 000 сум`] });
    expect(test.left()).toEqual([['↩️ Отменить']]);
    expect(test.notices()).toEqual([[first.message_id, '💳 Терминал за 31.12.2026 изменён\n↔️ Было: 0 (нет отчёта), стало: 1 200 000 сум\n👤 Али']]);

    const second = await sent(test, 250_000, 13);
    await test.press('approved', { telegramUserId: ADMIN, personName: 'Иван' });
    expect(test.notices()).toEqual([[second.message_id, '💳 Терминал за 31.12.2026 изменён\n↔️ Было: 1 200 000 сум, стало: 1 450 000 сум\n👤 Иван']]);
    // The same press again changes nothing: the message is drawn as it was, nobody is told twice.
    expect(await test.press('approved', { personName: 'Иван', text: 'Текст' })).toEqual({
      answer: '✅ Уже подтверждено: Иван', alert: false, redrawn: ['Текст\n✅ Подтвердил(а): Иван\n📥 В кассу за 31.12.2026 записано: Терминал 1 450 000 сум'],
    });
    expect([test.left(), test.notices()]).toEqual([[['↩️ Отменить']], []]);
  });

  it('that is not saved, or was written by hand, is said so, and nobody is told of a change', async () => {
    for (const [stored, line] of [
      [on(), '📝 Сумма попадёт в кассу при сохранении дня'],
      [on({ terminal_kind: 'maintenance', terminal_income: 5 }), '🛠 Терминал за этот день записан вручную, сумма не изменена'],
      [on({ terminal_kind: null, terminal_income: 5 }), '🛠 Терминал за этот день записан вручную, сумма не изменена'],
    ] as const) {
      const test = setUp(undefined, stored as Parameters<typeof fakeReportsDb>[0]);
      await test.send();
      // A second press while the first one's message is on its way says the same.
      for (const answer of ['✅ Подтверждено', '✅ Уже подтверждено: Али']) {
        expect(await test.press('approved')).toEqual({ answer, alert: false, redrawn: [`${HEAD}\n${line}`] });
        expect([test.left(), test.notices()]).toEqual([[['↩️ Отменить']], []]);
      }
      expect(await test.press('withdrawn', { telegramUserId: 77, personName: 'Гость', text: `${HEAD}\n${line}` })).toEqual({
        answer: '↩️ Отменено', alert: false, redrawn: [`${CANCELLED}\n↩️ Отменил(а): Гость`],
      });
      expect([test.left(), test.notices()]).toEqual([[[]], []]);
    }
  });

  it('a photo is taken back by anybody of the group, once; who did it is the last line, and the group is told', async () => {
    const test = setUp(undefined, on({}));
    const first = await sent(test, 1_200_000, 12);
    await test.press('approved');
    const second = await sent(test, 250_000, 13);
    await test.press('approved');
    const guest = { telegramUserId: 77, personName: 'Гость', text: `${HEAD}\n📥 В кассу за 31.12.2026 записано: Терминал 1 450 000 сум` };
    expect(await test.press('withdrawn', { ...guest, photoId: first.id })).toEqual({
      answer: '↩️ Отменено', alert: false, redrawn: [`${CANCELLED}\n📥 Терминал за 31.12.2026 теперь: 250 000 сум\n↩️ Отменил(а): Гость`],
    });
    expect(test.tools.isGroupAdmin).not.toHaveBeenCalled();
    expect([test.left(), test.notices()]).toEqual([[[]], [[first.message_id, '💳 Терминал за 31.12.2026 изменён\n↔️ Было: 1 450 000 сум, стало: 250 000 сум\n👤 Гость']]]);

    await test.press('withdrawn', { ...guest, photoId: second.id });
    expect(test.tools.redraw.mock.calls[0][1]).toBe(`${CANCELLED}\n⚠️ Терминал за 31.12.2026: 0, нет отчёта. Отправьте фото\n↩️ Отменил(а): Гость`);
    expect(test.notices()[0][1]).toContain('↔️ Было: 250 000 сум, стало: 0 (нет отчёта)');
    // Again, by either button: it is told who did it, and nothing changes.
    for (const decision of ['withdrawn', 'approved'] as const) {
      expect(await test.press(decision, { ...guest, telegramUserId: SENDER, personName: 'Али', photoId: second.id })).toMatchObject({
        answer: '↩️ Уже отменено: Гость', redrawn: [expect.stringMatching(/↩️ Отменил\(а\): Гость$/)],
      });
      expect(test.notices()).toEqual([]);
    }
    // Its report is counted from another photo now.
    await sent(test, 850_000, 12);
    await test.press('approved');
    expect(test.notices()[0][1]).toContain('↔️ Было: 0 (нет отчёта), стало: 850 000 сум');
  });

  it('a photo that left a report to the cancelled one goes with it, and both the message and the notice name what to send again', async () => {
    const test = setUp(undefined, on({}));
    const first = await sent(test, 900_000, 12);
    await test.press('approved');
    test.read.mockResolvedValue(seen(report(13, 100_000), report(12, 900_000)));
    await test.send();
    await test.press('approved');
    // A third one was read while both counted and waits.
    test.read.mockResolvedValue(seen(report(14, 7_000), report(13, 100_000)));
    await test.send();
    await test.press('withdrawn', { photoId: first.id, personName: 'Гость' });
    const again = '📷 С ним отменены другие фото этого дня. Отправьте ещё раз отчёты: № 12, № 13';
    expect(test.tools.redraw.mock.calls[0][1]).toContain(`0, нет отчёта. Отправьте фото\n${again}\n↩️ Отменил(а): Гость`);
    expect(test.notices().map(([, text]) => text)).toEqual([`💳 Терминал за 31.12.2026 изменён\n↔️ Было: 1 000 000 сум, стало: 0 (нет отчёта)\n👤 Гость\n${again}`]);
    expect(await test.press('approved')).toEqual({ answer: PRESS_TEXTS.needsReread(), alert: true, redrawn: [] });
    expect([test.photos[2].status, test.notices()]).toEqual(['read', []]);
  });

  it('a photo cancelled together with the pressed one has its own message drawn again, without the approval and its button', async () => {
    const test = setUp(undefined, on({}));
    // A photo's answer, and the notice of its approval.
    for (const id of [901, 950, 902, 951]) test.tools.reply.mockResolvedValueOnce(id);
    const first = await sent(test, 900_000, 12);
    await test.press('approved', { messageId: 901 });
    test.read.mockResolvedValue(seen(report(13, 100_000), report(12, 900_000)));
    await test.send();
    const second = test.photos[1];
    await test.press('approved', { messageId: 902 });
    await test.press('withdrawn', { photoId: first.id, messageId: 901, personName: 'Гость' });
    expect(test.tools.redraw.mock.calls.map(([{ chatId, messageId }]) => [chatId, messageId])).toEqual([[SQUARE_GROUP, 901], [SQUARE_GROUP, 902]]);
    expect(test.tools.redraw.mock.calls[1].slice(1)).toEqual([[
      '↩️ Отменено, сумма не считается',
      '💳 Терминал за 31.12.2026: 100 000 сум',
      '♻️ Отменено вместе с другим фото этого дня: у них был общий отчёт',
      '⚠️ Терминал за 31.12.2026: 0, нет отчёта. Отправьте фото',
      '↩️ Отменил(а): Гость',
    ].join('\n'), DEADLINE, null]);

    // One whose message was not noted is left as it is; its own button then says that it was cancelled.
    second.reply_message_id = null;
    second.withdrawn_at = null;
    test.photos[0].withdrawn_at = null;
    Object.assign(test.entries[0], { terminal_kind: 'report', terminal_income: 1_000_000 });
    await test.press('withdrawn', { photoId: first.id });
    expect(test.tools.redraw).toHaveBeenCalledTimes(1);
    expect(await test.press('withdrawn', { photoId: second.id as string })).toMatchObject({ answer: '↩️ Уже отменено: Али' });
    expect(test.tools.redraw).toHaveBeenCalledTimes(1);
  });

  it('a report that a photo of another date left to the cancelled one is named with that date, and can be sent again', async () => {
    const NEXT = '2027-01-01';
    vi.setSystemTime(new Date('2027-01-01T18:00:00Z'));
    const test = setUp(undefined, on({}));
    test.entries.push({ club_id: 'sq', date: NEXT, terminal_income: 0, terminal_kind: 'missing' });
    const first = await sent(test, 900_000, 12);
    await test.press('approved');
    const both = seen(report(13, 100_000), report(12, 900_000));
    test.read.mockResolvedValue(both);
    await test.send({ words: '01.01.2027' });
    await test.press('approved');
    expect(test.entries[1]).toMatchObject({ terminal_income: 100_000 });

    await test.press('withdrawn', { photoId: first.id, personName: 'Гость' });
    const uncounted = '⚠️ На подтверждённом фото за 01.01.2027 есть отчёт № 12: теперь это не посчитано ни за один день. Если относится к 01.01.2027, отправьте то фото ещё раз: /terminal 01.01.2027';
    expect(test.tools.redraw.mock.calls.map(([, text]) => text)).toEqual([`${CANCELLED}\n⚠️ Терминал за 31.12.2026: 0, нет отчёта. Отправьте фото\n${uncounted}\n↩️ Отменил(а): Гость`]);
    expect(test.notices().map(([, text]) => text)).toEqual([`💳 Терминал за 31.12.2026 изменён\n↔️ Было: 900 000 сум, стало: 0 (нет отчёта)\n👤 Гость\n${uncounted}`]);
    // The photo of the other date stays, and so does its day.
    expect([test.photos[1].withdrawn_at, test.entries[1].terminal_income]).toEqual([null, 100_000]);
    // A second press, by somebody whose message was not drawn again, says the same.
    expect((await test.press('withdrawn', { photoId: first.id })).redrawn[0]).toContain(uncounted);

    // What the line asks for puts the report in that day, once.
    await test.send({ words: '01.01.2027' });
    await test.press('approved');
    expect(test.entries[1]).toMatchObject({ terminal_income: 1_000_000 });
  });

  it('a cancel whose traces cannot be read still says that it was cancelled', async () => {
    const test = setUp(undefined, on({}));
    await test.send();
    await test.press('approved');
    test.failing.add('terminal_report_readings.select').add('daily_cash_entries.select');
    expect(await test.press('withdrawn', { personName: 'Гость' })).toEqual({ answer: '↩️ Отменено', alert: false, redrawn: [`${CANCELLED}\n↩️ Отменил(а): Гость`] });
    expect(test.notices()).toHaveLength(1);
  });

  it('that was closed without a report is filled all the same, and the message and the notice say how this money is collected', async () => {
    const test = setUp(undefined, { ...on({}), collections: [CLOSING()] });
    const first = await sent(test, 1_200_000, 12);
    const CLOSED = '🔒 День был закрыт без отчёта. Если эта сумма ещё не собрана, владелец собирает её за этот день в Отчётах: «Дневной доход клуба», затем «Забрать деньги».';
    const FILLED = `${HEAD}\n📥 В кассу за 31.12.2026 записано: Терминал 1 200 000 сум\n${CLOSED}`;
    expect(await test.press('approved')).toEqual({ answer: '✅ Подтверждено', alert: false, redrawn: [FILLED] });
    expect([test.left(), test.notices()]).toEqual([[['↩️ Отменить']], [[first.message_id, `💳 Терминал за 31.12.2026 изменён\n↔️ Было: 0 (нет отчёта), стало: 1 200 000 сум\n👤 Али\n${CLOSED}`]]]);
    // A second press says the same, once; from a message that has the line already too.
    for (const text of ['Текст\n❓ Сумма верна?', FILLED]) expect(await test.press('approved', { text })).toMatchObject({ answer: '✅ Уже подтверждено: Али', redrawn: [FILLED] });
    // The day has a report now: what comes after waits for the owner.
    expect(await test.press('withdrawn')).toEqual({ answer: PRESS_TEXTS.dayCollected(), alert: true, redrawn: [] });
    const second = await sent(test, 250_000, 13);
    expect(await test.press('approved')).toEqual({ answer: PRESS_TEXTS.dayCollected(), alert: true, redrawn: [] });
    expect([second, test.entries[0]]).toMatchObject([{ status: 'read' }, { terminal_income: 1_200_000, terminal_kind: 'report' }]);
    // Reopened and cancelled, the line goes with the amount.
    test.collections.length = 0;
    expect((await test.press('withdrawn', { photoId: first.id, text: FILLED })).redrawn).toEqual([`${CANCELLED}\n⚠️ Терминал за 31.12.2026: 0, нет отчёта. Отправьте фото\n↩️ Отменил(а): Али`]);
  });

  it('closed: a report without card money leaves nothing to collect, and one approved before the closing is no late one', async () => {
    const test = setUp(undefined, { ...on({}), collections: [CLOSING()] });
    await sent(test, 0, 12);
    expect((await test.press('approved')).redrawn).toEqual([`${HEAD}\n📥 В кассу за 31.12.2026 записано: Терминал 0 сум`]);

    const before = setUp(undefined, on({}));
    await sent(before, 900, 12);
    await before.press('approved');
    before.collections.push({ ...CLOSING(), collected_at: new Date(Date.now() + 60_000).toISOString() });
    expect((await before.press('approved')).redrawn).toEqual([`${HEAD}\n📥 В кассу за 31.12.2026 записано: Терминал 900 сум`]);

    // Nor does a closed day that is not of the reports say so, at the first press or the second.
    const typed = setUp(undefined, { ...on({ terminal_kind: null, terminal_income: 5 }), collections: [CLOSING()] });
    await sent(typed, 900, 12);
    for (let press = 1; press <= 2; press += 1) {
      expect((await typed.press('approved')).redrawn).toEqual([`${HEAD}\n🛠 Терминал за этот день записан вручную, сумма не изменена`]);
    }
  });

  it('of a month the owner closed changes nothing (278): the alert names the month, also where the day is closed too', async () => {
    const MONTH = { club_id: 'sq', month: `${DAY.slice(0, 7)}-01` };
    const refused = { answer: PRESS_TEXTS.monthClosed(), alert: true, redrawn: [] };
    // A late photo of a day closed without a report, a day with no entry yet, and a day closed with a report.
    for (const [terminal, collections] of [[{}, [CLOSING()]], [undefined, []], [{ terminal_kind: 'report' }, [CLOSING()]]] as const) {
      const test = setUp(undefined, { ...on(terminal), collections: [...collections], monthCloses: [MONTH] });
      await test.send();
      expect(await test.press('approved')).toEqual(refused);
      expect([test.photos[0].status, test.notices()]).toEqual(['read', []]);
      // Saying that the photo is wrong changes no sum.
      expect(await test.press('denied')).toMatchObject({ alert: false });
    }
    const approved = setUp(undefined, on({}));
    await approved.send();
    await approved.press('approved');
    approved.monthCloses.push(MONTH);
    expect(await approved.press('withdrawn')).toEqual(refused);
    expect(approved.photos[0].withdrawn_at).toBeNull();
    // Reopened, the same button works.
    approved.monthCloses.length = 0;
    expect(await approved.press('withdrawn')).toMatchObject({ answer: '↩️ Отменено' });
    expect(PRESS_TEXTS.monthClosed().length).toBeLessThanOrEqual(200);
  });

  it('that is closed, or whose money is spent, changes nothing: an alert says why, and the buttons stay', async () => {
    const closed = setUp(undefined, { ...on({ terminal_kind: 'report' }), collections: [CLOSING()] });
    await closed.send();
    expect(await closed.press('approved')).toEqual({ answer: PRESS_TEXTS.dayCollected(), alert: true, redrawn: [] });
    expect([closed.photos[0].status, closed.notices()]).toEqual(['read', []]);

    const test = setUp(undefined, on({}));
    await test.send();
    await test.press('approved');
    test.entries[0].spent = 1;
    expect(await test.press('withdrawn')).toEqual({ answer: PRESS_TEXTS.moneySpent(), alert: true, redrawn: [] });
    test.collections.push(CLOSING());
    expect(await test.press('withdrawn')).toEqual({ answer: PRESS_TEXTS.dayCollected(), alert: true, redrawn: [] });
    expect([test.photos[0].withdrawn_at, test.notices()]).toEqual([null, []]);
  });

  it('a photo of another chat, a waiting one and a database that fails are not taken back', async () => {
    const test = setUp(undefined, on({}));
    await test.send();
    expect(await test.press('withdrawn')).toMatchObject({ answer: PRESS_TEXTS.unknown(), redrawn: [] });
    await test.press('approved');
    expect(await test.press('withdrawn', { chatId: ALGORITM_GROUP })).toMatchObject({ answer: PRESS_TEXTS.unknown(), redrawn: [] });
    test.failing.add('rpc terminal_report_withdraw_photo');
    expect(await test.press('withdrawn')).toEqual({ answer: PRESS_TEXTS.failed(), alert: true, redrawn: [] });
    expect(test.photos[0].withdrawn_at).toBeNull();
  });

  it('a change is told also when what it was cannot be read, without the amounts', async () => {
    const test = setUp(undefined, on({}));
    await test.send();
    test.failing.add('entry_audit_logs.select').add('daily_cash_entries.select');
    expect(await test.press('approved')).toMatchObject({ answer: '✅ Подтверждено', redrawn: [`${HEAD}\n📥 Записано в кассу за 31.12.2026`] });
    expect(test.notices().map(([, text]) => text)).toEqual(['💳 Терминал за 31.12.2026 изменён\n👤 Али']);
    expect(logged).toEqual(Array(2).fill('[telegram/terminal-reports] outcome not read: 57P01'));
  });
});

describe('a club\'s first days of reports', () => {
  const DAY = '2026-12-31';
  // The business day of 31 December begins at 06:00 in Tashkent.
  const started = (over: Record<string, unknown> = {}) => ({ clubs: [{ id: 'sq', business_day_start_hour: 6, terminal_reports_from: DAY, ...over }] });
  const closing = (reportNumber: number, cardSales: number, closedAt: string | null, over: Partial<AcceptedTerminalReport> = {}) => report(reportNumber, cardSales, { closedAt, ...over });
  const CAUTION = '⚠️ Смена могла начаться раньше 31.12.2026 06:00: № 12. Если в ней есть продажи за дни, введённые вручную, нажмите «Неверно» и напишите владельцу.';
  const BEFORE = '✍️ Отчёт № 11 закрыт до 31.12.2026 06:00: Терминал за те дни введён вручную, не считаю';
  /** The reply to the last photo: its lines and whether it has buttons. */
  const answer = (test: ReturnType<typeof setUp>) => {
    const [, text, , keyboard] = test.tools.reply.mock.calls.at(-1)!;
    return { lines: text.split('\n'), buttons: keyboard !== undefined };
  };

  it('leaves out and names a report closed before the start hour of the start date, and the rest can be approved', async () => {
    const test = setUp(seen(closing(12, 40_000, '2026-12-31T23:00:00'), closing(11, 800_000, '2026-12-31T04:10:00')), {
      ...started(), entries: [{ club_id: 'sq', date: DAY, terminal_income: 0, terminal_kind: 'missing' }],
    });
    await test.send();
    expect(answer(test)).toEqual({ lines: ['💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум', BEFORE, CAUTION, '❓ Сумма верна?'], buttons: true });
    expect(test.photos[0]).toMatchObject({ status: 'read', card_amount: 40_000 });
    // An uncounted report that no approved photo counts would keep the photo from being approved.
    expect(test.readings).toMatchObject([{ report_number: 12, counted: true }]);
    await test.press('approved');
    expect(test.entries[0]).toMatchObject({ terminal_income: 40_000, terminal_kind: 'report' });
  });

  it('leaves out the last typed day\'s shift that closed after the start hour, and counts the next one', async () => {
    const typed = closing(11, 800_000, '2026-12-31T08:06:10', { openedAt: '16:30:20' });
    const first = (closedAt: string) => closing(12, 40_000, closedAt, { openedAt: '16:30:00' });
    const line = (opened: string) => `✍️ Отчёт № 11 не считаю: это смена дня, введённого вручную (открыта ${opened}, закрыта 31.12.2026 08:06)`;
    const test = setUp(seen(typed), {
      ...started({ business_day_start_hour: 8 }), entries: [{ club_id: 'sq', date: DAY, terminal_income: 0, terminal_kind: 'missing' }],
    });
    await test.send();
    expect(answer(test)).toEqual({ lines: [line('16:30'), '📷 Если нужен другой отчёт, отправьте его фото.'], buttons: false });
    expect(test.photos[0]).toMatchObject({ status: 'unsure', unsure_reason: 'before_start', card_amount: null });
    test.read.mockResolvedValue(seen({ ...typed, openedAt: '2026-12-30T16:30:20' }));
    await test.send();
    expect(answer(test).lines[0]).toBe(line('30.12.2026 16:30'));

    // Alone and without its date, the next one cannot be told; beside the one before it, it can.
    test.read.mockResolvedValue(seen(first('01:30:00')));
    await test.send();
    expect(test.photos.at(-1)).toMatchObject({ unsure_reason: 'no_close_date' });
    for (const closedAt of ['01:30:00', '2027-01-01T01:30:00']) {
      test.read.mockResolvedValue(seen(first(closedAt), typed));
      await test.send();
      expect(answer(test), closedAt).toEqual({ lines: ['💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум', line('16:30'), '❓ Сумма верна?'], buttons: true });
    }
    await test.press('approved');
    expect(test.entries[0]).toMatchObject({ terminal_income: 40_000, terminal_kind: 'report' });
  });

  it('counts a report whose opening is not on the photo from the start on, with a caution', async () => {
    const test = setUp(seen(closing(12, 40_000, '2026-12-31T06:00:00', { openedAt: null })), started());
    await test.send();
    expect(answer(test)).toEqual({ lines: ['💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум', CAUTION, '❓ Сумма верна?'], buttons: true });
    await test.press('approved');
    // The next one was opened after this one was closed.
    test.read.mockResolvedValue(seen(closing(13, 5_000, '2026-12-31T23:00:00')));
    await test.send();
    expect(answer(test).lines).toEqual(['💳 Терминал за 31.12.2026: 5 000 сум', '🧾 Отчёт № 13: наличные 0 сум, безналичные 5 000 сум', '❓ Сумма верна?']);
    test.read.mockResolvedValue(seen(closing(20, 5_000, '2026-12-31T23:00:00', { terminalNumber: '2', openedAt: '2026-12-31T07:00:00' })));
    await test.send();
    expect(answer(test).lines).toHaveLength(3);
  });

  it('has no amount and no buttons when every report is before the start, or counted before', async () => {
    const test = setUp(seen(closing(11, 800_000, '2026-12-31T04:10:00')), started());
    await test.send();
    expect(answer(test)).toEqual({ lines: [BEFORE, '📷 Если нужен другой отчёт, отправьте его фото.'], buttons: false });
    expect(test.photos[0]).toMatchObject({ status: 'unsure', unsure_reason: 'before_start', card_amount: null });
    expect(test.readings).toMatchObject([{ report_number: 11, counted: false }]);

    const twelve = closing(12, 40_000, '2026-12-31T23:00:00');
    test.read.mockResolvedValue(seen(twelve));
    await test.send();
    await test.press('approved');
    test.read.mockResolvedValue(seen(twelve, closing(11, 800_000, '2026-12-31T04:10:00')));
    await test.send();
    expect(answer(test)).toEqual({ lines: [expect.stringContaining('№ 12 уже подтверждён за 31.12.2026'), BEFORE, expect.stringContaining('отправьте его фото')], buttons: false });
    expect(test.photos.at(-1)).toMatchObject({ unsure_reason: 'before_start' });
  });

  it('asks for the closing date when it is not on the photo, until an earlier report is known to be closed since the start', async () => {
    const clock = seen(closing(15, 7_000, '03:10:00'));
    const test = setUp(clock, started());
    await test.send();
    expect(answer(test)).toEqual({ lines: unsureText(DAY, 'no_close_date').split('\n'), buttons: false });
    expect(test.photos[0]).toMatchObject({ status: 'unsure', unsure_reason: 'no_close_date', card_amount: null });
    expect(test.readings).toMatchObject([{ counted: false }]);

    // Three reports back: not the one right before.
    test.read.mockResolvedValue(seen(closing(12, 40_000, '2026-12-31T23:00:00')));
    await test.send();
    await test.press('approved');
    test.read.mockResolvedValue(clock);
    await test.send();
    expect(answer(test)).toEqual({ lines: ['💳 Терминал за 31.12.2026: 7 000 сум', '🧾 Отчёт № 15: наличные 0 сум, безналичные 7 000 сум', '⚠️ Отчёты № 13–14 не подтверждены', '❓ Сумма верна?'], buttons: true });
    await test.press('approved');
    // The last counted report has no date of its own; the last dated one is still found.
    test.read.mockResolvedValue(seen(closing(17, 9_000, '04:10:00')));
    await test.send();
    expect(answer(test)).toMatchObject({ lines: [expect.stringContaining('9 000 сум'), expect.any(String), '⚠️ Отчёт № 16 не подтверждён', '❓ Сумма верна?'], buttons: true });
    // Cancelled, it is no proof any more, and its reports are judged anew.
    await test.press('withdrawn', { photoId: test.photos[1].id as string });
    await test.send();
    expect(test.photos.at(-1)).toMatchObject({ unsure_reason: 'no_close_date' });
  });

  describe('a printed report', () => {
    // 11:30 on 1 January in Tashkent, half an hour after the shift of 31 December was closed.
    beforeEach(() => { vi.setSystemTime(new Date('2027-01-01T06:30:00Z')); });
    const club = { ...started({ business_day_start_hour: 8 }), entries: [{ club_id: 'sq', date: DAY, terminal_income: 0, terminal_kind: 'missing' }] };
    const slip = (over: Partial<AcceptedTerminalReport> = {}) => report(12, 40_000, {
      openedAt: '2026-12-31T17:20:05', closedAt: '2027-01-01T11:05:40', totalReceived: 40_000, ...over,
    });
    /** The same report on the screen, scrolled down: no sales, but the counters. */
    const screen = slip({ kind: null, cardSales: null, cashSales: null, cardReturns: null, cashReturns: null, grossCash: 5_000, grossCard: 900_000 });

    it('of the first day, closed the next morning, has its card amount and the buttons', async () => {
      const test = setUp(seen(slip({ cashSales: 3_000, totalReceived: 43_000 })), club);
      await test.send({ words: '31.12.2026' });
      // No caution: both its times have a date, after the start.
      expect(answer(test)).toEqual({ lines: ['💳 Терминал за 31.12.2026: 40 000 сум', '🧾 Отчёт № 12: наличные 3 000 сум, безналичные 40 000 сум, всего 43 000 сум', '❓ Сумма верна?'], buttons: true });
      expect(test.photos[0]).toMatchObject({ status: 'read', business_date: DAY, card_amount: 40_000 });
      await test.press('approved');
      expect(test.entries[0]).toMatchObject({ terminal_income: 40_000, terminal_kind: 'report' });
    });

    it('and the same report on the screen are counted once', async () => {
      const test = setUp(seen(slip()), club);
      await test.send({ words: '31.12.2026' });
      await test.press('approved');
      test.read.mockResolvedValue(seen(screen));
      await test.send({ words: '31.12.2026' });
      expect(answer(test)).toMatchObject({ lines: [expect.stringContaining('№ 12 уже подтверждён за 31.12.2026'), expect.any(String)], buttons: false });
      expect(test.photos[1]).toMatchObject({ status: 'unsure', unsure_reason: 'already_counted' });
    });

    it('is asked for when only the lower part of the screen was sent and the counter before it is not known', async () => {
      const test = setUp(seen(screen), club);
      await test.send({ words: '31.12.2026' });
      expect(answer(test)).toEqual({ lines: unsureText(DAY, 'no_amount', [{ cause: 'no_card_figure', reportNumber: 12 }]).split('\n'), buttons: false });
      expect(answer(test).lines[2]).toContain('бумажный Z-отчёт');
      expect(test.photos[0]).toMatchObject({ status: 'unsure', unsure_reason: 'no_amount' });
    });
  });

  it('names the numbers between the last approved report of the terminal and this one, and can still be approved', async () => {
    const since = { closedAt: '2026-12-31T20:00:00', openedAt: '2026-12-31T10:00:00' };
    const test = setUp(seen(report(12, 40_000, since)), started());
    const gaps = async (...reports: AcceptedTerminalReport[]) => {
      test.read.mockResolvedValue(seen(...reports));
      await test.send();
      expect(test.photos.at(-1)).toMatchObject({ status: 'read' });
      return answer(test).lines.filter((line) => line.includes('не подтвержд'));
    };
    // The first one: nothing is known of the numbers before it.
    expect(await gaps(report(12, 40_000, since))).toEqual([]);
    await test.press('approved');
    expect(await gaps(report(13, 1_000))).toEqual([]);
    expect(await gaps(report(14, 1_000))).toEqual(['⚠️ Отчёт № 13 не подтверждён']);
    expect(await gaps(report(18, 1_000), report(15, 1_000))).toEqual(['⚠️ Отчёты № 13–14, № 16–17 не подтверждены']);
    // Another terminal counts its own.
    expect(await gaps(report(40, 1_000, { terminalNumber: '2', openedAt: '2026-12-31T10:00:00' }))).toEqual([]);
    expect(await gaps(report(14, 1_000))).toEqual(['⚠️ Отчёт № 13 не подтверждён']);
    await test.press('approved');
    // An older one, whose place is before the last approved report.
    expect(await gaps(report(13, 1_000))).toEqual([]);
    // A photo approved for a day that was typed says nothing about the reports since.
    test.photos.forEach((photo) => { photo.business_date = '2026-12-30'; });
    expect(await gaps(report(16, 1_000))).toEqual([]);
  });

  it('does not read a photo of a day before the start, which is typed', async () => {
    const test = setUp(undefined, started());
    await test.send({ words: '30.12.2026' });
    expect(answer(test)).toEqual({ lines: [
      '✍️ Терминал за 30.12.2026 вводится вручную, фото за этот день не считаю.', '📅 По фото считаю только с 31.12.2026. Подпись к фото: /terminal 31.12.2026 или позже.',
    ], buttons: false });
    expect([test.photos, test.tools.download.mock.calls]).toEqual([[], []]);
    await test.send({ words: '31.12.2026' });
    expect(test.photos).toMatchObject([{ status: 'read' }]);
  });

  it('does not suggest a caption of a day that has not come yet', async () => {
    const test = setUp(undefined, started({ terminal_reports_from: '2027-01-02' }));
    await test.send({ words: '' });
    expect(answer(test)).toEqual({ lines: [
      '✍️ Терминал за 31.12.2026 вводится вручную, фото за этот день не считаю.', '📅 До 02.01.2027 Терминал вводится вручную. Отправляйте фото отчётов начиная с этого дня.',
    ], buttons: false });
    expect(test.photos).toEqual([]);
  });

  it('asks again when the closing date cannot be: in the future, or before the start after a report closed since it', async () => {
    const test = setUp(seen(closing(12, 40_000, '2027-12-31T23:00:00')), started());
    await test.send();
    expect(test.photos.at(-1)).toMatchObject({ status: 'unsure', unsure_reason: 'no_close_date' });
    test.read.mockResolvedValue(seen(closing(13, 5_000, '2025-12-31T23:00:00'), closing(12, 40_000, '2026-12-31T23:00:00')));
    await test.send();
    expect(answer(test)).toEqual({ lines: unsureText(DAY, 'no_close_date').split('\n'), buttons: false });
    expect(test.photos.at(-1)).toMatchObject({ status: 'unsure', unsure_reason: 'no_close_date', card_amount: null });
  });

  it('changes nothing for a club without a start date, but for the date to check', async () => {
    const reports = seen(closing(12, 40_000, '03:10:00'), closing(11, 800_000, '2020-01-01T04:10:00'));
    const test = setUp(reports, started({ terminal_reports_from: null }));
    await test.send({ words: '30.12.2026' });
    expect(answer(test)).toEqual({ lines: ['💳 Терминал за 30.12.2026: 840 000 сум', '🧾 Отчёт № 12: наличные 0 сум, безналичные 40 000 сум', '🧾 Отчёт № 11: наличные 0 сум, безналичные 800 000 сум',
      '⚠️ Отчёт № 11: смена открыта 10:00 (вероятно, 31.12.2019), закрыта 01.01.2020 04:10, а фото за 30.12.2026. Проверьте дату.', '❓ Сумма верна?'], buttons: true });
    expect(test.readings.map(({ counted }) => counted)).toEqual([true, true]);
    // By the reports' numbers and by their closings; nothing of the start date.
    expect(test.calls.filter((call) => call === 'terminal_report_readings.select')).toHaveLength(2);
  });
});

describe('the buttons', () => {
  it('approve or deny once, by the sender or an administrator, and the message shows who', async () => {
    const test = setUp();
    await test.send();
    expect(await test.press('approved')).toEqual({ answer: '✅ Подтверждено', alert: false, redrawn: ['Текст\n✅ Подтвердил(а): Али'] });
    expect(test.photos[0]).toMatchObject({ status: 'approved', decided_by_telegram_user_id: SENDER, decided_by_name: 'Али', decided_at: NOW.toISOString() });
    expect(test.tools.isGroupAdmin).not.toHaveBeenCalled();
    // A press on a decided photo changes nothing.
    expect(await test.press('denied', { telegramUserId: ADMIN, personName: 'Вали' })).toEqual({
      answer: '✅ Уже подтверждено: Али', alert: false, redrawn: ['Текст\n✅ Подтвердил(а): Али'],
    });
    expect(test.photos[0]).toMatchObject({ status: 'approved', decided_by_name: 'Али' });

    await test.send({ messageId: 7 });
    test.photos[1].status = 'read';
    expect(await test.press('denied', { telegramUserId: ADMIN, personName: 'Вали', text: null })).toMatchObject({
      redrawn: [expect.stringMatching(/^❌ Отклонено, в кассу не записано\n💳 Терминал за 31\.12\.2026: .*\n❌ Отклонил\(а\): Вали\. Отправьте новое фото\.$/)],
    });
  });

  describe('leave a message that says what became of the amount', () => {
    const photo = { businessDate: '2026-12-31', cardAmount: 24_040_000 };
    const KEPT = [
      '💳 Терминал за 31.12.2026: 24 040 000 сум',
      '🧾 Отчёт № 12: наличные 0 сум, безналичные 24 040 000 сум',
      '♻️ Отчёт № 11 уже подтверждён за 30.12.2026, второй раз не считаю',
      '⚠️ Не посчитан отчёт № 13: виден не полностью',
      '⚠️ Отчёт № 10 не подтверждён',
    ];
    const DATE = '⚠️ Отчёт № 12: смена открыта 30.12 16:30, закрыта 31.12 09:00, а фото за 31.12.2026. Проверьте дату.';
    const shown = [
      ...KEPT,
      '⚠️ Смена могла начаться раньше 31.12.2026 06:00: № 12. Если в ней есть продажи за дни, введённые вручную, нажмите «Неверно» и напишите владельцу.',
      '⚠️ Необычно большая сумма: № 12. Сверьте с отчётом, нет ли лишних нулей, и только потом нажимайте «Верно».',
      DATE, '❓ Сумма верна?',
    ].join('\n');
    const approved = { status: 'approved', name: 'Али', day: ['📥 В кассу за 31.12.2026 записано: Терминал 24 040 000 сум'] } as const;
    const cancelled = { ...approved, day: ['⚠️ Терминал за 31.12.2026: 0, нет отчёта. Отправьте фото', '📷 С ним отменены другие фото этого дня. Отправьте ещё раз отчёты: № 12'], cancelledBy: 'Гость' };
    const denied = { status: 'denied', name: 'Али' } as const;
    const APPROVED = [...KEPT, DATE, '✅ Подтвердил(а): Али', ...approved.day];
    const CANCELLED = ['↩️ Отменено, сумма не считается', ...KEPT, DATE, '✅ Подтвердил(а): Али', ...cancelled.day, '↩️ Отменил(а): Гость'];
    const DENIED = ['❌ Отклонено, в кассу не записано', ...KEPT, DATE, '❌ Отклонил(а): Али. Отправьте новое фото.'];

    it('without the question and the cautions that name a button, and an amount that does not count says so first', () => {
      expect(decidedText(shown, photo, approved).split('\n')).toEqual(APPROVED);
      expect(decidedText(APPROVED.join('\n'), photo, cancelled).split('\n')).toEqual(CANCELLED);
      expect(decidedText(shown, photo, denied).split('\n')).toEqual(DENIED);
    });

    it('the same when it is drawn again, and from what an earlier version wrote', () => {
      for (const [lines, fate] of [[APPROVED, approved], [CANCELLED, cancelled], [DENIED, denied]] as const) expect(decidedText(lines.join('\n'), photo, fate).split('\n')).toEqual(lines);
      // Approved and denied by the version before: the question and the cautions were left in, and nothing was above the amount.
      expect(decidedText(`${shown}\n✅ Подтвердил(а): Али\n${approved.day[0]}`, photo, cancelled).split('\n')).toEqual(CANCELLED);
      expect(decidedText(`${shown}\n❌ Отклонено: Али. Отправьте новое фото.`, photo, denied).split('\n')).toEqual(DENIED);
    });

    it('also when Telegram did not send what it showed', () => {
      const heading = '💳 Терминал за 31.12.2026: 24 040 000 сум';
      expect(decidedText(null, photo, approved).split('\n')).toEqual([heading, '✅ Подтвердил(а): Али', approved.day[0]]);
      expect(decidedText(null, photo, denied).split('\n')).toEqual(['❌ Отклонено, в кассу не записано', heading, '❌ Отклонил(а): Али. Отправьте новое фото.']);
      expect(decidedText(null, photo, { ...approved, day: [], cancelledBy: 'Гость' }).split('\n')).toEqual(['↩️ Отменено, сумма не считается', heading, '✅ Подтвердил(а): Али', '↩️ Отменил(а): Гость']);
    });
  });

  it('do nothing for anybody else, in another chat or for a photo that is not there', async () => {
    const test = setUp();
    await test.send();
    for (const [over, answer] of [
      [{ telegramUserId: 77 }, PRESS_TEXTS.notAllowed()],
      [{ chatId: ALGORITM_GROUP }, PRESS_TEXTS.unknown()],
      [{ photoId: 'none' }, PRESS_TEXTS.unknown()],
    ] as const) expect(await test.press('approved', over)).toEqual({ answer, alert: true, redrawn: [] });
    expect(test.photos[0]).toMatchObject({ status: 'read' });
    expect(test.photos[0]).not.toHaveProperty('decided_at');
  });

  it('let only one of two presses at the same moment win', async () => {
    const test = setUp();
    await test.send();
    // Both have read the photo as waiting before either decides.
    let waiting = 0;
    let go = () => {};
    const both = new Promise<void>((resolve) => { go = resolve; });
    test.tools.isGroupAdmin.mockImplementation(async () => { if ((waiting += 1) === 2) go(); await both; return true; });
    const press = (decision: TerminalDecision['decision'], personName: string) => answerTerminalDecision(test.db, {
      kind: 'terminalDecision', callbackId: decision, chatId: SQUARE_GROUP, messageId: 900, telegramUserId: ADMIN, personName, decision, photoId: test.photos[0].id as string, text: 'Текст',
    }, DEADLINE, test.tools);
    await Promise.all([press('denied', 'Али'), press('denied', 'Вали')]);
    const winner = test.photos[0].decided_by_name;
    expect(test.tools.answerPress.mock.calls.map(([, text]) => text).sort()).toEqual([`❌ Уже отклонено: ${winner}`, PRESS_TEXTS.saved('denied')].sort());
    expect(new Set(test.tools.redraw.mock.calls.map(([, text]) => text))).toEqual(new Set([`❌ Отклонено, в кассу не записано\nТекст\n❌ Отклонил(а): ${winner}. Отправьте новое фото.`]));
  });

  it('do not approve a report that another photo\'s approval has counted since', async () => {
    const test = setUp();
    await test.send();
    await test.send();
    await test.press('approved', { photoId: test.photos[0].id as string });
    expect(await test.press('approved')).toEqual({ answer: PRESS_TEXTS.countedMeanwhile({ reportNumber: 12, businessDate: '2026-12-31' }), alert: true, redrawn: [] });
    expect(test.photos[1]).toMatchObject({ status: 'read' });
    expect(await test.press('denied')).toMatchObject({ answer: PRESS_TEXTS.saved('denied') });
  });

  it('do not approve a report that was counted since with another terminal number, and say which', async () => {
    const closedAt = '2026-12-31T22:10:18';
    const test = setUp(seen(report(12, 40_000, { closedAt })));
    await test.send();
    test.read.mockResolvedValue(seen(report(12, 40_000, { closedAt: '2026-12-31T22:10:16', terminalNumber: '1000000007' })));
    await test.send();
    test.read.mockResolvedValue(seen(report(17, 40_000, { closedAt })));
    await test.send();
    await test.press('approved', { photoId: test.photos[0].id as string });
    for (const { id } of test.photos.slice(1)) {
      expect(await test.press('approved', { photoId: id as string })).toEqual({ answer: PRESS_TEXTS.countedMeanwhile({ reportNumber: 12, businessDate: '2026-12-31' }), alert: true, redrawn: [] });
    }
    expect(test.photos.map(({ status }) => status)).toEqual(['approved', 'read', 'read']);
  });

  it('approve only one of two photos of the same report at the same moment', async () => {
    const test = setUp();
    await test.send();
    await test.send();
    // Both presses have read their photo as waiting before either approves.
    let waiting = 0;
    let go = () => {};
    const both = new Promise<void>((resolve) => { go = resolve; });
    test.tools.isGroupAdmin.mockImplementation(async () => { if ((waiting += 1) === 2) go(); await both; return true; });
    await Promise.all(test.photos.map(({ id }) => answerTerminalDecision(test.db, {
      kind: 'terminalDecision', callbackId: String(id), chatId: SQUARE_GROUP, messageId: 900, telegramUserId: ADMIN, personName: 'Али', decision: 'approved', photoId: id as string, text: 'Текст',
    }, DEADLINE, test.tools)));
    expect(test.photos.map(({ status }) => status).sort()).toEqual(['approved', 'read']);
    expect(test.tools.answerPress.mock.calls.map(([, text]) => text).sort()).toEqual([
      PRESS_TEXTS.saved('approved'), PRESS_TEXTS.countedMeanwhile({ reportNumber: 12, businessDate: '2026-12-31' }),
    ].sort());
    expect(test.tools.redraw).toHaveBeenCalledTimes(1);
  });

  it('ask to press again when the database fails', async () => {
    const test = setUp();
    await test.send();
    for (const [decision, call] of [
      ['approved', 'terminal_report_photos.select'], ['approved', 'rpc terminal_report_approve_photo'], ['denied', 'terminal_report_photos.update'],
    ] as const) {
      test.failing.add(call);
      expect(await test.press(decision), call).toEqual({ answer: PRESS_TEXTS.failed(), alert: true, redrawn: [] });
      test.failing.clear();
    }
    expect(logged).toEqual(Array(3).fill('[telegram/terminal-reports] press not handled: 57P01'));
    expect(await test.press('approved')).toMatchObject({ answer: PRESS_TEXTS.saved('approved') });
  });
});

it('says each reason a photo was not read with its own words, and ends with what to do', () => {
  const reasons: AskAgainReason[] = ['no_report', 'readings_differ', 'not_confirmed', 'no_amount', 'no_close_date', 'no_file', 'no_answer'];
  const texts = reasons.map((reason) => unsureText('2026-12-31', reason).split('\n'));
  expect(new Set(texts.map(([what]) => what)).size).toBe(reasons.length);
  for (const [index, [what, fix, caption, ...more]] of texts.entries()) {
    expect(what).toMatch(/^⚠️ .*, сумма не записана\.$/);
    expect(fix).toMatch(/^📷 Отправьте /);
    expect(caption).toBe('✏️ Подпись та же: /terminal 31.12.2026');
    // What the terminal shows may be a screen nobody has seen yet; a lost file or a busy model is not that.
    const isNotUnderstood = index < 5;
    expect(more).toEqual(isNotUnderstood ? ['🆘 Если и второе фото не получится, напишите владельцу.'] : []);
    // A terminal shows its reports on the screen or prints them.
    if (index < 4) expect(fix).toMatch(/список Z-отчётов на экране или бумажный Z-отчёт.*наличные \(Naqd\), безналичные \(Naqdsiz\) и время/);
    if (reasons[index] === 'no_close_date') expect(fix).toMatch(/список Z-отчётов.*бумажный Z-отчёт.*Vaqt yopilish/);
  }
});

it('says what was wrong with each report that was seen, with its figures, and "no report" only when none was', () => {
  const said = (problem: ReportProblem) => unsureText('2026-12-31', 'no_report', [problem]).split('\n')[1];
  const reportNumber = 12;
  const cases: Array<[ReportProblem, string]> = [
    [{ cause: 'sums', of: 'sales', reportNumber, cash: 40_000, card: 43_000, total: 43_000 }, '🧾 Отчёт № 12: наличные 40 000 + безналичные 43 000 ≠ всего 43 000, суммы не сходятся'],
    [{ cause: 'sums', of: 'returns', reportNumber, cash: 0, card: 5_000, total: 0 }, '🧾 Отчёт № 12: возвраты: наличные 0 + безналичные 5 000 ≠ всего 0, суммы не сходятся'],
    [{ cause: 'total', reportNumber, sales: 43_000, total: 40_000 }, '🧾 Отчёт № 12: продажи 43 000 ≠ получено (Jami olingan) 40 000, суммы не сходятся'],
    [{ cause: 'bad_amount', reportNumber, amount: 40_000.5 }, '🧾 Отчёт № 12: сумма прочитана как 40 000,5, а должна быть целой'],
    [{ cause: 'differs', reportNumber, field: 'cardSales', first: 40_000, second: 46_000 }, '🧾 Отчёт № 12: сумма «безналичные» читается то как 40 000, то как 46 000'],
    [{ cause: 'differs', reportNumber, field: 'totalReceived', first: 40_000, second: 46_000 }, '🧾 Отчёт № 12: сумма «всего» читается то как 40 000, то как 46 000'],
    [{ cause: 'count', of: 'sales', reportNumber, count: 4, total: 0 }, '🧾 Отчёт № 12: продаж 4, а сумма 0, это не сходится'],
    [{ cause: 'two_papers', reportNumber: null }, '🧾 Отчёт: на фото два бумажных отчёта, отправьте каждый отдельно'],
    [{ cause: 'unknown_layout', reportNumber }, '🧾 Отчёт № 12: непонятно, экран это или бумажный отчёт'],
    [{ cause: 'paper_unread', reportNumber }, '🧾 Отчёт № 12: строки отчёта прочитаны не по порядку'],
    [{ cause: 'paper_kind', reportNumber }, '🧾 Отчёт № 12: не видно название отчёта вверху чека (Z-hisobot), а X-отчёт не считаю'],
    [{ cause: 'times_differ', reportNumber }, '🧾 Отчёт № 12: время читается то так, то иначе'],
    [{ cause: 'paper_lines', block: 'returns', reportNumber }, '🧾 Отчёт № 12: не все строки возвратов (QAYTARISH) читаются'],
    [{ cause: 'no_terminal_number', reportNumber }, '🧾 Отчёт № 12: не виден номер терминала'],
    [{ cause: 'no_report_number', reportNumber: null }, '🧾 Отчёт: не виден номер отчёта'],
    [{ cause: 'paper_head', reportNumber: null }, '🧾 Отчёт: не видны номер отчёта и номер терминала вверху чека'],
    [{ cause: 'no_card_figure', reportNumber }, '🧾 Отчёт № 12: не видна сумма безналичных'],
    [{ cause: 'no_cash_figure', reportNumber }, '🧾 Отчёт № 12: не видна сумма наличных'],
    [{ cause: 'no_returns', reportNumber }, '🧾 Отчёт № 12: не видны возвраты'],
    [{ cause: 'returns_above_sales', reportNumber }, '🧾 Отчёт № 12: возвратов больше, чем продаж'],
    [{ cause: 'counter', reportNumber }, '🧾 Отчёт № 12: сумма не сходится со счётчиком прошлого отчёта'],
  ];
  for (const [problem, line] of cases) expect(said(problem)).toBe(line);

  const many = unsureText('2026-12-31', 'no_report', Array.from({ length: 5 }, (_, index) => ({ cause: 'no_card_figure', reportNumber: index + 1 }))).split('\n');
  expect(many).toHaveLength(8);
  expect(many[0]).toBe('⚠️ Отчёт на фото виден, но прочитан не полностью, сумма не записана.');
  expect(many[4]).toBe('🧾 И ещё отчётов: 2');
  expect(many[5]).toMatch(/^📷 Отправьте новое фото/);
  expect(unsureText('2026-12-31', 'no_report')).toContain('⚠️ На фото не видно отчёта терминала');
});

const change = { before: { terminal_kind: 'missing' as const, amount: 0 }, after: { terminal_kind: 'report' as const, amount: 5 } };
it('says an amount only with every line after an emoji', () => {
  for (const text of [terminalChangedText('2026-12-31', change, 'Али'), uncountedLine({ businessDate: '2026-12-31', reportNumbers: [12, 13] }), cancelledTogetherText({ businessDate: '2026-12-31', cardAmount: null }, null, 'Али'), PRESS_TEXTS.countedMeanwhile(null), amountText('2026-12-31', 0, [], { dropped: [13, 14], besidePaper: [14], skipped: [[10, 12]] }), nothingNewText([], { dropped: [13] }), shiftOpenText('2026-12-31', [12]), dateHelpText('2026-12-31'), beforeStartText('2026-12-30', '2026-12-31', '2026-12-31'), beforeStartText('2026-12-31', '2027-01-01', '2026-12-31'), limitText(), soonText(), failedText(), unsureText('2026-12-31', 'no_report')]) {
    for (const line of text.split('\n')) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
  }
});
