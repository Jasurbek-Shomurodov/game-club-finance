import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '../ownerBot/__tests__/fakeSupabase';
import { handleLinkCommand } from './link';
import type { LinkCommand } from './update';

const ADMIN = 42;
const OTHER_OWNER = 43;
const command = (over: Partial<LinkCommand> = {}): LinkCommand => (
  { kind: 'link', chatId: -5, chatTitle: 'Оплаты', telegramUserId: ADMIN, botName: null, words: 'square beepul', ...over }
);
const CLUBS = [{ id: 'sq', name: 'Pixel Gaming' }, { id: 'al', name: 'Pixel Gaming' }];
const db = (answer: Record<string, unknown> = {}, owned = CLUBS, error: { message: string; code?: string } | null = null) => fakeSupabase({
  tables: {
    owner_telegram_links: [{ telegram_user_id: ADMIN, user_id: 'u' }, { telegram_user_id: OTHER_OWNER, user_id: 'v' }],
    club_showcases: [
      { club_id: 'sq', translations: { branch: { ru: 'Square' } } },
      { club_id: 'al', translations: { branch: { ru: 'Алгоритм', uz: 'Algoritm' } } },
    ],
  },
  rpc: {
    owner_bot_owner_clubs: () => ({ data: owned, error: null }),
    payments_bot_link_group: () => ({
      data: error ? null : [{ status: 'linked', source: 'Beepul', bot_found: true, previous_club_id: null, counted_payments: 0, service_names: ['Beepul Info', 'beepulbot'], ...answer }], error,
    }),
  },
});
const linkCalls = (fake: ReturnType<typeof db>) => fake.rpcCalls.filter(({ name }) => name === 'payments_bot_link_group').map(({ args }) => args);

