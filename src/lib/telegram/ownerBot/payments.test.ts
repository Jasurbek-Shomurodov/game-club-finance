import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from './__tests__/fakeSupabase';
import { ownerBotPaymentsReplies } from './payments';

const SQUARE = 'club-square';
const ALGORITM = 'club-algoritm';
const CLICK = 'Click';
const PAYME = 'Payme';
const owned = [{ id: SQUARE, name: 'Pixel Gaming' }, { id: ALGORITM, name: 'Pixel Gaming' }];
// 20:00 on 25 December in Tashkent.
const NOW = new Date('2026-12-25T15:00:00.000Z');
const payment = (clubId: string, source: string, paidAt: string, amount: number, number: number | null = null) => (
  { club_id: clubId, source, paid_at: paidAt, amount, telegram_chat_id: -1, service_number: number }
);
const base = () => ({
  clubs: [{ id: SQUARE, name: 'Pixel Gaming', business_day_start_hour: 6 }, { id: ALGORITM, name: 'Pixel Gaming', business_day_start_hour: 6 }],
  club_showcases: [
    { club_id: SQUARE, translations: { branch: { ru: 'Square' } } },
    { club_id: ALGORITM, translations: { branch: { ru: 'Algoritm' } } },
  ],
  payment_groups: [
    { club_id: SQUARE, source: CLICK, service_id: 700, linked_at: '2026-10-01T10:00:00Z' },
    { club_id: SQUARE, source: PAYME, service_id: 701, linked_at: '2026-10-01T10:00:00Z' },
    { club_id: ALGORITM, source: CLICK, service_id: 700, linked_at: '2026-10-01T10:00:00Z' },
  ],
  monitored_payments: [
    payment(SQUARE, CLICK, '2026-12-24T10:00:00.000Z', 100_000),
    payment(SQUARE, CLICK, '2026-12-25T10:00:00.000Z', 400_000),
    payment(SQUARE, PAYME, '2026-12-25T10:00:00.000Z', 146_000),
    payment(ALGORITM, CLICK, '2026-12-25T10:00:00.000Z', 1_000),
  ],
  payment_message_flags: [{ club_id: SQUARE, paid_at: null, received_at: '2026-12-25T10:00:00.000Z' }],
});

/** `held`: what one payment of a bot nobody approved is, per club id ("none" for groups without a club). */
function database(tables: ReturnType<typeof base>, failTables: string[] = [], held: Record<string, number> = {}) {
  return fakeSupabase({
    tables,
    failTables,
    rpc: {
      get_held_online_payments: ({ p_club_id: clubId }) => {
        const total = held[String(clubId ?? 'none')];
        return { data: total ? [{ service_id: 800, name: 'Uzum', payment_count: 1, total }] : [], error: null };
      },
    },
  });
}

