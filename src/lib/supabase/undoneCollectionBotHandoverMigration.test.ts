import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 202: a collection given back to the till clears the owner bot's "taken" mark. */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000001';
let db: PGlite;
let nextId = 1;
const newId = () => `20000000-0000-0000-0000-${String(nextId++).padStart(12, '0')}`;

async function signedIn<T>(work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','2024-08-01',3000000,500000,0,0,'${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

/** A bot "taken" mark and the collection it made under the same request id. */
async function botCollect(method: string, amount: number): Promise<string> {
  const request = newId();
  await signedIn(() => db.query('select collect_money($1, $2, $3, $4::jsonb, $5)', [club, request, '2024-08-01', JSON.stringify({ [method]: amount }), 'Telegram']));
  await db.query(
    `insert into public.owner_money_handovers (club_id, business_date, side, payment_method, amount, action, request_id, created_by)
     values ($1, '2024-08-01', 'game_club', $2, $3, 'collected', $4, $5)`,
    [club, method, amount, request, owner],
  );
  return request;
}

const undoneAt = (request: string) => db.query<{ undone: boolean }>(
  'select undone_at is not null as undone from public.owner_money_handovers where club_id = $1 and request_id = $2', [club, request],
).then((result) => result.rows[0].undone);

describe('money_collection_undoes_bot_handover (202)', () => {
  it('marks the bot handover undone when its collection is given back, and leaves the others', async () => {
    const cash = await botCollect('cash', 1_000_000);
    const terminal = await botCollect('terminal', 500_000);
    expect(await undoneAt(cash)).toBe(false);

    await signedIn(() => db.query('select delete_money_collection($1, $2)', [club, cash]));

    expect(await undoneAt(cash)).toBe(true);
    expect(await undoneAt(terminal)).toBe(false);
  });

  it('leaves a mark of another kind with the same request id alone', async () => {
    const request = newId();
    await signedIn(() => db.query('select collect_money($1, $2, $3, $4::jsonb, null)', [club, request, '2024-08-01', '{"cash":100000}']));
    await db.query(
      `insert into public.owner_money_handovers (club_id, business_date, side, payment_method, amount, action, request_id, created_by)
       values ($1, '2024-08-01', 'game_club', 'cash', 100000, 'withdrawn', $2, $3)`,
      [club, request, owner],
    );
    await signedIn(() => db.query('select delete_money_collection($1, $2)', [club, request]));
    expect(await undoneAt(request)).toBe(false);
  });
});
