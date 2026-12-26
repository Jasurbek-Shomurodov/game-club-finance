import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 238 on the full replayed schema: groups, services, payments and flagged messages of the payments bot. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const secondOwner = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const secondClub = '10000000-0000-0000-0000-000000000002';
const foreignClub = '10000000-0000-0000-0000-000000000003';
const ownerTelegram = 111;
const secondTelegram = 222;
const CLICK = 700;
const PAYME = 701;
const GROUP = -5;
let db: PGlite;

async function asRole<T>(role: 'service_role' | 'authenticated' | 'anon', userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const asService = <T>(work: () => Promise<T>) => asRole('service_role', '', work);

interface Message {
  service: number; name: string; search: string; chat: number; message: number; edit: number; reason: string | null;
  id: string | null; amount: number | null; at: string | null; number: number | null; shape: string;
}
let nextMessage = 0;
const message = (over: Partial<Message> = {}): Message => ({
  service: CLICK, name: 'CLICKUZ', search: (over.name ?? 'CLICKUZ').toLowerCase(), chat: GROUP, message: (nextMessage += 1), edit: 0, reason: null,
  id: 'abc123', amount: 1000, at: '2026-12-25T10:00:00Z', number: 105, shape: 'x #', ...over,
});
const save = (item: Message) => asService(() => db.query<{ status: string }>(
  'select payments_bot_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as status',
  [item.service, item.name, item.search, item.chat, item.message, item.edit, item.reason, item.id, item.amount, item.at, item.number, item.shape],
)).then(({ rows }) => rows[0].status);
const link = (word: string | null = 'click', { chat = GROUP, telegram = ownerTelegram, target = club } = {}) => asService(() => db.query<{
  status: string; source: string | null; bot_found: boolean; previous_club_id: string | null; counted_payments: number; service_names: string[];
}>('select * from payments_bot_link_group($1,$2,$3,$4,$5)', [chat, telegram, target, word, word && word[0].toUpperCase() + word.slice(1)])).then(({ rows }) => rows[0]);
const counted = async () => (await db.query<{ club_id: string | null; source: string | null }>(
  'select club_id, source from monitored_payments order by telegram_message_id',
)).rows.map((row) => [row.club_id, row.source]);
const groups = async () => (await db.query(
  'select telegram_chat_id::int as chat, club_id, source, service_id::int as service, awaited_word as awaited from payment_groups order by 1 desc',
)).rows;
const clubsOf = async (table: string) => (await db.query<{ club_id: string | null }>(`select club_id from ${table} order by telegram_message_id`)).rows.map((row) => row.club_id);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    -- As on Supabase, the service role is not held back by row-level security.
    alter role service_role bypassrls;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${secondOwner}','s@x.test');
    insert into public.clubs (id, name) values ('${club}','Square'), ('${secondClub}','Algoritm'), ('${foreignClub}','Foreign');
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${admin}','admin'),
      ('${secondClub}','${owner}','owner'), ('${foreignClub}','${secondOwner}','owner');
    insert into public.owner_telegram_links (user_id, telegram_user_id) values ('${owner}',${ownerTelegram}), ('${secondOwner}',${secondTelegram});
  `);
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate public.monitored_payments, public.payment_message_flags, public.payment_groups, public.payment_services');
});

describe('saving a message (238)', () => {
  it('saves a payment once, whichever group and however often it is sent', async () => {
    const first = message();
    expect(await save(first)).toBe('saved');
    expect(await save(first)).toBe('duplicate');
    expect(await save(message({ chat: -6 }))).toBe('duplicate');
    // The same id of another service is another payment.
    expect(await save(message({ service: PAYME, name: 'Payme' }))).toBe('saved');
    expect(await clubsOf('monitored_payments')).toEqual([null, null]);
    expect(await clubsOf('payment_message_flags')).toEqual([]);
  });

  it('keeps the first of two different payments with one id and flags the other', async () => {
    await save(message());
    expect(await save(message({ amount: 2000 }))).toBe('payment_conflict');
    expect(await save(message({ at: '2026-12-25T10:00:01Z' }))).toBe('payment_conflict');
    expect((await db.query('select amount::int as amount from monitored_payments')).rows).toEqual([{ amount: 1000 }]);
  });

  it('flags the same payment in another club\'s group, not in another group of the club', async () => {
    await link('click');
    await link('click', { chat: -6 });
    await link('click', { chat: -7, target: secondClub });
    await save(message());
    expect(await save(message({ chat: -6 }))).toBe('duplicate');
    expect(await save(message({ chat: -7 }))).toBe('payment_conflict');
    expect(await counted()).toEqual([[club, 'Click']]);
    expect(await clubsOf('payment_message_flags')).toEqual([secondClub]);
  });

  it('counts a held payment once it is posted in a group where its bot counts', async () => {
    await save(message({ chat: -6 }));
    await link('click');
    expect(await save(message())).toBe('duplicate');
    expect(await counted()).toEqual([[club, 'Click']]);
  });

  it('flags a message once per edit', async () => {
    await link('click');
    const flagged = message({ reason: 'unparsed', id: null, amount: null, at: null, number: null });
    expect([await save(flagged), await save(flagged), await save({ ...flagged, edit: 9, reason: 'not_successful' })]).toEqual(['unparsed', 'unparsed', 'not_successful']);
    expect(await clubsOf('payment_message_flags')).toHaveLength(2);
  });

  it('keeps at most 1000 messages of a group without a club, and one flag for all the others', async () => {
    await save(message({ id: 'first1' }));
    const fill = (count: number) => db.exec(`insert into payment_message_flags (service_id, reason, telegram_chat_id, telegram_message_id)
      select ${CLICK}, 'unparsed', ${GROUP}, 5000 + value from generate_series(1, ${count}) as value`);
    await fill(998);
    expect(await save(message({ id: 'last01' }))).toBe('saved');
    // The 1001st, from a bot nobody has seen, and every one after it.
    for (const service of [900, 901, 902]) expect(await save(message({ service, name: `Bot ${service}`, id: `more${service}` }))).toBe('too_many');
    const rows = async (table: string, where = 'true') => (await db.query(`select 1 from ${table} where ${where}`)).rows.length;
    expect([await rows('monitored_payments'), await rows('payment_message_flags'), await rows('payment_message_flags', "reason = 'too_many'"), await rows('payment_services')]).toEqual([2, 999, 1, 2]);
    // Another group is not held back, nor is this one once it is linked; the flag is then the club's.
    expect(await save(message({ chat: -6, id: 'other1' }))).toBe('saved');
    await link('click');
    expect(await save(message({ id: 'after1' }))).toBe('saved');
    expect(await rows('payment_message_flags', `reason = 'too_many' and club_id = '${club}'`)).toBe(1);
  });

  it('flags only the messages of payment bots, and stores nothing of any other bot', async () => {
    const unread = (over: Partial<Message> = {}) => save(message({ reason: 'unparsed', id: null, amount: null, at: null, number: null, ...over }));
    const chatter = { service: 705, name: 'Moderator' };
    // No club yet: only a bot that has sent a payment there.
    expect([await unread(), await unread(chatter)]).toEqual(['ignored', 'ignored']);
    await save(message());
    expect([await unread(), await unread({ chat: -6 }), await unread(chatter)]).toEqual(['unparsed', 'ignored', 'ignored']);
    // An awaited bot, from its first message on.
    await link('beepul', { chat: -6 });
    expect(await unread({ chat: -6, service: 702, name: 'Beepul Info', reason: 'not_successful' })).toBe('not_successful');
    // The source, whatever its name is now, and another bot named like it.
    await link('click');
    expect(await unread({ name: 'Renamed' })).toBe('unparsed');
    expect(await unread({ service: 706, name: 'Click Two' })).toBe('unparsed');
    expect([await unread(chatter), await unread({ service: PAYME, name: 'Payme' })]).toEqual(['ignored', 'ignored']);
    expect((await db.query('select 1 from payment_services where service_id in (705, 701)')).rows).toEqual([]);
    expect(await clubsOf('payment_message_flags')).toHaveLength(4);
    // A payment of any bot is kept, and from then on its other messages are looked at.
    expect(await save(message({ service: PAYME, name: 'Payme', id: 'payme1' }))).toBe('saved');
    expect(await unread({ service: PAYME, name: 'Payme' })).toBe('unparsed');
  });

  it('refuses an id that is not letters and digits', async () => {
    await expect(save(message({ id: '000000******0001' }))).rejects.toMatchObject({ code: '23514' });
  });
});

describe('linking a group to a club and a source (238)', () => {
  it('counts what the bot of the source sent before, and holds every other bot\'s', async () => {
    await save(message());
    await save(message({ reason: 'unparsed' }));
    await save(message({ service: PAYME, name: 'PaymeBusiness' }));
    await save(message({ chat: -6, id: 'other1' }));
    expect(await link('click')).toEqual({ status: 'linked', source: 'Click', bot_found: true, previous_club_id: null, counted_payments: 1, service_names: ['CLICKUZ'] });
    expect(await counted()).toEqual([[club, 'Click'], [null, null], [null, null]]);
    expect(await clubsOf('payment_message_flags')).toEqual([club]);
    expect((await db.query('select linked_by from payment_groups')).rows).toEqual([{ linked_by: owner }]);
    expect((await db.query('select service_id::int as id, approved_by from payment_services order by 1')).rows)
      .toEqual([{ id: CLICK, approved_by: owner }, { id: PAYME, approved_by: null }]);
  });

  it('waits for a bot with that name, and from then on goes by its id', async () => {
    expect(await link('beepul')).toMatchObject({ status: 'linked', source: 'Beepul', bot_found: false });
    await save(message({ service: PAYME, name: 'PaymeBusiness', id: 'payme1' }));
    await save(message({ service: 702, name: 'Beepul Info', id: 'beepul1' }));
    await save(message({ service: 702, name: 'Renamed', id: 'beepul2' }));
    await save(message({ service: 703, name: 'Beepul Fake', id: 'beepul3' }));
    expect(await counted()).toEqual([[null, null], [club, 'Beepul'], [club, 'Beepul'], [null, null]]);
    expect(await groups()).toEqual([{ chat: GROUP, club_id: club, source: 'Beepul', service: 702, awaited: null }]);
    // The bot goes by another name now, and the same word still changes nothing.
    expect(await link('beepul')).toMatchObject({ status: 'unchanged', bot_found: true });
  });

  it('takes the awaited bot only by a payment that can be read, and has the admin told which one it was, once', async () => {
    const claim = () => asService(() => db.query('select * from payments_bot_claim_service_notices()')).then(({ rows }) => rows);
    await link('beepul');
    const bot = { service: 702, name: 'Beepul Info', search: 'beepul info\nbeepulbot' };
    // Neither a greeting nor a cancelled payment.
    await save(message({ ...bot, reason: 'unparsed', id: null, amount: null, at: null, number: null }));
    await save(message({ ...bot, reason: 'not_successful', id: 'beepul0' }));
    expect(await groups()).toMatchObject([{ service: null, awaited: 'beepul' }]);
    await claim();
    await save(message({ ...bot, id: 'beepul1' }));
    expect(await groups()).toMatchObject([{ service: 702, awaited: null }]);
    const told = { service_id: 702, name: 'Beepul Info', username: 'beepulbot', telegram_chat_id: GROUP, club_id: club, source: 'Beepul' };
    expect([await claim(), await claim()]).toEqual([[told], []]);
    await asService(() => db.query('select payments_bot_release_service_notice($1,$2)', [702, GROUP]));
    expect(await claim()).toEqual([told]);
    // The command's own answer names it too, and leaves nothing to tell.
    expect(await link('beepul')).toMatchObject({ status: 'unchanged', service_names: ['Beepul Info', 'beepulbot'] });
    expect(await claim()).toEqual([]);
  });

  it('finds the bot by its username too', async () => {
    await link('payme');
    await save(message({ service: PAYME, name: 'Notifier', search: 'notifier\npaymebusinessnotifierbot' }));
    expect(await counted()).toEqual([[club, 'Payme']]);
  });

  it('refuses a word that the group\'s payments contradict, and one that names two bots', async () => {
    await save(message());
    expect(await link('payme')).toEqual({ status: 'contradiction', source: 'Payme', bot_found: false, previous_club_id: null, counted_payments: 0, service_names: ['CLICKUZ'] });
    await save(message({ service: 704, name: 'Click Two', id: 'click2' }));
    expect(await link('click')).toMatchObject({ status: 'ambiguous', service_names: ['Click Two', 'CLICKUZ'].sort() });
    expect([await groups(), await counted()]).toEqual([[], [[null, null], [null, null]]]);
    await link('clickuz');
    // A linked group stays as it is too.
    for (const word of ['payme', 'click']) await link(word, { target: secondClub });
    expect(await groups()).toMatchObject([{ club_id: club, source: 'Clickuz', service: CLICK }]);
  });

  it('does not take a bot without payments for a contradiction', async () => {
    await save(message({ service: 705, name: 'Moderator', reason: 'unparsed', id: null, amount: null, at: null, number: null }));
    expect(await link('click')).toMatchObject({ status: 'linked', bot_found: false });
  });

  it('asks for the source unless exactly one bot has sent payments', async () => {
    expect(await link(null)).toMatchObject({ status: 'source_needed', service_names: [] });
    await save(message());
    expect(await link(null, { chat: -6 })).toMatchObject({ status: 'source_needed' });
    expect(await link(null)).toMatchObject({ status: 'linked', source: 'CLICKUZ', bot_found: true, counted_payments: 1 });
    await save(message({ chat: -6, id: 'a12345' }));
    await save(message({ chat: -6, id: 'b12345', service: PAYME, name: 'Payme' }));
    expect(await link(null, { chat: -6 })).toMatchObject({ status: 'source_needed', service_names: ['CLICKUZ', 'Payme'] });
    expect(await groups()).toHaveLength(1);
  });

  it('applies another club or source to new payments only', async () => {
    await link('click');
    await save(message());
    // Without a word the group keeps its source.
    expect(await link(null, { target: secondClub })).toMatchObject({ status: 'changed', source: 'Click', previous_club_id: club, counted_payments: 0 });
    // The same message again is still the first club's payment, not a conflict.
    expect(await save(message())).toBe('duplicate');
    await save(message({ id: 'later1' }));
    expect(await link('clickuz', { target: secondClub })).toMatchObject({ status: 'changed', source: 'Clickuz', previous_club_id: null });
    await save(message({ id: 'later2' }));
    expect(await counted()).toEqual([[club, 'Click'], [secondClub, 'Click'], [secondClub, 'Clickuz']]);
  });

  it('refuses a person who does not own the club, and links nothing', async () => {
    for (const [telegram, target] of [[999, club], [secondTelegram, club], [ownerTelegram, foreignClub]] as const) {
      await expect(link('click', { telegram, target })).rejects.toMatchObject({ code: '42501' });
    }
    expect((await db.query('select 1 from payment_groups')).rows).toEqual([]);
  });

  it('saves and links under one lock per group, so a payment cannot miss its club', async () => {
    const locks = async (statement: string) => {
      await db.exec('begin');
      await db.exec(statement);
      const { rows } = await db.query("select classid::text, objid::text from pg_locks where locktype = 'advisory' order by 1, 2");
      await db.exec('rollback');
      return rows;
    };
    const saved = await locks(`select payments_bot_save(${CLICK},'C','c',${GROUP},1,0,null,'abc123',1,now(),null,'x')`);
    expect(saved).toHaveLength(1);
    expect(await locks(`select payments_bot_link_group(${GROUP},${ownerTelegram},'${club}','click','Click')`)).toEqual(saved);
    expect(await locks(`select payments_bot_save(${CLICK},'C','c',-6,1,0,null,'abc123',1,now(),null,'x')`)).not.toEqual(saved);
    // The lock is taken before the group's link is read, so what the other one saved is seen.
    for (const name of ['payments_bot_save', 'payments_bot_link_group']) {
      const { rows } = await db.query<{ body: string }>('select prosrc as body from pg_proc where proname = $1', [name]);
      expect(rows[0].body.indexOf('payments_bot_lock_group')).toBeLessThan(rows[0].body.indexOf('from public.payment_groups'));
    }
  });

  it('follows a group to its new id once, with its held payments', async () => {
    const migrate = (from: number, to: number) => asService(() => db.query<{ moved: boolean }>('select payments_bot_migrate_group($1,$2) as moved', [from, to])).then(({ rows }) => rows[0].moved);
    // Not linked yet: the payments wait under the new id.
    await save(message({ chat: -4 }));
    expect(await migrate(-4, GROUP)).toBe(false);
    expect(await link()).toMatchObject({ counted_payments: 1 });
    await save(message({ chat: -100, id: 'early1' }));
    expect([await migrate(GROUP, -100), await migrate(GROUP, -100)]).toEqual([true, false]);
    await save(message({ chat: -100, id: 'after1' }));
    expect(await counted()).toEqual([[club, 'Click'], [club, 'Click'], [club, 'Click']]);
    expect(await groups()).toMatchObject([{ chat: -100, service: CLICK }]);
  });

  it('gives the held payments of the old id to a new one that was linked by hand meanwhile, by that link\'s rules', async () => {
    const migrate = () => asService(() => db.query<{ moved: boolean }>('select payments_bot_migrate_group(-4,$1) as moved', [GROUP])).then(({ rows }) => rows[0].moved);
    await save(message({ chat: -4, id: 'click1' }));
    await save(message({ chat: -4, id: 'payme1', service: PAYME, name: 'Payme' }));
    await save(message({ chat: -4, reason: 'unparsed', id: null, amount: null, at: null, number: null }));
    await save(message({ id: 'click0' }));
    await link('click');
    expect(await migrate()).toBe(false);
    // Click is the link's source; Payme is held, now in the linked group.
    expect(await counted()).toEqual([[club, 'Click'], [null, null], [club, 'Click']]);
    expect((await db.query('select distinct telegram_chat_id::int as chat from monitored_payments')).rows).toEqual([{ chat: GROUP }]);
    expect(await clubsOf('payment_message_flags')).toEqual([club]);
    expect(await groups()).toMatchObject([{ chat: GROUP, source: 'Click', service: CLICK }]);

    // A link that still waits for its bot counts nothing before it.
    await db.exec('truncate public.monitored_payments, public.payment_groups');
    await save(message({ chat: -4, id: 'click2' }));
    await link('beepul');
    await migrate();
    expect(await counted()).toEqual([[null, null]]);
    expect(await groups()).toMatchObject([{ service: null, awaited: 'beepul' }]);
  });
});

describe('what is saved stays (238)', () => {
  it('lets a row get a club and a source once and nothing else', async () => {
    await save(message());
    const refused = { code: '42501' };
    const change = (set: string) => db.query(`update monitored_payments set ${set}`);
    await expect(change('amount = 5')).rejects.toMatchObject(refused);
    await expect(change(`club_id = '${club}', source = 'A', payment_id = 'other1'`)).rejects.toMatchObject(refused);
    await expect(change(`club_id = '${club}'`)).rejects.toMatchObject({ code: '23514' });
    await change(`club_id = '${club}', source = 'A'`);
    for (const set of [`club_id = '${secondClub}'`, 'club_id = null, source = null', "source = 'B'", 'telegram_chat_id = -9']) {
      await expect(change(set)).rejects.toMatchObject(refused);
    }
  });

  it('shows a club\'s rows to its owners only, and lets no browser or service write', async () => {
    await link();
    await save(message());
    await save(message({ reason: 'unparsed' }));
    await save(message({ chat: -6, id: 'nobody1' }));
    const seen = (userId: string) => asRole('authenticated', userId, async () => Promise.all(
      ['monitored_payments', 'payment_message_flags', 'payment_groups'].map(async (table) => (await db.query(`select 1 from ${table}`)).rows.length),
    ));
    expect([await seen(owner), await seen(admin), await seen(secondOwner)]).toEqual([[1, 1, 1], [0, 0, 0], [0, 0, 0]]);
    const refused = { code: '42501' };
    await expect(asRole('authenticated', owner, () => db.query('select * from payment_services'))).rejects.toMatchObject(refused);
    await expect(asRole('anon', '', () => db.query('select * from monitored_payments'))).rejects.toMatchObject(refused);
    for (const statement of ['delete from monitored_payments', 'delete from payment_message_flags', 'delete from payment_groups', 'delete from payment_services', "update monitored_payments set payment_id = 'x'"]) {
      await expect(asRole('authenticated', owner, () => db.query(statement))).rejects.toMatchObject(refused);
      await expect(asService(() => db.query(statement))).rejects.toMatchObject(refused);
    }
  });

  it('keeps the functions away from browsers', async () => {
    const { rows } = await db.query<{ name: string; browser: boolean; service: boolean }>(`
      select p.proname as name,
        has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as browser,
        has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p where p.proname like 'payments_bot_%' or p.proname in ('get_held_online_payments', 'get_online_payment_totals', 'keep_monitored_row') order by 1`);
    expect(rows).toHaveLength(12);
    expect(rows.filter(({ browser }) => browser)).toEqual([]);
    expect(rows.filter(({ service }) => !service).map(({ name }) => name)).toEqual(['keep_monitored_row', 'payments_bot_count_held', 'payments_bot_lock_group']);
  });
});

describe('services (238)', () => {
  const claim = () => asService(() => db.query<{ name: string }>('select name from payments_bot_claim_service_notices()')).then(({ rows }) => rows.map((row) => row.name));

  it('announces a new service once, again after a release, and never an approved one', async () => {
    await save(message());
    await save(message());
    expect([await claim(), await claim()]).toEqual([['CLICKUZ'], []]);
    await asService(() => db.query('select payments_bot_release_service_notice($1,null)', [CLICK]));
    expect(await claim()).toEqual(['CLICKUZ']);
    await save(message({ service: PAYME, name: 'Payme' }));
    await link();
    await asService(() => db.query('select payments_bot_release_service_notice($1,null)', [CLICK]));
    // Only the bot that is not its group's source.
    expect(await claim()).toEqual(['Payme']);
  });

  it('totals the held payments of a club\'s groups, and of groups without a club, apart', async () => {
    await link('click');
    await save(message());
    await save(message({ service: PAYME, name: 'Payme', id: 'held01', amount: 10 }));
    await save(message({ service: PAYME, name: 'Payme', id: 'held02', amount: 20.5 }));
    await save(message({ service: PAYME, name: 'Payme', id: 'late01', at: '2026-12-26T00:00:00Z' }));
    await save(message({ chat: -6, id: 'nobody1', amount: 7 }));
    const held = (target: string | null) => asService(() => db.query(
      `select name, payment_count, total::float8 as total from get_held_online_payments($1,'2026-12-25T00:00:00Z','2026-12-26T00:00:00Z')`, [target],
    )).then(({ rows }) => rows);
    expect(await held(club)).toEqual([{ name: 'Payme', payment_count: 2, total: 30.5 }]);
    expect(await held(null)).toEqual([{ name: 'CLICKUZ', payment_count: 1, total: 7 }]);
    expect(await held(secondClub)).toEqual([]);
  });
});