beforeEach(() => {
  vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', String(ADMIN));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('/start <club> [source] in a group', () => {
  it('links the group for the admin and names the group, the club and the source', async () => {
    const fake = db({ counted_payments: 3 });
    expect(await handleLinkCommand(fake.supabase, command())).toBe([
      '✅ Группа «Оплаты» привязана к клубу Square.',
      '🧾 Источник Beepul: ✅ бот «Beepul Info» (@beepulbot)',
      '📥 Учтены и платежи, сохранённые раньше: 3 платежа.',
      '📲 Онлайн-оплаты: /payments',
    ].join('\n'));
    expect(linkCalls(fake)).toEqual([{ p_chat_id: -5, p_telegram_user_id: ADMIN, p_club_id: 'sq', p_word: 'beepul', p_label: 'Beepul' }]);
    expect(await handleLinkCommand(db({ bot_found: false }).supabase, command())).toContain('🧾 Источник Beepul: ⏳ жду его первый платёж');
  });

  it.each(['algoritm', 'Algorithm', 'алгоритм', 'АЛГОРИТМ'])('knows Algoritm by "%s"', async (word) => {
    const fake = db();
    await handleLinkCommand(fake.supabase, command({ words: word, botName: 'hoggish_hisobchi_bot' }));
    expect(linkCalls(fake)).toMatchObject([{ p_club_id: 'al', p_word: null, p_label: null }]);
  });

  it.each([
    ['square PAYME', 'sq', 'payme', 'Payme'], ['payme square', 'sq', 'payme', 'Payme'], ['uzum алгоритм', 'al', 'uzum', 'Uzum'], ['square Клик2', 'sq', 'клик2', 'Клик2'],
  ])('reads "%s"', async (words, club, word, label) => {
    const fake = db();
    await handleLinkCommand(fake.supabase, command({ words }));
    expect(linkCalls(fake)).toMatchObject([{ p_club_id: club, p_word: word, p_label: label }]);
  });

  it.each(['click amir temur', 'pixel temur click', 'Pixel (Temur) click'])('knows a club by several of its words: "%s"', async (words) => {
    const fake = db({}, [...CLUBS, { id: 'third', name: 'Pixel Amir Temur' }]);
    await handleLinkCommand(fake.supabase, command({ words }));
    expect(linkCalls(fake)).toMatchObject([{ p_club_id: 'third', p_word: 'click' }]);
  });

  it('says that a change is for new payments, and that the same words change nothing', async () => {
    expect(await handleLinkCommand(db({ status: 'changed', previous_club_id: 'al' }).supabase, command())).toBe([
      '🔁 Группа «Оплаты» теперь привязана к клубу Square (раньше Алгоритм).',
      '🧾 Источник Beepul: ✅ бот «Beepul Info» (@beepulbot)',
      '📌 Это для новых платежей, уже учтённые остаются как были.',
    ].join('\n'));
    expect(await handleLinkCommand(db({ status: 'changed', previous_club_id: 'foreign' }).supabase, command())).not.toContain('раньше ');
    expect(await handleLinkCommand(db({ status: 'unchanged' }).supabase, command()))
      .toBe('👌 Группа «Оплаты» уже привязана к клубу Square.\n🧾 Источник Beepul: ✅ бот «Beepul Info» (@beepulbot)');
  });

  it('explains what the database refused', async () => {
    const answer = (status: string, names: string[], words = 'square payme') => (
      handleLinkCommand(db({ status, source: null, bot_found: false, service_names: names }).supabase, command({ words }))
    );
    expect(await answer('contradiction', ['CLICKUZ'])).toContain('ничего не изменено.\n🤖 Источник «Payme» не подходит: платежи сюда присылает «CLICKUZ».');
    expect(await answer('ambiguous', ['Pay One', 'Pay Two'])).toContain('🤖 Под «Payme» подходят несколько ботов: «Pay One», «Pay Two».');
    expect(await answer('source_needed', [], 'square')).toContain('🤖 Платежей в этой группе пока не было.\n✏️ Укажите, откуда платежи, словом из имени бота, например: /start square click');
    expect(await answer('source_needed', ['A', 'B'], 'square')).toContain('присылают несколько ботов: «A», «B»');
  });

  it('links nothing without exactly one club, and lists the words', async () => {
    for (const words of ['', 'bunker', 'pixel', 'beepul', 'square algoritm', 'bunker click']) {
      const fake = db();
      expect(await handleLinkCommand(fake.supabase, command({ words }))).toContain('✏️ Напишите в группе: /start square, /start алгоритм');
      expect(linkCalls(fake)).toEqual([]);
    }
  });

  it('refuses a source that is not one word of 2 to 20 letters or digits', async () => {
    for (const source of ['x', 'a'.repeat(21), 'be-epul', 'click uz', '<b>', '%']) {
      const fake = db();
      expect(await handleLinkCommand(fake.supabase, command({ words: `square ${source}` }))).toContain('❓ Источник пишется одним словом');
      expect(linkCalls(fake)).toEqual([]);
    }
  });

  it('gives nobody else an answer', async () => {
    const silent = async (fake: ReturnType<typeof db>, over: Partial<LinkCommand> = {}) => {
      expect(await handleLinkCommand(fake.supabase, command(over))).toBeNull();
      expect(linkCalls(fake)).toEqual([]);
    };
    // Another owner of the same club, a stranger, a command for another bot, an admin who owns no club.
    await silent(db(), { telegramUserId: OTHER_OWNER });
    await silent(db(), { telegramUserId: 99 });
    await silent(db(), { botName: 'other_bot' });
    await silent(db({}, []));
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', '99');
    await silent(db(), { telegramUserId: 99 });
    vi.stubEnv('TELEGRAM_PAYMENTS_ADMIN_USER_ID', '');
    await silent(db());
  });

  it('is silent when the database refuses the person, and throws when it fails', async () => {
    expect(await handleLinkCommand(db({}, CLUBS, { message: 'no', code: '42501' }).supabase, command())).toBeNull();
    await expect(handleLinkCommand(db({}, CLUBS, { message: 'down', code: '57P01' }).supabase, command())).rejects.toMatchObject({ code: '57P01' });
  });
});