beforeEach(() => {
  vi.stubEnv('TELEGRAM_PIXEL_CLUB_ID', SQUARE);
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', ALGORITM);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('/payments', () => {
  it('sends each club and then both together', async () => {
    const texts = await ownerBotPaymentsReplies(database(base()).supabase, owned, null, NOW);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toBe([
      '🏢 Square · онлайн-оплаты',
      '',
      '📅 Сегодня, 25 декабря (с 06:00)',
      '🔵 Click: 400 000 UZS (1 платёж)',
      '🟢 Payme: 146 000 UZS (1 платёж)',
      '💰 Всего: 546 000 UZS (2 платежа)',
      '⚠️ Сообщений на проверку: 1',
      '',
      '📅 Вчера, 24 декабря (по 06:00, закрытия нет)',
      '🔵 Click: 100 000 UZS (1 платёж)',
      '🟢 Payme: нет данных',
      '💰 Всего: 100 000 UZS (1 платёж)',
      '',
      '🗓 Декабрь 2026',
      '🔵 Click: 500 000 UZS (2 платежа), данные с 24 декабря',
      '🟢 Payme: 146 000 UZS (1 платёж), данные с 25 декабря',
      '💰 Всего: 646 000 UZS (3 платежа)',
      '⚠️ Сообщений на проверку: 1',
      '',
      'ℹ️ Для сверки, в доход не входит',
    ].join('\n'));
    expect(texts[1]).toContain('🏢 Algoritm · онлайн-оплаты');
    expect(texts[1]).toContain('📅 Вчера, 24 декабря (по 06:00, закрытия нет)\n🔵 Click: нет данных\n\n');
    expect(texts[2]).toContain('🧮 Все клубы (2) · онлайн-оплаты\n\n📅 Сегодня, 25 декабря\n🔵 Click: 401 000 UZS (2 платежа)\n🟢 Payme: 146 000 UZS (1 платёж)\n💰 Всего: 547 000 UZS (3 платежа)');
    for (const line of texts.join('\n').split('\n').filter(Boolean)) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
  });

  it('says whether they are income: not before a club\'s QR field, from then on as QR (243)', async () => {
    const last = async (words: string | null, square: string | null, algoritm: string | null) => {
      const starts = new Map([[SQUARE, square], [ALGORITM, algoritm]]);
      const tables = { ...base(), clubs: base().clubs.map((club) => ({ ...club, qr_income_from: starts.get(club.id) })) };
      return (await ownerBotPaymentsReplies(database(tables).supabase, owned, words, NOW)).map((text) => text.split('\n').at(-1));
    };
    const [checking, income, mixed, clubs] = [
      'ℹ️ Для сверки, в доход не входит',
      'ℹ️ Входит в доход как QR: сумма закрепляется при сохранении дня',
      'ℹ️ С 20 декабря 2026 входит в доход как QR, раньше только для сверки',
      'ℹ️ В доход входит только как QR, с даты его включения в клубе',
    ];
    expect(await last(null, null, null)).toEqual([checking, checking, checking]);
    // Starts after every day of the answer.
    expect(await last(null, '2027-01-01', null)).toEqual([checking, checking, checking]);
    expect(await last(null, '2026-12-01', '2026-11-01')).toEqual([income, income, income]);
    expect(await last(null, '2026-12-20', '2026-12-20')).toEqual([mixed, mixed, mixed]);
    // Only one club has it: true of each alone and of both.
    expect(await last(null, '2026-12-20', null)).toEqual([mixed, checking, clubs]);
    expect(await last('25.12', '2026-12-20', '2026-12-25')).toEqual([income]);
    expect(await last('1-25 декабря', '2026-12-20', '2026-12-20')).toEqual([mixed]);
    expect(await last('1-25 декабря', '2026-12-20', null)).toEqual([clubs]);
    expect(await last('square 1-19 декабря', '2026-12-20', null)).toEqual([checking]);
  });

  it('says that days whose QR is typed by hand are not in the income (243)', async () => {
    const TYPED = 'ℹ️ Для сверки: в доход входит QR, введённый вручную';
    const EXCEPT = 'ℹ️ Входит в доход как QR: сумма закрепляется при сохранении дня\n✍️ Кроме дней, где QR вводят вручную: там в доход входит введённая сумма';
    // Square's Payme was linked during the 24th; Algoritm has no field.
    const answers = (words: string | null, startsOn = '2026-12-01') => {
      const tables = base();
      return ownerBotPaymentsReplies(database({
        ...tables,
        clubs: tables.clubs.map((club) => ({ ...club, qr_income_from: club.id === SQUARE ? startsOn : null })),
        payment_groups: tables.payment_groups.map((group) => (group.source === PAYME ? { ...group, linked_at: '2026-12-24T10:00:00Z' } : group)),
      }).supabase, owned, words, NOW);
    };
    expect((await answers('square 24.12'))[0].endsWith(TYPED)).toBe(true);
    expect((await answers('square 20-24 декабря'))[0].endsWith(TYPED)).toBe(true);
    expect((await answers('square 24-25 декабря'))[0].endsWith(EXCEPT)).toBe(true);
    expect((await answers('square 25.12'))[0]).not.toContain('вручную');
    // Together with a club that has no field: no payment of the day is income in either.
    expect((await answers('24.12'))[0].endsWith(TYPED)).toBe(true);
    const [square, algoritm, both] = await answers(null, '2026-12-20');
    expect(square.endsWith('раньше только для сверки\n✍️ Кроме дней, где QR вводят вручную: там в доход входит введённая сумма')).toBe(true);
    expect(algoritm.endsWith('ℹ️ Для сверки, в доход не входит')).toBe(true);
    expect(both).toContain('✍️ Кроме дней');
    for (const line of [square, both].join('\n').split('\n').filter(Boolean)) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
  });

  it('ends each day where it was closed, and says where', async () => {
    const tables = (createdAt: Record<string, string>) => ({
      ...base(),
      daily_cash_entries: Object.entries(createdAt).map(([date, created_at]) => ({ club_id: SQUARE, date, created_at })),
      monitored_payments: [
        payment(SQUARE, CLICK, '2026-12-25T03:59:59.000Z', 1_000),
        payment(SQUARE, CLICK, '2026-12-25T04:00:00.000Z', 20_000),
      ],
    });
    const heading = async (createdAt: Record<string, string>) => (await ownerBotPaymentsReplies(database(tables(createdAt)).supabase, owned, 'square', NOW))[0];
    // The 24th was closed at 09:00 on the 25th.
    const morning = await heading({ '2026-12-24': '2026-12-25T04:00:00Z' });
    expect(morning).toContain('📅 Сегодня, 25 декабря (с закрытия 24 декабря в 09:00, 25 декабря)\n🔵 Click: 20 000 UZS (1 платёж)');
    expect(morning).toContain('📅 Вчера, 24 декабря (по 09:00, 25 декабря)\n🔵 Click: 1 000 UZS (1 платёж)');
    // Entered more than twelve hours after the cutoff.
    for (const at of ['2026-12-25T13:00:00.001Z', '2026-12-25T14:00:00Z']) {
      expect(await heading({ '2026-12-24': at })).toContain('📅 Вчера, 24 декабря (по 06:00, закрыто позже)\n🔵 Click: нет данных');
    }
  });

  describe('while a day is not closed after its cutoff', () => {
    // 09:00 on the 26th: a payment at 08:30 in each club.
    const MORNING = new Date('2026-12-26T04:00:00Z');
    const open = (...entries: Array<[string, string, string]>) => ({
      ...base(),
      daily_cash_entries: entries.map(([club, date, at]) => ({ club_id: club, date, created_at: at })),
      monitored_payments: [...base().monitored_payments, payment(SQUARE, CLICK, '2026-12-26T03:30:00.000Z', 30_000), payment(ALGORITM, CLICK, '2026-12-26T03:30:00.000Z', 7_000)],
    });
    const ask = async (words: string | null, tables: ReturnType<typeof base> = open(), now = MORNING) => ownerBotPaymentsReplies(database(tables).supabase, owned, words, now);

    it('stays at that day, up to now', async () => {
      const [square, , together] = await ask(null);
      expect(square).toContain('📅 Сегодня, 25 декабря (с 06:00)\n🔵 Click: 430 000 UZS (2 платежа)');
      expect(square).toContain('📅 Вчера, 24 декабря (по 06:00, закрытия нет)');
      expect(together).toContain('📅 Сегодня, 25 декабря\n🔵 Click: 438 000 UZS (4 платежа)');
      const [today] = await ask('square сегодня');
      expect(today).toContain('📲 Онлайн-оплаты · 25 декабря 2026\n\n🏢 Square\n💰 Всего: 576 000 UZS (3 платежа)');
      expect(today).toContain('🕓 С 06:00, 25 декабря, до этой минуты');
      expect(today).not.toContain('⏱');
      expect((await ask('square с 24 декабря'))[0]).toContain('📅 25 декабря: 576 000 UZS (3 платежа)\n');
      // The date on the calendar has nothing yet, and says why.
      for (const words of ['square 26.12', 'square 26.12.2026']) {
        const [date] = await ask(words);
        expect(date, words).toContain('📲 Онлайн-оплаты · 26 декабря 2026\n\n🏢 Square\n📭 Нет данных');
        expect(date, words).toContain('⏳ Этот день здесь ещё не начался: 25 декабря не закрыто');
      }
      expect(await ask('27.12.2026')).toEqual([expect.stringMatching(/^❓ Это ещё не наступило/)]);
    });

    it('moves on when it is closed at 08:00, when the next day has an entry, and after twelve hours', async () => {
      const heading = async (tables: ReturnType<typeof base>, now = MORNING) => (await ask('square', tables, now))[0].split('\n').slice(2, 4);
      expect(await heading(open([SQUARE, '2026-12-25', '2026-12-26T03:00:00Z']))).toEqual(['📅 Сегодня, 26 декабря (с закрытия 25 декабря в 08:00, 26 декабря)', '🔵 Click: 30 000 UZS (1 платёж)']);
      expect(await heading(open(), new Date('2026-12-26T13:00:00Z'))).toEqual(['📅 Сегодня, 25 декабря (с 06:00)', '🔵 Click: 430 000 UZS (2 платежа)']);
      expect(await heading(open(), new Date('2026-12-26T13:00:01Z'))).toEqual(['📅 Сегодня, 26 декабря (с 06:00)', '🔵 Click: 30 000 UZS (1 платёж)']);
      const [, , yesterday] = (await ask('square', open([SQUARE, '2026-12-26', '2026-12-26T03:50:00Z'])))[0].split('\n\n');
      expect(yesterday).toContain('📅 Вчера, 26 декабря (по 08:50)\n🔵 Click: 30 000 UZS (1 платёж)');
    });

    it('gives one club closed and one open after 06:00 a day each, and no common total', async () => {
      const tables = open([SQUARE, '2026-12-25', '2026-12-26T03:00:00Z']);
      const [square, algoritm, together] = await ask(null, tables);
      expect(square).toContain('📅 Сегодня, 26 декабря (с закрытия 25 декабря в 08:00, 26 декабря)\n🔵 Click: 30 000 UZS');
      expect(algoritm).toContain('📅 Сегодня, 25 декабря (с 06:00)\n🔵 Click: 8 000 UZS (2 платежа)');
      expect(together).toBe('🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.');
      const [date] = await ask('26.12', tables);
      expect(date).toMatch(/🏢 Algoritm\n📭 Нет данных\n[^\n]*\n⏳ Этот день здесь ещё не начался: 25 декабря не закрыто/);
    });
  });

  describe('once the day is closed', () => {
    /** Square closed the 25th at 19:00; Algoritm did not. NOW is 20:00. */
    const closed = () => ({
      ...base(),
      daily_cash_entries: [{ club_id: SQUARE, date: '2026-12-25', created_at: '2026-12-25T14:00:00Z' }],
      monitored_payments: [...base().monitored_payments, payment(SQUARE, CLICK, '2026-12-25T14:00:00.000Z', 30_000)],
    });
    const ask = async (words: string | null, tables: ReturnType<typeof base> = closed(), now = NOW) => ownerBotPaymentsReplies(database(tables).supabase, owned, words, now);

    it('is at the next date at once, since the closing', async () => {
      const [square] = await ask('square');
      expect(square).toContain([
        '📅 Сегодня, 26 декабря (с закрытия 25 декабря в 19:00)', '🔵 Click: 30 000 UZS (1 платёж)', '🟢 Payme: нет данных', '💰 Всего: 30 000 UZS (1 платёж)', '',
        '📅 Вчера, 25 декабря (по 19:00)', '🔵 Click: 400 000 UZS (1 платёж)', '🟢 Payme: 146 000 UZS (1 платёж)', '💰 Всего: 546 000 UZS (2 платежа)',
      ].join('\n'));
      // The month has both.
      expect(square).toContain('🗓 Декабрь 2026\n🔵 Click: 530 000 UZS (3 платежа)');
    });

    it('means that date in a period too', async () => {
      for (const words of ['square сегодня', 'square 26.12', 'square 26 декабря']) {
        const [text] = await ask(words);
        expect(text, words).toContain('📲 Онлайн-оплаты · 26 декабря 2026');
        expect(text, words).toContain('💰 Всего: 30 000 UZS (1 платёж)');
        expect(text, words).toContain('🕓 С 19:00, 25 декабря, до этой минуты');
      }
      const [yesterday] = await ask('square вчера');
      expect(yesterday).toContain('📲 Онлайн-оплаты · 25 декабря 2026\n\n🏢 Square\n💰 Всего: 546 000 UZS (2 платежа)');
      expect(yesterday).toContain('🕓 С 06:00, 25 декабря, до 19:00, 25 декабря');
      expect((await ask('square с 25 декабря'))[0]).toContain('📅 25 декабря: 546 000 UZS (2 платежа)\n📅 26 декабря: 30 000 UZS (1 платёж)');
      expect((await ask('square декабрь'))[0]).toContain('📲 Онлайн-оплаты · 1 – 26 декабря 2026');
      for (const words of ['square 27.12.2026', '27.12.2026']) expect(await ask(words)).toEqual([expect.stringMatching(/^❓ Это ещё не наступило/)]);
      // Nobody closed it: tomorrow has not begun.
      expect(await ask('26.12.2026', base())).toEqual([expect.stringMatching(/^❓ Это ещё не наступило/)]);
    });

    it('never gives two clubs\' dates as one day', async () => {
      const [square, algoritm, together] = await ask(null);
      expect(square).toContain('📅 Сегодня, 26 декабря');
      expect(algoritm).toContain('📅 Сегодня, 25 декабря (с 06:00)\n🔵 Click: 1 000 UZS');
      expect(together).toBe('🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.');

      const [today] = await ask('сегодня');
      expect(today).toMatch(/^📲 Онлайн-оплаты\n\n🧮 Общий итог не показан/);
      expect(today).toContain('🏢 Square · 26 декабря 2026\n💰 Всего: 30 000 UZS');
      expect(today).toContain('🏢 Algoritm · 25 декабря 2026\n💰 Всего: 1 000 UZS');
      // A date is one date for both, though it has begun in one of them only.
      const [date] = await ask('26.12');
      expect(date).toContain('📲 Онлайн-оплаты · 26 декабря 2026\n\n🧮 Все клубы (2)\n💰 Всего: 30 000 UZS (1 платёж)');
      expect(date).toMatch(/🏢 Algoritm\n📭 Нет данных\n🔵 Click: нет данных[^\n]*\n⏳ Этот день здесь ещё не начался\n/);
      // Both closed: one day again.
      const both = closed();
      both.daily_cash_entries.push({ club_id: ALGORITM, date: '2026-12-25', created_at: '2026-12-25T14:30:00Z' });
      expect((await ask(null, both))[2]).toContain('🧮 Все клубы (2) · онлайн-оплаты\n\n📅 Сегодня, 26 декабря\n🔵 Click: 30 000 UZS (1 платёж)');
    });

    it('begins the new month and year', async () => {
      const tables = { ...base(), daily_cash_entries: [{ club_id: SQUARE, date: '2026-12-31', created_at: '2026-12-31T18:00:00Z' }] };
      tables.monitored_payments.push(payment(SQUARE, CLICK, '2026-12-31T18:30:00.000Z', 5_000));
      const night = new Date('2026-12-31T18:40:00Z');
      const [text] = await ask('square', tables, night);
      expect(text).toContain('📅 Сегодня, 1 января (с закрытия 31 декабря в 23:00)\n🔵 Click: 5 000 UZS');
      expect(text).toContain('🗓 Январь 2027\n🔵 Click: 5 000 UZS (1 платёж)\n');
      // The most recent December is the one that has just ended.
      expect((await ask('square декабрь', tables, night))[0]).toContain('📲 Онлайн-оплаты · декабрь 2026\n\n🏢 Square\n💰 Всего: 646 000 UZS');
    });
  });

  it('shows one club for its word, and lists the words for an unknown one', async () => {
    const { supabase, reads } = database(base());
    const texts = await ownerBotPaymentsReplies(supabase, owned, 'алгоритм', NOW);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('🏢 Algoritm');
    expect(reads.filter(({ table }) => table === 'monitored_payments').every(({ filters }) => filters.club_id === ALGORITM)).toBe(true);
    expect(await ownerBotPaymentsReplies(database(base()).supabase, owned, 'bunker', NOW))
      .toEqual([[
        '❓ Не понял «bunker».',
        '✏️ Можно так: /payments square, /payments algoritm, или /payments для всех.',
        '📅 День: /payments вчера, /payments 02.12',
        '🗓 Период: /payments 01.12-25.12, /payments декабрь, /payments 2 месяца',
        '🔎 Всё вместе: /payments square click 1-25 декабря',
      ].join('\n')]);
  });

  it('leaves the combined total out, and says so, when a club could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const missing = base();
    missing.clubs.pop();
    const texts = await ownerBotPaymentsReplies(database(missing).supabase, owned, null, NOW);
    expect(texts[0]).toContain('💰 Всего: 546 000 UZS');
    expect(texts[1]).toContain('⚠️ Algoritm: не удалось прочитать');
    expect(texts[2]).toBe('🧮 Общий итог не показан: прочитаны не все клубы.');
    expect(await ownerBotPaymentsReplies(database(base(), ['monitored_payments']).supabase, owned, 'square', NOW))
      .toEqual([expect.stringContaining('⚠️ Square: не удалось прочитать')]);
  });

  it('does not add up two clubs that are on different business days', async () => {
    const tables = { ...base(), daily_cash_entries: [{ club_id: ALGORITM, date: '2026-12-25', created_at: '2026-12-25T18:30:00Z' }] };
    tables.clubs[1].business_day_start_hour = 0;
    // 03:00 on 26 December: Square is still on the 25th, and Algoritm closed it at 23:30.
    const texts = await ownerBotPaymentsReplies(database(tables).supabase, owned, null, new Date('2026-12-25T22:00:00.000Z'));
    expect(texts[2]).toBe('🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.');
  });

  it('never adds a service nobody approved', async () => {
    const texts = await ownerBotPaymentsReplies(database(base(), [], { [SQUARE]: 9_000 }).supabase, owned, null, NOW);
    expect(texts[0]).toContain('💰 Всего: 546 000 UZS (2 платежа)\n⚠️ Новый сервис «Uzum»: 1 платёж на 9 000 UZS, не учтено');
    expect(texts[2]).toContain('💰 Всего: 547 000 UZS (3 платежа)');
  });

  it('shows the groups without a club apart, and only to a report club\'s owner', async () => {
    const texts = await ownerBotPaymentsReplies(database(base(), [], { none: 70_000 }).supabase, owned, null, NOW);
    expect(texts).toHaveLength(4);
    expect(texts.slice(0, 3).join()).not.toContain('70 000');
    expect(texts[3]).toContain('🔓 Группа не привязана к клубу');
    expect(texts[3]).toContain('🔵 Uzum: 70 000 UZS (1 платёж)');

    vi.stubEnv('TELEGRAM_PIXEL_CLUB_ID', 'someone-else');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', '');
    const other = database(base(), [], { none: 70_000 });
    expect(await ownerBotPaymentsReplies(other.supabase, owned, null, NOW)).toHaveLength(3);
    expect(other.reads.some(({ filters }) => filters.club_id === null)).toBe(false);
    expect(other.rpcCalls.some(({ args }) => args.p_club_id === null)).toBe(false);
  });

  it('warns when one group carries two service numbers', async () => {
    const tables = base();
    tables.monitored_payments.push(payment(SQUARE, CLICK, '2026-12-25T10:00:00.000Z', 5, 7), payment(SQUARE, CLICK, '2026-12-25T10:00:00.000Z', 5, 9));
    const [text] = await ownerBotPaymentsReplies(database(tables).supabase, owned, 'square', NOW);
    expect(text).toContain('⚠️ Click: в одной группе разные номера сервиса (7, 9), один может быть другого клуба');
  });
});

