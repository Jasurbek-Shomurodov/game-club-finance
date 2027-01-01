import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, type RpcAnswer } from '@/lib/telegram/ownerBot/__tests__/fakeSupabase';

/** The route down to Telegram's address, which is never called: every request of the process goes to `telegram` below. */
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createServiceClient: vi.fn(), afterTasks: [] as Array<() => unknown> }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(task); } }));

import { POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const OTHER = '11111111-2222-4333-8444-555555555555';
const OWNERS = [111, 222];
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0.0.0 Safari/537.36';
/** 03:30 on 2 January in Tashkent, before the club's day starts at 06:00. */
const NOW = new Date('2027-01-01T22:30:00Z');

const telegram = vi.fn<(body: { chat_id: string; text: string; parse_mode?: string }) => Response | Promise<Response>>();
const posted = (body: { chat_id: string }) => Response.json({ ok: true, result: { message_id: 1, date: 1, chat: { id: Number(body.chat_id), type: 'private' } } });
let claims: Set<string>;
let wanted: number[];
let db: ReturnType<typeof fakeSupabase>;

const key = (args: Record<string, unknown>) => `${args.p_club_id} ${args.p_page} ${args.p_part} ${args.p_date}`;
const rpc = (): Record<string, RpcAnswer> => ({
  page_failure_telegram_ids: () => ({ data: wanted.map((id) => ({ telegram_user_id: id })), error: null }),
  claim_page_failure_notice: (args) => {
    const free = !claims.has(key(args));
    claims.add(key(args));
    return { data: free, error: null };
  },
  release_page_failure_notice: (args) => { claims.delete(key(args)); return { data: null, error: null }; },
});

function signIn({ user = { id: 'u1', email: 'a@example.test' } as object | null, role = 'admin' as string | null, membershipError = null as { message: string } | null } = {}) {
  const filters: Record<string, unknown> = {};
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters[column] = value; return builder; },
    maybeSingle: async () => ({ data: role && { role }, error: membershipError }),
  };
  mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user } }) }, from: () => builder });
  return filters;
}

