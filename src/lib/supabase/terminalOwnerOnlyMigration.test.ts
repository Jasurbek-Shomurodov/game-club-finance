import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 262 on the full replayed schema (docs/plans/terminal-owner-only.md):
 * only an owner of the club spends Terminal money. Every statement runs as the
 * API runs it: role authenticated, with the person's claim.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
/** Owns another club and is an admin here. */
const otherOwner = '00000000-0000-0000-0000-000000000003';
/** Owns another club and is nobody here. */
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000262';
const otherClub = '10000000-0000-0000-0000-000000000263';
const cola = '40000000-0000-0000-0000-000000000262';
const counted = '40000000-0000-0000-0000-000000000263';
const employee = '60000000-0000-0000-0000-000000000262';
const note = 'Terminal money test entry';
const refused = { code: '42501', hint: 'terminal_owner_only', message: 'Only a club owner can spend Terminal money.' };
let db: PGlite;
let day = '';
let nextId = 1;
const newId = () => `26200000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

const as = <T>(user: string, sql: string, params: unknown[] = []) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]);
  await tx.exec('set local role authenticated');
  return (await tx.query<T>(sql, params)).rows;
});

const expense = (user: string, method: string, { source = 'game_club', collected = false } = {}) => as<{ id: string }>(user,
  `insert into public.expenses (id, club_id, date, category, amount, payment_method, payment_source, paid_from_collected, comment, created_by)
   values ($1, $2, $3, 'cleaning', 1000, $4, $5, $6, $7, $8) returning id`, [newId(), club, day, method, source, collected, note, user]);
const salary = (kind: string) => (user: string, method: string) => {
  const args = [club, employee, newId(), day, 1000, note, method];
  if (kind === 'payment') return as(user, `select * from public.record_salary_entry_with_status($1, $2, $3, $4, 'payment', $5, $6, $7, 'game_club')`, args);
  return as(user, `select * from public.${kind === 'advance' ? 'record_salary_advance_with_status' : 'record_employee_loan_with_status'}($1, $2, $3, $4, $5, $6, $7, 'game_club')`, args);
};
const exchange = (user: string, from: string, to: string) => as(user, 'select * from public.record_money_exchange($1, $2, $3, $4, $5, $6, $7, $8)',
  [newId(), club, day, from, to, from === 'usd' ? 1 : 12_000, from === 'usd' || to === 'usd' ? 12_000 : null, note]);

/** Every way money leaves by a method, as (who, method). */
const SPENDING: [string, (user: string, method: string) => Promise<unknown>][] = [
  ['an expense from the till', (user, method) => expense(user, method)],
  ['an expense from collected money', (user, method) => expense(user, method, { collected: true })],
  ['a bar expense', (user, method) => expense(user, method, { source: 'bar' })],
  ['a salary payment', salary('payment')],
  ['a salary advance', salary('advance')],
  ['an employee loan', salary('loan')],
  ['a salary payment from collected money', (user, method) => as(user,
    `select * from public.record_salary_payment_paid_from_with_status($1, $2, $3, $4, 'payment', 1000, $5, $6, 'game_club', 'collected')`, [club, employee, newId(), day, note, method])],
  ['a purchase with a request id', (user, method) => as(user, `select public.record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
    p_quantity => 1, p_cost_price => 1000, p_payment_method => $5)`, [newId(), club, day, cola, method])],
  ['a purchase without a request id', (user, method) => as(user, `select public.record_stock_purchase(p_club_id => $1, p_date => $2, p_product_id => $3,
    p_quantity => 1, p_cost_price => 1000, p_payment_method => $4)`, [club, day, cola, method])],
  ['a delivery saved together', (user, method) => as(user, 'select public.record_stock_purchases($1, $2, $3, $4::jsonb, $5, $6, false)',
    [newId(), club, day, JSON.stringify([{ product_id: cola, quantity: 1, cost_price: 1000 }]), method, note])],
  ['an exchange into another method', (user, method) => exchange(user, method, 'card')],
  ['an exchange into dollars', (user, method) => exchange(user, method, 'usd')],
];

const counts = async () => (await db.query(`select
  (select count(*)::int from public.expenses) as expenses, (select count(*)::int from public.salary_entries) as salaries,
  (select count(*)::int from public.stock_purchases) as purchases, (select count(*)::int from public.money_exchanges) as exchanges,
  (select current_stock from public.products where id = '${cola}') as stock`)).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase();
  const features = `array['expenses','collection','salaries','stock_purchase']`;
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${otherOwner}','b@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${admin}','admin',${features}), ('${club}','${otherOwner}','admin',${features}),
      ('${otherClub}','${otherOwner}','owner',null), ('${otherClub}','${stranger}','owner',null);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',10000,1000,0), ('${counted}','${club}','Chips',1,0,0);
    insert into public.salary_employees (id, club_id, name, job_title, joined_on, created_by) values ('${employee}','${club}','Ali','Admin','2026-12-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by)
      values ('${club}','${employee}','2026-12-01','daily',3000000,0,true,'${owner}');
    -- Supabase grants its API role the tables; RLS and the column grants of 083 decide.
    grant select, insert on public.expenses to authenticated;`);
  day = (await db.query<{ d: string }>('select public.club_business_date($1)::text as d', [club])).rows[0].d;
  await db.exec(`
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','${day}',1000000,1000000,0,0,'${owner}');
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${club}','${day}','${counted}',1000000,0,0,1000000,1,0,1000000,0,1000000);`);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('only the owner spends Terminal money (262)', () => {
  it('lets an admin collect Terminal money: it is still the owner\'s to spend', async () => {
    await as(admin, 'select public.collect_money($1, $2, $3, $4::jsonb, null)', [club, newId(), day, JSON.stringify({ cash: 100_000, terminal: 100_000 })]);
    expect((await db.query(`select payment_method, amount::int as amount from public.money_collections where club_id = $1 order by 1`, [club])).rows)
      .toEqual([{ payment_method: 'cash', amount: 100_000 }, { payment_method: 'terminal', amount: 100_000 }]);
  });

  it.each(SPENDING)('refuses %s by Terminal from an admin, saving nothing, and takes it from the owner and in cash', async (_name, spend) => {
    const before = await counts();
    for (const user of [admin, otherOwner]) await expect(spend(user, 'terminal')).rejects.toMatchObject(refused);
    expect(await counts()).toEqual(before);
    await spend(admin, 'cash');
    await spend(owner, 'terminal');
    expect(await counts()).not.toEqual(before);
  });

  it('refuses an owner of another club who is not a member here', async () => {
    await expect(expense(stranger, 'terminal')).rejects.toMatchObject(refused);
    const before = await counts();
    for (const [, spend] of SPENDING) await expect(spend(stranger, 'terminal')).rejects.toMatchObject({ code: '42501' });
    expect(await counts()).toEqual(before);
  });

  it('lets an admin exchange into Terminal, from cash and from dollars', async () => {
    await exchange(admin, 'cash', 'terminal');
    await exchange(admin, 'usd', 'terminal');
  });

  it('passes a write with no user, and an update that leaves the method as it was', async () => {
    await db.query(`insert into public.expenses (club_id, date, category, amount, payment_method, payment_source, comment, created_by)
      values ($1, $2, 'cleaning', 1000, 'terminal', 'game_club', $3, $4)`, [club, day, note, owner]);
    const [saved] = await expense(owner, 'terminal');
    // The announcement of an expense is saved by whoever sent it.
    await as(admin, `update public.expenses set telegram_chat_id = '-1', telegram_message_id = 7 where id = $1`, [saved.id]);
    expect((await db.query('select telegram_chat_id, telegram_message_id::int as message from public.expenses where id = $1', [saved.id])).rows)
      .toEqual([{ telegram_chat_id: '-1', message: 7 }]);
  });

  it('checks an update that turns the method into Terminal, whatever function made it', async () => {
    const [saved] = await expense(admin, 'cash');
    const setMethod = (user: string, method: string) => db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]);
      await tx.query('update public.expenses set payment_method = $2 where id = $1', [saved.id, method]);
    });
    await expect(setMethod(admin, 'terminal')).rejects.toMatchObject(refused);
    await setMethod(owner, 'terminal');
    await setMethod(admin, 'terminal');
  });

  it('may run again, and opens nothing to the API roles', async () => {
    await db.exec(`begin; ${readMigration('262_terminal_owner_only.sql')} commit;`);
    await expect(expense(admin, 'terminal')).rejects.toMatchObject(refused);
    expect((await db.query(`select role from unnest(array['anon', 'authenticated']) role where has_function_privilege(role, 'public.guard_terminal_spending()', 'execute')`)).rows).toEqual([]);
  });
});