describe('/payments with a period', () => {
  /** Square closed the 1st at 23:00 and the 2nd at 02:00 the next night; nobody closed the 3rd. */
  const december = () => ({
    ...base(),
    daily_cash_entries: [
      { club_id: SQUARE, date: '2026-12-01', created_at: '2026-12-01T18:00:00Z' }, { club_id: SQUARE, date: '2026-12-02', created_at: '2026-12-02T21:00:00Z' },
    ],
    monitored_payments: [
      payment(SQUARE, CLICK, '2026-12-01T17:59:59.000Z', 1_000),
      payment(SQUARE, CLICK, '2026-12-01T18:00:00.000Z', 20_000),
      payment(SQUARE, PAYME, '2026-12-02T20:59:59.000Z', 300_000),
      payment(SQUARE, CLICK, '2026-12-02T21:00:00.000Z', 4_000_000),
      payment(ALGORITM, CLICK, '2026-12-02T10:00:00.000Z', 7),
    ],
    payment_message_flags: [],
  });
  const ask = async (words: string, tables: ReturnType<typeof base> = december(), failTables: string[] = [], held = {}) => ownerBotPaymentsReplies(database(tables, failTables, held).supabase, owned, words, NOW);

  it('counts a day from the closing before it to its own, all clubs first', async () => {
    for (const words of ['2 декабря', '02.12', '2december', '02.12.2026']) expect(await ask(words), words).toEqual([[
      '📲 Онлайн-оплаты · 2 декабря 2026',
      '',
      '🧮 Все клубы (2)',
      '💰 Всего: 320 007 UZS (3 платежа)',
      '🔵 Click: 20 007 UZS (2 платежа)',
      '🟢 Payme: 300 000 UZS (1 платёж)',
      '',
      '🏢 Square',
      '💰 Всего: 320 000 UZS (2 платежа)',
      '🔵 Click: 20 000 UZS (1 платёж)',
      '🟢 Payme: 300 000 UZS (1 платёж)',
      '🕓 С 23:00, 1 декабря, до 02:00, 3 декабря',
      '',
      '🏢 Algoritm',
      '💰 Всего: 7 UZS (1 платёж)',
      '🔵 Click: 7 UZS (1 платёж)',
      '🕓 С 06:00, 2 декабря, до 06:00, 3 декабря',
      '⏱ До 06:00, не по закрытию: 2 декабря',
      '',
      'ℹ️ Для сверки, в доход не входит',
    ].join('\n')]);
  });

  it('lists the days of a short period, and they add up to it', async () => {
    const [text] = await ask('square 1-4 декабря');
    expect(text).toContain([
      '📲 Онлайн-оплаты · 1 – 4 декабря 2026', '', '🏢 Square', '💰 Всего: 4 321 000 UZS (4 платежа)',
    ].join('\n'));
    expect(text).toContain([
      '📅 1 декабря: 1 000 UZS (1 платёж)', '📅 2 декабря: 320 000 UZS (2 платежа)', '📅 3 декабря: 4 000 000 UZS (1 платёж) (по 06:00, закрытия нет)', '📅 4 декабря: нет данных (по 06:00, закрытия нет)',
    ].join('\n'));
    expect(text).not.toContain('Все клубы');
    expect(text).not.toContain('⏱');
  });

  it('gives one total for a long period, up to this minute, and counts the days nobody closed', async () => {
    const [text] = await ask('square 1-25 december');
    expect(text).toContain('🕓 С 06:00, 1 декабря, до этой минуты');
    expect(text).toContain('⏱ До 06:00, не по закрытию: 22 дня');
    expect(text).not.toMatch(/📅/);
  });

  it('says where the payments begin when the period begins earlier, and never 0', async () => {
    const [text] = await ask('square 2 месяца');
    expect(text).toContain('📲 Онлайн-оплаты · 1 ноября – 25 декабря 2026');
    expect(text).toContain('🔵 Click: 4 021 000 UZS (3 платежа), данные с 1 декабря\n🟢 Payme: 300 000 UZS (1 платёж), данные с 2 декабря');
    const [before] = await ask('ноябрь');
    expect(before).toContain('🏢 Square\n📭 Нет данных\n🔵 Click: нет данных, они есть с 1 декабря\n🟢 Payme: нет данных, они есть с 2 декабря');
    expect(before).not.toMatch(/(?<!\d)0 UZS/);
  });

  it('takes a source, with or without a club, in any order', async () => {
    const [both, ...rest] = await ask('click 02.12');
    expect(rest).toEqual([]);
    expect(both).toContain('🧮 Все клубы (2)\n💰 Всего: 20 007 UZS (2 платежа)\n🔵 Click: 20 007 UZS (2 платежа)\n\n🏢 Square');
    expect(both).not.toContain('Payme');
    // Algoritm has no Payme group.
    const [payme] = await ask('02.12 PAYME');
    expect(payme).toContain('🏢 Square\n💰 Всего: 300 000 UZS (1 платёж)\n🔵 Payme: 300 000 UZS (1 платёж)');
    expect(payme).not.toContain('Algoritm');
    for (const words of ['square click 02.12', 'click 02.12 square', '02.12 square click']) expect((await ask(words))[0], words).toContain('🏢 Square\n💰 Всего: 20 000 UZS (1 платёж)\n🔵 Click: 20 000 UZS (1 платёж)\n🕓');
    // Without a period: the usual days, of that source.
    const [today] = await ask('square click');
    expect(today).toContain('🏢 Square · онлайн-оплаты');
    expect(today).not.toContain('Payme');
  });

  it('answers what it cannot read with the forms it can', async () => {
    for (const words of ['bunker 02.12', 'square algoritm 02.12', 'click payme 02.12', 'square beepul', '02.12 05.12']) expect(await ask(words), words).toEqual([expect.stringMatching(/^❓ Не понял «/)]);
    expect(await ask('32.12')).toEqual([expect.stringMatching(/^❓ Такой даты нет: «32\.12»\./)]);
    expect(await ask('31.12.2026')).toEqual([expect.stringMatching(/^❓ Это ещё не наступило: «31\.12\.2026»\./)]);
  });

  it('shows what is not counted, and the groups without a club only when all is asked for', async () => {
    const flagged = { ...december(), payment_message_flags: [{ club_id: SQUARE, paid_at: null, received_at: '2026-12-02T10:00:00.000Z' }] } as never;
    const texts = await ask('02.12', flagged, [], { [SQUARE]: 9_000, none: 70_000 });
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('⚠️ Новый сервис «Uzum»: 1 платёж на 9 000 UZS, не учтено\n⚠️ Сообщений на проверку: 1');
    expect(texts[0]).toContain('💰 Всего: 320 007 UZS');
    expect(texts[1]).toContain('🔓 Группа не привязана к клубу');
    expect(texts[1]).toContain('🗓 2 декабря 2026\n🔵 Uzum: 70 000 UZS (1 платёж)');
    expect(await ask('square 02.12', flagged, [], { none: 70_000 })).toHaveLength(1);
  });

  it('gives no total of all clubs when one could not be read or is on another day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const missing = december();
    missing.clubs.pop();
    const [text] = await ask('02.12', missing);
    expect(text).toContain('🧮 Общий итог не показан: прочитаны не все клубы.\n\n🏢 Square');
    expect(text).toContain('⚠️ Algoritm: не удалось прочитать');
    const other = { ...december(), daily_cash_entries: [{ club_id: ALGORITM, date: '2026-12-25', created_at: '2026-12-25T18:30:00Z' }] };
    other.clubs[1].business_day_start_hour = 0;
    // 03:00 on the 26th: Square is still on the 25th, and Algoritm closed it at 23:30.
    const [days] = await ownerBotPaymentsReplies(database(other).supabase, owned, 'сегодня', new Date('2026-12-25T22:00:00.000Z'));
    expect(days).toContain('🧮 Общий итог не показан: у клубов сейчас разные рабочие дни.');
  });

  it('fits two months of every day in one Telegram message', async () => {
    const tables = december();
    const sources = Array.from({ length: 8 }, (_, index) => `Source with a long name ${index}`);
    tables.payment_groups = [SQUARE, ALGORITM].flatMap((club_id) => sources.map((source, index) => ({ club_id, source, service_id: 700 + index, linked_at: '2026-10-01T10:00:00Z' })));
    tables.monitored_payments = Array.from({ length: 2_000 }, (_, index) => payment([SQUARE, ALGORITM][index % 2], sources[index % 8], new Date(Date.parse('2026-11-01T05:00:00Z') + index * 2_300_000).toISOString(), 999_999_999));
    for (const words of ['2 месяца', '24 месяца', '1-14 декабря', '12-25 декабря']) {
      const texts = await ask(words, tables);
      expect(texts).toHaveLength(1);
      expect(texts[0].length).toBeLessThanOrEqual(4_096);
      expect(texts[0]).toMatch(/ℹ️ Для сверки, в доход не входит$/);
      for (const line of texts[0].split('\n').filter(Boolean)) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
    }
  });
});