const send = (body: unknown) => POST(new Request('https://example.test/api/page-failures', {
  method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': CHROME }, body: typeof body === 'string' ? body : JSON.stringify(body),
}));
const deliver = () => Promise.all(mocks.afterTasks.splice(0).map((task) => task()));
async function call(body: unknown = { clubId: CLUB, page: '/closing-stock', part: false }) {
  const response = await send(body);
  await deliver();
  return response.status;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterTasks.length = 0;
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', 'test-token');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.telegram.org/bottest-token/sendMessage');
    return telegram(JSON.parse(init.body as string));
  });
  telegram.mockReset().mockImplementation(posted);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  [claims, wanted] = [new Set(), OWNERS];
  db = fakeSupabase({
    tables: {
      clubs: [{ id: CLUB, name: 'Pixel <Square>', business_day_start_hour: 6 }],
      profiles: [{ id: 'u1', full_name: 'Али & <b>Вали</b>\n🚨 Ещё' }],
    },
    rpc: rpc(),
  });
  mocks.createServiceClient.mockReturnValue(db.supabase);
  signIn();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/api/page-failures', () => {
  it('tells every owner who wants it who it was, read on the server, with names escaped', async () => {
    const filters = signIn();
    expect(await call()).toBe(200);
    expect(filters).toEqual({ club_id: CLUB, user_id: 'u1' });
    expect(telegram.mock.calls.map(([body]) => [body.chat_id, body.parse_mode])).toEqual([['111', 'HTML'], ['222', 'HTML']]);
    expect(telegram.mock.calls[0][0].text.split('\n')).toEqual([
      '🚨 <b>Не открылась страница «Закрытие склада»</b>',
      '🏠 Pixel &lt;Square&gt;',
      '👤 Али &amp; &lt;b&gt;Вали&lt;/b&gt; 🚨 Ещё · Администратор',
      '💻 Chrome 143, Windows',
      '🕒 2 января 2027 · 3:30',
    ]);
    // The day has not ended yet at 03:30.
    expect([...claims]).toEqual([`${CLUB} /closing-stock false 2027-01-01`]);
  });

  it('refuses a signed-out caller, and someone who is not a member of the club', async () => {
    signIn({ user: null });
    expect(await call()).toBe(401);
    signIn({ role: null });
    expect(await call()).toBe(403);
    signIn({ membershipError: { message: 'down' } });
    expect(await call()).toBe(500);
    expect(telegram).not.toHaveBeenCalled();
    expect(db.rpcCalls).toEqual([]);
  });

  it('takes only a club, a page of the app and whether it was a part of it', async () => {
    const good = { clubId: CLUB, page: '/closing-stock', part: true };
    for (const body of ['{', null, [], { ...good, clubId: 'x' }, { ...good, page: '/login' }, { ...good, page: '/closing-stock?x=1' }, { ...good, page: 'constructor' }, { ...good, page: ['/debts'] }, { ...good, part: 'cards' }, { clubId: CLUB, page: '/debts' }]) {
      expect(await call(body), JSON.stringify(body)).toBe(400);
    }
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
    // What else the body says is not used.
    expect(await call({ ...good, person: 'Чужой', role: 'owner', browser: 'x' })).toBe(200);
    expect(telegram.mock.calls[0][0].text).toContain('⚠️ <b>Не работает часть страницы «Закрытие склада»</b>');
    expect(telegram.mock.calls[0][0].text).not.toMatch(/Чужой|Владелец/);
  });

  it('sends nothing while no owner switched it on, the bot is not set up or the database does not know it yet', async () => {
    wanted = [];
    expect(await call()).toBe(200);
    wanted = OWNERS;
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', '');
    expect(await call()).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
    vi.stubEnv('TELEGRAM_PAYMENTS_BOT_TOKEN', 'test-token');
    mocks.createServiceClient.mockReturnValue({ rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) });
    expect(await call()).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
    expect(telegram).not.toHaveBeenCalled();
    expect(claims.size).toBe(0);
  });

  it('still tells of the whole page after a part of it failed that day', async () => {
    wanted = [111];
    for (const part of [true, true, false, false]) expect(await call({ clubId: CLUB, page: '/debts', part })).toBe(200);
    expect(telegram.mock.calls.map(([body]) => body.text.split(' ')[0])).toEqual(['⚠️', '🚨']);
  });

  it('sends one message for two requests at once and for later ones that day, and another for another page', async () => {
    wanted = [111];
    await Promise.all([send({ clubId: CLUB, page: '/debts', part: false }), send({ clubId: CLUB, page: '/debts', part: false })]);
    await deliver();
    await call({ clubId: CLUB, page: '/debts', part: false });
    expect(telegram).toHaveBeenCalledTimes(1);
    await call({ clubId: CLUB, page: '/reports', part: false });
    expect(telegram).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2027-01-02T02:00:00Z'));
    await call({ clubId: CLUB, page: '/debts', part: false });
    expect(telegram).toHaveBeenCalledTimes(3);
    expect(claims.has(`${CLUB} /debts false 2027-01-02`)).toBe(true);
    expect([...claims].some((claim) => claim.startsWith(OTHER))).toBe(false);
  });

  it('may try again after a message nobody got, but not after one somebody got or may have got', async () => {
    const refuse = () => Response.json({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, { status: 403 });
    telegram.mockImplementation(refuse);
    await call();
    expect(claims.size).toBe(0);
    telegram.mockImplementation((body) => (body.chat_id === '111' ? refuse() : posted(body)));
    await call();
    expect(claims.size).toBe(1);
    claims.clear();
    // The connection broke after the request went out: Telegram may have posted it.
    telegram.mockImplementation(() => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); });
    await call();
    expect(claims.size).toBe(1);
  });

  it('answers also when the sending cannot start', async () => {
    mocks.createServiceClient.mockImplementation(() => { throw new Error('Missing Supabase service environment variables'); });
    expect(await call()).toBe(200);
    expect(console.error).toHaveBeenCalledWith('[page-failures] delivery not started', expect.objectContaining({ clubId: CLUB }));
  });
});
