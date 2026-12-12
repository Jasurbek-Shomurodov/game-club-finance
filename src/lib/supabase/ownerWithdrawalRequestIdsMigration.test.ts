import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/**
 * Migration 222 on the full replayed schema: every owner withdrawal RPC has an
 * overload with the form's request id. A repeated id stores nothing again, an
 * id used for a different withdrawal is refused, and the older overloads still
 * work without one.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000222';
const id = (n: number) => `22200000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const month = '2024-08-01';
const day = '2024-08-03';
const note = 'took it home today';
let db: PGlite;

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}

const call = (sql: string, params: unknown[], user = owner) => asUser(user, () => db.query<{ created: boolean }>(sql, params))
  .then((result) => result.rows[0].created);
const byMethod = (requestId: string | null, method: string, amount: number, user = owner) => call(
  'select public.withdraw_owner_game_club_money_by_method($1,$2,$3,$4,$5,$6) as created', [club, month, method, amount, note, requestId], user,
);
const forMonth = (requestId: string, source: string, amount: number) => call(
  'select public.withdraw_owner_money_for_month($1,$2,$3,$4,$5,$6) as created', [club, month, source, amount, note, requestId],
);
const allByMethod = (requestId: string, amount: number) => call(
  'select public.withdraw_owner_money_all_by_method($1,$2,$3,$4,$5) as created', [club, month, amount, note, requestId],
);
const fromCollected = (requestId: string, line: string, amount: number, date = day) => call(
  'select public.withdraw_owner_money_from_collected($1,$2,$3,$4,$5,$6,$7) as created', [club, month, line, amount, note, date, requestId],
);
const fromReserve = (requestId: string, amount: number) => call(
  'select public.withdraw_owner_money_from_reserve($1,$2,$3,$4) as created', [club, amount, note, requestId],
);
const rowsOf = (requestId: string) => db.query<{ source: string; payment_method: string | null; amount: string; paid_from_collected: boolean }>(
  `select source, payment_method, amount, paid_from_collected from public.owner_withdrawals
   where club_id = $1 and request_id = $2 order by source, payment_method`, [club, requestId],
).then((result) => result.rows.map((row) => ({ ...row, amount: Number(row.amount) })));
const rowCount = () => db.query<{ n: number }>('select count(*)::int as n from public.owner_withdrawals where club_id = $1', [club])
  .then((result) => result.rows[0].n);
const reused = { hint: 'withdrawal_request_reused' };

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    update public.clubs set enabled_payment_methods = array['cash','terminal'] where id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner', null), ('${club}','${admin}','admin', array['owner_profit','collection']);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-02',100000,10000,0,0,'${owner}');
    -- 3 000 in cash was collected; the reserve holds 5 000 in sums.
    insert into public.money_collections (club_id, request_id, date, payment_method, amount, collected_by)
      values ('${club}','${id(900)}','2024-08-02','cash',3000,'${owner}');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
      values ('${id(901)}','${club}','deposit','2024-08-01','game_club','cash',5000,'saved for later','2024-08-02','${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('owner withdrawal request ids (222)', () => {
  it('stores a method withdrawal once under its request id; a repeat stores nothing', async () => {
    expect(await byMethod(id(1), 'cash', 1000)).toBe(true);
    const count = await rowCount();
    expect(await byMethod(id(1), 'cash', 1000)).toBe(false);
    expect(await rowCount()).toBe(count);
    expect(await rowsOf(id(1))).toEqual([{ source: 'game_club', payment_method: 'cash', amount: 1000, paid_from_collected: false }]);
  });

  it('refuses an id already used for a different withdrawal, of any kind', async () => {
    const count = await rowCount();
    await expect(byMethod(id(1), 'cash', 2000)).rejects.toMatchObject(reused);
    await expect(byMethod(id(1), 'terminal', 1000)).rejects.toMatchObject(reused);
    await expect(forMonth(id(1), 'game_club', 1000)).rejects.toMatchObject(reused);
    await expect(fromReserve(id(1), 1000)).rejects.toMatchObject(reused);
    expect(await rowCount()).toBe(count);
  });

  it('keeps one source and "All" without methods (051) to one save', async () => {
    expect(await forMonth(id(2), 'game_club', 500)).toBe(true);
    expect(await forMonth(id(2), 'game_club', 500)).toBe(false);
    expect(await forMonth(id(3), 'all', 300)).toBe(true);
    expect(await forMonth(id(3), 'all', 300)).toBe(false);
    await expect(forMonth(id(3), 'bar', 300)).rejects.toMatchObject(reused);
    expect(await rowsOf(id(2))).toEqual([{ source: 'game_club', payment_method: null, amount: 500, paid_from_collected: false }]);
    expect(await rowsOf(id(3))).toEqual([{ source: 'game_club', payment_method: null, amount: 300, paid_from_collected: false }]);
  });

  it('stores "All" by method as several rows of one request, and a repeat stores none of them again', async () => {
    const cashLeft = Number((await db.query<{ v: string }>(
      `select public.owner_profit_bucket_available($1, 'game_club', 'cash', $2) as v`, [club, month],
    )).rows[0].v);
    const amount = cashLeft + 100;
    expect(await allByMethod(id(4), amount)).toBe(true);
    expect(await rowsOf(id(4))).toEqual([
      { source: 'game_club', payment_method: 'cash', amount: cashLeft, paid_from_collected: false },
      { source: 'game_club', payment_method: 'terminal', amount: 100, paid_from_collected: false },
    ]);
    const count = await rowCount();
    expect(await allByMethod(id(4), amount)).toBe(false);
    expect(await rowCount()).toBe(count);
    await expect(allByMethod(id(4), amount + 1)).rejects.toMatchObject(reused);
  });

  it('stores a withdrawal from collected money once; the same id on another day is refused', async () => {
    // Free cash month profit again for this test: the "All" rows above took it.
    await db.query(`delete from public.owner_withdrawals where club_id = $1 and request_id = $2`, [club, id(4)]);
    expect(await fromCollected(id(5), 'cash', 1000)).toBe(true);
    expect(await fromCollected(id(5), 'cash', 1000)).toBe(false);
    await expect(fromCollected(id(5), 'cash', 1000, '2024-08-04')).rejects.toMatchObject(reused);
    expect(await rowsOf(id(5))).toEqual([{ source: 'game_club', payment_method: 'cash', amount: 1000, paid_from_collected: true }]);
  });

  it('stores a withdrawal from the reserve once', async () => {
    expect(await fromReserve(id(6), 1200)).toBe(true);
    expect(await fromReserve(id(6), 1200)).toBe(false);
    await expect(fromReserve(id(6), 1300)).rejects.toMatchObject(reused);
    expect(await rowsOf(id(6))).toEqual([{ source: 'reserve', payment_method: null, amount: 1200, paid_from_collected: false }]);
    expect(Number((await db.query<{ v: string }>('select public.owner_reserve_sums_held($1) as v', [club])).rows[0].v)).toBe(3800);
  });

  it('is owner only and needs a request id', async () => {
    await expect(byMethod(id(7), 'cash', 100, admin)).rejects.toMatchObject({ code: '42501' });
    await expect(byMethod(null, 'cash', 100)).rejects.toMatchObject({ code: '22023' });
    expect(await rowsOf(id(7))).toEqual([]);
  });

  it('keeps the older overloads working without a request id, and no insert can claim one', async () => {
    await asUser(owner, () => db.query(
      'select public.withdraw_owner_game_club_money_by_method($1,$2,$3,$4,$5)', [club, month, 'terminal', 100, note],
    ));
    await asUser(owner, () => db.query('select public.withdraw_owner_money_from_reserve($1,$2,$3)', [club, 100, note]));
    await db.query(
      `insert into public.owner_withdrawals (club_id, period_month, source, payment_method, amount, comment, created_by, request_id)
       values ($1, $2, 'game_club', 'terminal', 50, $3, $4, $5)`, [club, month, note, owner, id(8)],
    );
    const unclaimed = await db.query<{ n: number }>(
      `select count(*)::int as n from public.owner_withdrawals where club_id = $1 and request_id is null`, [club],
    );
    expect(unclaimed.rows[0].n).toBe(3);
    expect(await rowsOf(id(8))).toEqual([]);
    // The overload's setting lives only inside its own call: nothing is left for a later insert.
    expect(await byMethod(id(9), 'terminal', 10)).toBe(true);
    expect(await db.query<{ v: string | null }>(`select nullif(current_setting('app.owner_withdrawal_request', true), '') as v`)
      .then((result) => result.rows[0].v)).toBeNull();
  });
});
