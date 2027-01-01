import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 276 on the full replayed schema: only bar money, in cash, buys bar
 * items. Every statement runs as the API runs it: role authenticated, with the
 * person's claim.
 */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000276';
const cola = '40000000-0000-0000-0000-000000000276';
const counted = '40000000-0000-0000-0000-000000000277';
const employee = '60000000-0000-0000-0000-000000000276';
const note = 'Bar money test entry';
const refused = { code: '23514', hint: 'bar_money_only' };
let db: PGlite;
let day = '';
let nextId = 1;
const newId = () => `27600000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

const as = <T>(user: string, sql: string, params: unknown[] = []) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]);
  await tx.exec('set local role authenticated');
  return (await tx.query<T>(sql, params)).rows;
});
/** With the person's claim but every table right, as a security definer function writes. */
const asDefiner = (user: string, sql: string, params: unknown[]) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]);
  await tx.query(sql, params);
});

interface ExpenseMoney { category?: string; method?: string; source?: string; collected?: boolean; reserve?: boolean }
const INSERT_EXPENSE = `insert into public.expenses (id, club_id, date, category, amount, payment_method, payment_source, paid_from_collected, paid_from_reserve, comment, created_by)
  values ($1, $2, $3, $4, 1000, $5, $6, $7, $8, $9, $10) returning id`;
const expenseRow = (user: string, { category = 'hotdog', method = 'cash', source = 'bar', collected = false, reserve = false }: ExpenseMoney) =>
  [newId(), club, day, category, method, source, collected, reserve, note, user];
const expense = (user: string, money: ExpenseMoney) => as<{ id: string }>(user, INSERT_EXPENSE, expenseRow(user, money));

/** Every way a bar purchase is saved. */
const PURCHASES: [string, (user: string, method: string) => Promise<unknown>][] = [
  ['with a request id', (user, method) => as(user, `select public.record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => $3, p_product_id => $4,
    p_quantity => 1, p_cost_price => 1000, p_payment_method => $5)`, [newId(), club, day, cola, method])],
  ['without a request id', (user, method) => as(user, `select public.record_stock_purchase(p_club_id => $1, p_date => $2, p_product_id => $3,
    p_quantity => 1, p_cost_price => 1000, p_payment_method => $4)`, [club, day, cola, method])],
  ['as a delivery', (user, method) => as(user, 'select public.record_stock_purchases($1, $2, $3, $4::jsonb, $5, $6, false)',
    [newId(), club, day, JSON.stringify([{ product_id: cola, quantity: 1, cost_price: 1000 }]), method, note])],
];
const stock = async () => (await db.query(`select (select count(*)::int from public.stock_purchases) as purchases,
  (select current_stock from public.products where id = '${cola}') as stock`)).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test');
    insert into public.clubs (id, name, enabled_payment_methods) values ('${club}','Bar',array['cash','terminal','card']);
    delete from public.club_memberships where club_id = '${club}';
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${admin}','admin',array['expenses','collection','salaries','stock_purchase']);
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',10000,1000,0), ('${counted}','${club}','Chips',1,0,0);
    insert into public.salary_employees (id, club_id, name, job_title, joined_on, created_by) values ('${employee}','${club}','Ali','Admin','2026-12-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by)
      values ('${club}','${employee}','2026-12-01','daily',3000000,0,true,'${owner}');
    grant select, insert on public.expenses to authenticated;`);
  day = (await db.query<{ d: string }>('select public.club_business_date($1)::text as d', [club])).rows[0].d;
  await db.exec(`
    insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ('${club}','${day}',1000000,1000000,1000000,0,'${owner}');
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit)
      values ('${club}','${day}','${counted}',1000000,0,0,1000000,1,0,1000000,0,1000000);`);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('only bar money buys bar items (276)', () => {
  it.each(PURCHASES)('takes a purchase %s in cash only, from the owner too', async (_name, buy) => {
    const before = await stock();
    for (const method of ['terminal', 'card']) {
      for (const user of [owner, admin]) await expect(buy(user, method)).rejects.toMatchObject(refused);
    }
    expect(await stock()).toEqual(before);
    for (const user of [owner, admin]) await buy(user, 'cash');
    expect(await stock()).not.toEqual(before);
  });

  it('refuses hot dogs from Game Club money, in the till or collected, and takes them from bar money and the reserve', async () => {
    for (const user of [owner, admin]) {
      await expect(expense(user, { source: 'game_club' })).rejects.toMatchObject(refused);
      await expect(expense(user, { source: 'game_club', collected: true })).rejects.toMatchObject(refused);
      await expense(user, {});
    }
    // The reserve is empty here: its own check answers, not this rule.
    await expect(expense(owner, { source: 'game_club', reserve: true })).rejects.toMatchObject({ hint: 'reserve_insufficient' });
  });

  it('takes a bar expense in cash only, and leaves Game Club expenses and salaries alone', async () => {
    for (const category of ['food_drinks', 'hotdog', 'cleaning']) {
      await expect(expense(owner, { category, method: 'terminal' })).rejects.toMatchObject(refused);
      await expense(owner, { category });
    }
    await expense(owner, { category: 'food_drinks', method: 'terminal', source: 'game_club' });
    await as(owner, `select * from public.record_salary_entry_with_status($1, $2, $3, $4, 'payment', 1000, $5, 'terminal', 'bar')`,
      [club, employee, newId(), day, note]);
  });

  it('leaves past rows as they are, and checks a change of where the money came from', async () => {
    const purchase = newId();
    // Saved before the rule: written here without a user.
    await db.query(`insert into public.stock_purchases (id, club_id, date, product_id, quantity, cost_price, payment_method, created_by) values ($1, $2, $3, $4, 1, 1000, 'terminal', $5)`,
      [purchase, club, day, cola, owner]);
    const old = expenseRow(owner, { source: 'game_club' });
    await db.query(INSERT_EXPENSE, old);
    await as(admin, `update public.expenses set telegram_chat_id = '-1', telegram_message_id = 7 where id = $1`, [old[0]]);
    await asDefiner(owner, 'update public.expenses set payment_method = payment_method, category = category where id = $1', [old[0]]);
    await asDefiner(owner, `update public.expenses set category = 'food_drinks' where id = $1`, [old[0]]);
    await expect(asDefiner(owner, `update public.expenses set category = 'hotdog' where id = $1`, [old[0]])).rejects.toMatchObject(refused);
    await asDefiner(owner, `update public.stock_purchases set payment_method = 'terminal', comment = 'same' where id = $1`, [purchase]);
    await asDefiner(owner, `update public.stock_purchases set payment_method = 'cash' where id = $1`, [purchase]);
    await expect(asDefiner(owner, `update public.stock_purchases set payment_method = 'card' where id = $1`, [purchase])).rejects.toMatchObject(refused);
  });

  it('may run again, and opens nothing to the API roles', async () => {
    await db.exec(`begin; ${readMigration('276_bar_items_bar_money_only.sql')} commit;`);
    await expect(expense(owner, { source: 'game_club' })).rejects.toMatchObject(refused);
    expect((await db.query(`select role, f from unnest(array['anon', 'authenticated']) role, unnest(array['guard_bar_purchase_money()', 'guard_bar_expense_money()']) f
      where has_function_privilege(role, 'public.' || f, 'execute')`)).rows).toEqual([]);
  });
});
