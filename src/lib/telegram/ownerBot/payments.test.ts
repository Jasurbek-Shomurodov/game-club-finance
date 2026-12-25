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
    { club_id: SQUARE, source: CLICK, service_id: 700 },
    { club_id: SQUARE, source: PAYME, service_id: 701 },
    { club_id: ALGORITM, source: CLICK, service_id: 700 },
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
      '📅 Сегодня, 25 декабря',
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
    expect(morning).toContain('📅 Сегодня, 25 декабря\n🔵 Click: 20 000 UZS (1 платёж)');
    expect(morning).toContain('📅 Вчера, 24 декабря (по 09:00, 25 декабря)\n🔵 Click: 1 000 UZS (1 платёж)');
    // Entered more than twelve hours after the cutoff.
    for (const at of ['2026-12-25T13:00:00.001Z', '2026-12-25T14:00:00Z']) {
      expect(await heading({ '2026-12-24': at })).toContain('📅 Вчера, 24 декабря (по 06:00, закрыто позже)\n🔵 Click: нет данных');
    }
    // Today is closed already.
    expect(await heading({ '2026-12-25': '2026-12-25T14:00:00Z' })).toContain('📅 Сегодня, 25 декабря (по 19:00)');
  });

  it('shows one club for its word, and lists the words for an unknown one', async () => {
    const { supabase, reads } = database(base());
    const texts = await ownerBotPaymentsReplies(supabase, owned, 'алгоритм', NOW);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('🏢 Algoritm');
    expect(reads.filter(({ table }) => table === 'monitored_payments').every(({ filters }) => filters.club_id === ALGORITM)).toBe(true);
    expect(await ownerBotPaymentsReplies(database(base()).supabase, owned, 'bunker', NOW))
      .toEqual(['❓ Не понял «bunker»: после /payments пишется только клуб.\n✏️ Можно так: /payments square, /payments algoritm, или /payments для всех.\n📅 Ответ всегда за сегодня, вчера и этот месяц.']);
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
    const tables = base();
    tables.clubs[1].business_day_start_hour = 0;
    // 03:00 on 26 December: Square is still on the 25th.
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
