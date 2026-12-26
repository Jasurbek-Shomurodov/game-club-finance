import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** 251: collect_money refuses a signed-in user of no club, and members keep the rights they had. */

const club = '10000000-0000-0000-0000-000000000251';
const elsewhere = '10000000-0000-0000-0000-000000000252';
const user = (id: number) => `00000000-0000-0000-0000-00000000025${id}`;
const [owner, collector, admin, viewer, otherOwner] = [1, 2, 3, 4, 5].map(user);
const DAY = '2026-12-20';
let db: PGlite;
let requests = 0;

/** Collects 100 of the club's cash as this user. */
async function collect(as: string | null) {
  requests += 1;
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [as ?? '']);
  try {
    const { rows } = await db.query<{ saved: boolean }>(
      `select public.collect_money($1, $2, $3, '{"cash":100}'::jsonb, null) as saved`,
      [club, `20000000-0000-0000-0000-${String(requests).padStart(12, '0')}`, DAY]);
    return rows[0].saved;
  } finally {
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
  }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users (id) values ${[owner, collector, admin, viewer, otherOwner].map((id) => `('${id}')`).join(',')};
    insert into public.clubs (id, name) values ('${club}','Collects'),('${elsewhere}','Elsewhere');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${collector}','admin',array['collection']), ('${club}','${admin}','admin',null),
      ('${club}','${viewer}','viewer',null), ('${elsewhere}','${otherOwner}','owner',null);
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, created_by) values ('${club}','${DAY}',1000,0,0,'${owner}');`);
}, 120_000);
afterAll(() => db.close());

describe('collect_money (251)', () => {
  it('collects for the owner and a member with the collection feature', async () => {
    await expect(collect(owner)).resolves.toBe(true);
    await expect(collect(collector)).resolves.toBe(true);
  });

  it('refuses the owner of another club, members without the feature and nobody signed in, and stores nothing', async () => {
    const stored = async () => (await db.query('select id from public.money_collections where club_id = $1', [club])).rows.length;
    const before = await stored();
    for (const as of [otherOwner, admin, viewer, null]) await expect(collect(as)).rejects.toMatchObject({ code: '42501' });
    expect(await stored()).toBe(before);
  });

  it('stays callable by signed-in users only', async () => {
    const { rows } = await db.query(`select has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as member
      from pg_proc where oid = 'public.collect_money(uuid,uuid,date,jsonb,text)'::regprocedure`);
    expect(rows).toEqual([{ anon: false, member: true }]);
  });
});
