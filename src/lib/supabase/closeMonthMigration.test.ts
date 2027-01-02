import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 278 on the full replayed schema (docs/plans/close-month.md, slice 2): a month an owner
 * closed cannot be changed by anyone, through any table, function or trigger that makes its result;
 * moving its money still works. Every test starts from the same books, December 2026 closed,
 * November 2026 and January 2027 open.
 */

const MIGRATION = '278_close_month.sql';
const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const stranger = '00000000-0000-0000-0000-000000000004';
const club = '10000000-0000-0000-0000-000000000278';
const otherClub = '10000000-0000-0000-0000-000000000279';
const izzat = '20000000-0000-0000-0000-000000000278';
const cola = '40000000-0000-0000-0000-000000000278';
const tea = '40000000-0000-0000-0000-000000000279';
const [NOVEMBER, DECEMBER, JANUARY] = ['2026-11-20', '2026-12-20', '2027-01-01'];
const CHAT = -100500000000;
const note = 'Repaired the broken chairs';
const id = (n: number) => `27800000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const REFUSED = { code: '55000', hint: 'month_closed' };
let db: PGlite;

const signOut = () => db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`);
/** Undone to the savepoint when refused, sign-in included, so the test's own transaction goes on. An empty user is the service role or, with no role, the database's own. */
async function attempt<T>(user: string, role: string | null, work: () => Promise<T>): Promise<T> {
  await db.exec(`savepoint attempt; select set_config('request.jwt.claim.sub','${user}',false); ${role ? `set role ${role};` : ''}`);
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await db.exec('rollback to savepoint attempt');
    throw error;
  }
  await signOut();
  return result;
}
/** As the database's superuser, without a user: nobody has more rights. */
const sql = (text: string, values: unknown[] = []) => attempt('', null, () => db.query<Record<string, unknown>>(text, values));
const rpc = (name: string, args: unknown[], user = owner) => attempt(user, 'authenticated', () => db.query<Record<string, unknown>>(
  `select * from public.${name}(${args.map((_, index) => `$${index + 1}`).join(', ')})`, args));
const close = (month = '2026-12-01', user = owner) => rpc('close_month', [club, month], user).then(({ rows }) => rows[0].close_month);
const reopen = (month = '2026-12-01', user = owner) => rpc('reopen_month', [club, month], user).then(({ rows }) => rows[0].reopen_month);
const insert = (table: string, row: Record<string, unknown>) => sql(
  `insert into public.${table} (${Object.keys(row).join()}) values (${Object.keys(row).map((_, index) => `$${index + 1}`).join()})`, Object.values(row));
const rowOf = async (table: string, rowId: string) => (await db.query<{ row: Record<string, unknown> }>(`select to_jsonb(t) as row from public.${table} t where id = $1`, [rowId])).rows[0]?.row;
/** Everything December's result is made of. */
const december = async () => (await db.query(`select
  (select jsonb_agg(to_jsonb(t) order by id) from daily_cash_entries t where date between '2026-12-01' and '2026-12-31') as cash,
  (select jsonb_agg(to_jsonb(t) order by id) from expenses t where date between '2026-12-01' and '2026-12-31') as expenses,
  (select jsonb_agg(to_jsonb(t) order by id) from daily_stock_counts t where date between '2026-12-01' and '2026-12-31') as counts,
  (select jsonb_agg(to_jsonb(t) order by id) from salary_entries t where date between '2026-12-01' and '2026-12-31') as salaries,
  (select jsonb_agg(to_jsonb(t) order by id) from money_exchanges t where date between '2026-12-01' and '2026-12-31') as exchanges`)).rows[0];

const stock = (rowId: string, date: string, product: string, previous: number, sold: number, missing: number) => ({
  id: rowId, club_id: club, date, product_id: product, previous_stock: previous, added_today: 0, closing_stock: previous - sold - missing, sold_quantity: sold,
  adjustment_quantity: -missing, adjustment_reason: missing ? 'shortage' : null, sale_price: 12_000, cost_price: 7_000,
  bar_income: sold * 12_000, bar_cost: (sold + missing) * 7_000, bar_profit: sold * 12_000 - (sold + missing) * 7_000, writeoff_cost: missing * 7_000,
});

/** One valid row per locked table, for a date. `n` keeps the ids apart. */
const ROWS: Record<string, (n: number, date: string) => Record<string, unknown>> = {
  daily_cash_entries: (n, date) => ({ id: id(n), club_id: club, date, cash_income: 1000, terminal_income: 0, card_income: 0, playstation_income: 0, created_by: owner }),
  expenses: (n, date) => ({ id: id(n), club_id: club, date, amount: 1000, category: 'repair', payment_method: 'cash', payment_source: 'game_club', comment: note, created_by: owner }),
  new_debts: (n, date) => ({ id: id(n), club_id: club, date, person_name: 'Ali', amount: 5000, paid_amount: 0, remaining_amount: 5000, status: 'unpaid', comment: note, created_by: owner }),
  debt_payments: (n, date) => ({ id: id(n), club_id: club, date, debt_id: id(301), amount: 100, payment_method: 'cash', comment: note, created_by: owner }),
  money_exchanges: (n, date) => ({ id: id(n), club_id: club, date, from_method: 'cash', to_method: 'terminal', from_amount: 1000, to_amount: 1000, comment: note, created_by: owner }),
  cash_shortages: (n, date) => ({ id: id(n), club_id: club, date, payment_source: 'game_club', payment_method: 'cash', amount: 1000, reason: 'unknown', employee_id: izzat, comment: note, created_by: owner }),
  salary_entries: (n, date) => ({ id: id(n), club_id: club, date, employee_id: izzat, kind: 'bonus', amount: 1000, comment: 'Good work', created_by: owner }),
  stock_purchases: (n, date) => ({ id: id(n), club_id: club, date, product_id: tea, quantity: 1, cost_price: 2000, payment_method: 'cash', created_by: owner }),
  daily_stock_counts: (n, date) => stock(id(n), date, tea, 0, 0, 0),
};
const TABLES = Object.keys(ROWS);
/** The seeded row of each table: December (101...), January (201...). */
const seeded = (table: string, date: string) => id((date === DECEMBER ? 100 : 200) + TABLES.indexOf(table) + 1);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    alter role service_role bypassrls;
    grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    revoke insert, update, delete on public.month_closes from authenticated, service_role;
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${viewer}','v@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name, stock_entry_mode) values ('${club}','Club','sold'), ('${otherClub}','Other','sold');
    update public.clubs set enabled_payment_methods = array['cash','terminal'];
    insert into public.club_memberships (club_id, user_id, role, feature_access) values
      ('${club}','${owner}','owner',null), ('${club}','${admin}','admin',null), ('${club}','${viewer}','viewer',null), ('${otherClub}','${stranger}','owner',null);
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values ('${izzat}','${club}','Izzat','2026-01-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values ('${club}','${izzat}','2026-01-01','daily',100,0,true,'${owner}');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values ('${cola}','${club}','Cola',12000,7000,0), ('${tea}','${club}','Tea',5000,2000,0);
  `);
  await db.exec('begin');
  // Money of every month in the tills.
  for (const [n, date] of [[1, '2026-11-01'], [2, '2026-12-01'], [3, '2027-01-02']] as const) {
    await insert('daily_cash_entries', { ...ROWS.daily_cash_entries(n, date), cash_income: 10_000_000, terminal_income: 5_000_000 });
  }
  // Cola sells on a day of each month; 4 are missing on 20 December and 2 on 1 January. The bar's money comes from it.
  for (const row of [stock(id(11), NOVEMBER, cola, 500, 10, 0), stock(id(12), '2026-12-05', cola, 490, 200, 0), stock(id(13), DECEMBER, cola, 290, 10, 4), stock(id(14), JANUARY, cola, 276, 10, 2)]) {
    await insert('daily_stock_counts', row);
  }
  await insert('new_debts', ROWS.new_debts(301, DECEMBER));
  for (const date of [DECEMBER, JANUARY]) {
    for (const table of TABLES) await insert(table, { ...ROWS[table](0, date), id: seeded(table, date) });
  }
  await rpc('record_salary_entry_with_status', [club, izzat, id(401), DECEMBER, 'payment', 50_000, 'paid', 'cash', 'game_club']);
  await rpc('record_employee_loan_with_status', [club, izzat, id(402), DECEMBER, 30_000, 'loan', 'cash', 'game_club']);
  await rpc('record_money_exchange', [id(403), club, DECEMBER, 'cash', 'terminal', 10_000, null, note]);
  await rpc('record_cash_shortage', [club, id(404), DECEMBER, 'game_club', 'cash', 20_000, 'unknown', izzat, note, 0, null]);
  await rpc('record_stock_purchase', [id(405), club, JANUARY, tea, 1, 2000, null, 'cash', null]).catch(() => undefined);
  // A charge made before the close: 1 of the 4 missing on 20 December.
  await rpc('charge_stock_shortage', [club, id(406), 'sale', JSON.stringify([{ date: DECEMBER, product_id: cola, units: 1 }]), JSON.stringify([{ employee_id: izzat, amount: 12_000 }]), '']);
  await db.exec('commit');
}, 120_000);

beforeEach(async () => {
  await db.exec('begin');
  return async () => { await db.exec('rollback'); };
});
afterAll(async () => { await db?.close(); });

describe('closing and reopening', () => {
  it('closes no month by itself, and runs again without changing anything', async () => {
    expect((await sql('select * from month_closes')).rows).toEqual([]);
    const objects = async () => (await sql(`select (select jsonb_agg(pg_get_triggerdef(oid) order by tgrelid, tgname) from pg_trigger where not tgisinternal) as triggers,
      (select jsonb_agg(polname || pg_get_expr(polqual, polrelid) order by polrelid, polname) from pg_policy) as policies`)).rows;
    const before = await objects();
    await close();
    await db.exec(readMigration(MIGRATION));
    expect(await objects()).toEqual(before);
    expect((await sql('select month::text from month_closes')).rows).toEqual([{ month: '2026-12-01' }]);
  });

  it('is the owner\'s, once, and is in the history', async () => {
    expect(await close()).toBe(true);
    expect(await close()).toBe(false);
    expect((await sql('select club_id, month::text, closed_by from month_closes')).rows).toEqual([{ club_id: club, month: '2026-12-01', closed_by: owner }]);
    expect(await reopen()).toBe(true);
    expect(await reopen()).toBe(false);
    expect((await sql('select * from month_closes')).rows).toEqual([]);
    expect((await sql(`select row_id, action, changed_by from entry_audit_logs where table_name = 'month_closes' order by id`)).rows).toEqual([
      { row_id: '2026-12-01', action: 'insert', changed_by: owner }, { row_id: '2026-12-01', action: 'delete', changed_by: owner },
    ]);
  });

  it.each([['an admin', admin], ['a viewer', viewer], ['an owner of another club', stranger]])('is refused to %s', async (_who, user) => {
    await expect(close('2026-12-01', user)).rejects.toMatchObject({ code: '42501' });
    await close();
    await expect(reopen('2026-12-01', user)).rejects.toMatchObject({ code: '42501' });
    expect((await sql('select * from month_closes')).rows).toHaveLength(1);
  });

  it('is refused signed out, and to the service role', async () => {
    for (const role of ['anon', 'service_role']) {
      for (const name of ['close_month', 'reopen_month']) {
        await expect(attempt('', role, () => db.query(`select public.${name}($1,$2)`, [club, '2026-12-01']))).rejects.toMatchObject({ code: '42501' });
      }
    }
  });

  it('takes only a month that is over on the club\'s business date', async () => {
    const current = String((await sql(`select to_char(club_business_date($1), 'YYYY-MM') || '-01' as month`, [club])).rows[0].month);
    await expect(close(current)).rejects.toMatchObject({ code: '22007', hint: 'month_not_finished' });
    await expect(close('2099-01-01')).rejects.toMatchObject({ code: '22007', hint: 'month_not_finished' });
    await expect(close('2026-12-02')).rejects.toMatchObject({ code: '22007' });
    await expect(rpc('close_month', [club, null])).rejects.toMatchObject({ code: '22007' });
  });

  it('is read by the club\'s members only, and written by nobody', async () => {
    await close();
    const read = (user: string) => attempt(user, 'authenticated', () => db.query('select month from public.month_closes')).then(({ rows }) => rows.length);
    expect(await read(owner)).toBe(1);
    expect(await read(admin)).toBe(1);
    expect(await read(viewer)).toBe(1);
    expect(await read(stranger)).toBe(0);
    for (const [user, role] of [[owner, 'authenticated'], ['', 'service_role']] as const) {
      await expect(attempt(user, role, () => db.query(`insert into public.month_closes (club_id, month, closed_by) values ($1,'2026-11-01',$2)`, [club, owner]))).rejects.toMatchObject({ code: '42501' });
      await expect(attempt(user, role, () => db.query('delete from public.month_closes'))).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('and a write lock each other out: writes share the club\'s lock, a close takes it alone, and the check looks after it waited', async () => {
    const locks = async () => (await db.query<{ mode: string }>(`select mode from pg_locks where locktype = 'advisory' and granted
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended('month_close:' || $1, 0)`, [club])).rows.map(({ mode }) => mode);
    expect(await locks()).toEqual([]);
    await insert('expenses', ROWS.expenses(501, JANUARY));
    expect(await locks()).toEqual(['ShareLock']);
    await close();
    expect((await locks()).sort()).toEqual(['ExclusiveLock', 'ShareLock']);
    // A stable function would look with the snapshot of the statement that waited, and miss the close.
    expect((await sql(`select provolatile from pg_proc where proname = 'assert_month_open'`)).rows).toEqual([{ provolatile: 'v' }]);
  });
});

describe.each(TABLES)('%s of a closed month', (table) => {
  const change = { new_debts: { person_name: 'Vali' }, daily_cash_entries: { cash_income: 2000 }, daily_stock_counts: { closing_stock: 1, previous_stock: 1 }, stock_purchases: { quantity: 2 }, money_exchanges: { from_amount: 2000 } }[table] ?? { amount: 2000 };
  const update = (rowId: string, columns: Record<string, unknown>) => sql(
    `update public.${table} set ${Object.keys(columns).map((column, index) => `${column} = $${index + 2}`).join()} where id = $1`, [rowId, ...Object.values(columns)]);

  it('is not added to, changed, deleted or moved out, and nothing is moved in', async () => {
    await close();
    const before = [await rowOf(table, seeded(table, DECEMBER)), await rowOf(table, seeded(table, JANUARY))];
    await expect(insert(table, ROWS[table](601, '2026-12-21'))).rejects.toMatchObject(REFUSED);
    await expect(update(seeded(table, DECEMBER), change)).rejects.toMatchObject(REFUSED);
    await expect(update(seeded(table, DECEMBER), { date: '2027-01-02' })).rejects.toMatchObject(REFUSED);
    await expect(update(seeded(table, JANUARY), { date: '2026-12-31' })).rejects.toMatchObject(REFUSED);
    await expect(sql(`delete from public.${table} where id = $1`, [seeded(table, DECEMBER)])).rejects.toMatchObject(REFUSED);
    expect([await rowOf(table, seeded(table, DECEMBER)), await rowOf(table, seeded(table, JANUARY))]).toEqual(before);
  });

  it('takes bookkeeping, and everything again once reopened', async () => {
    await close();
    const columns = Object.keys((await rowOf(table, seeded(table, DECEMBER)))!);
    if (columns.includes('updated_at')) await update(seeded(table, DECEMBER), { updated_at: '2027-01-02T10:00:00Z' });
    if (columns.includes('telegram_message_id')) await update(seeded(table, DECEMBER), { telegram_chat_id: '-1', telegram_message_id: 77 });
    await reopen();
    await insert(table, ROWS[table](602, '2026-12-21'));
  });

  it('leaves other months and other clubs alone', async () => {
    await close();
    await insert('new_debts', ROWS.new_debts(302, '2026-11-20'));
    await insert(table, { ...ROWS[table](603, '2026-11-21'), ...(table === 'debt_payments' ? { debt_id: id(302) } : {}) });
    await insert(table, ROWS[table](604, '2027-01-02')).catch((error: { code: string }) => { if (error.code !== '23505') throw error; });
    if (table !== 'debt_payments' && table !== 'cash_shortages' && table !== 'salary_entries' && !table.includes('stock')) {
      await insert(table, { ...ROWS[table](605, DECEMBER), club_id: otherClub });
    }
  });
});

describe('every way to write a closed month', () => {
  it.each<[string, string, unknown[]]>([
    ['a shortage', 'record_cash_shortage', [club, id(701), DECEMBER, 'game_club', 'cash', 1000, 'unknown', null, note, 0, null]],
    ['taking a shortage from salary', 'recover_cash_shortage', [club, id(404), id(702), 5000]],
    ['deleting a shortage', 'delete_cash_shortage', [club, id(404)]],
    ['a salary payment', 'record_salary_entry_with_status', [club, izzat, id(703), DECEMBER, 'payment', 1000, 'paid', 'cash', 'game_club']],
    ['a bonus', 'record_salary_entry', [club, izzat, id(704), DECEMBER, 'bonus', 1000, 'well done']],
    ['an advance', 'record_salary_advance_with_status', [club, izzat, id(705), DECEMBER, 1000, 'advance', 'cash', 'game_club']],
    ['a loan', 'record_employee_loan_with_status', [club, izzat, id(706), DECEMBER, 1000, 'loan', 'cash', 'game_club']],
    ['a loan repayment', 'record_employee_loan_repayment_with_status', [club, izzat, id(707), '2026-12-25', 1000, 'repaid', 'salary']],
    ['a payment from the reserve', 'record_salary_payment_paid_from_with_status', [club, izzat, id(708), DECEMBER, 'payment', 1000, 'paid', 'cash', 'game_club', 'reserve']],
    ['a payment from collected money', 'record_salary_payment_paid_from_with_status', [club, izzat, id(709), DECEMBER, 'payment', 1000, 'paid', 'cash', 'game_club', 'collected']],
    ['deleting a salary payment', 'delete_salary_record', [club, id(401), 'entry', 'wrong person']],
    ['moving an expense out', 'update_expense_date', [club, seeded('expenses', DECEMBER), JANUARY]],
    ['moving an expense in', 'update_expense_date', [club, seeded('expenses', JANUARY), DECEMBER]],
    ['an expense\'s category', 'update_expense_category', [club, seeded('expenses', DECEMBER), 'cleaning']],
    ['an expense\'s method', 'update_expense_payment_method', [club, seeded('expenses', DECEMBER), 'terminal']],
    ['an exchange', 'record_money_exchange', [id(710), club, DECEMBER, 'cash', 'terminal', 1000, null, note]],
    ['deleting an exchange', 'delete_money_exchange', [club, id(403)]],
    ['a purchase', 'record_stock_purchase', [id(711), club, '2026-12-31', tea, 1, 2000, null, 'cash', null]],
    ['a purchase from collected money', 'record_stock_purchase', [id(712), club, '2026-12-31', tea, 1, 2000, null, 'cash', null, true]],
    ['a delivery', 'record_stock_purchases', [id(713), club, '2026-12-31', JSON.stringify([{ product_id: tea, quantity: 1, cost_price: 2000 }]), 'cash', null, false]],
    ['a stock count', 'save_closing_stock_counts', [club, '2026-12-21', JSON.stringify([{ product_id: cola, closing_stock: 276, sold_quantity: 0 }])]],
    ['a write-off', 'record_stock_write_off', [club, DECEMBER, cola, 'expired', 1, null]],
  ])('%s is refused to the owner, whole', async (_what, name, args) => {
    // The products of a purchase have no count on a later day.
    if (name.startsWith('record_stock_purchase')) await sql('delete from public.daily_stock_counts where product_id = $1', [tea]);
    await close();
    const before = await december();
    await expect(rpc(name, args)).rejects.toMatchObject(REFUSED);
    expect(await december()).toEqual(before);
  });

  it('a salary payment\'s method is refused, with its expense', async () => {
    await close();
    const expense = (await sql('select id from expenses where salary_entry_id = $1', [id(401)])).rows[0].id;
    await expect(rpc('update_salary_payment_method', [club, expense, 'terminal'])).rejects.toMatchObject(REFUSED);
  });

  it('an exchange inside the reserve is refused with its reserve half', async () => {
    await rpc('move_owner_profit_to_reserve', [club, id(720), '2026-12-01', 'game_club', 'cash', 1_000_000, null, DECEMBER]);
    await rpc('exchange_owner_reserve', [club, id(721), id(722), DECEMBER, 'buy', 'cash', 120_000, 12_000, note]);
    await close();
    const halves = async () => (await sql('select (select count(*) from money_exchanges) as exchanges, (select count(*) from owner_reserve_entries) as entries')).rows[0];
    const before = await halves();
    await expect(rpc('exchange_owner_reserve', [club, id(723), id(724), DECEMBER, 'buy', 'cash', 120_000, 12_000, note])).rejects.toMatchObject(REFUSED);
    await expect(rpc('delete_money_exchange', [club, id(721)])).rejects.toMatchObject(REFUSED);
    expect(await halves()).toEqual(before);
  });

  it('an expense is refused from every source', async () => {
    await close();
    for (const source of [{ paid_from_collected: true }, { paid_from_reserve: true }, { payment_method: 'usd', amount: 12_000, usd_amount: 1, usd_rate: 12_000 }, { payment_source: 'bar', category: 'cleaning' }]) {
      await expect(insert('expenses', { ...ROWS.expenses(730, DECEMBER), ...source })).rejects.toMatchObject(REFUSED);
    }
  });

  it('names the month, not the closed day, when both are closed', async () => {
    await rpc('mark_daily_cash_collected', [club, DECEMBER]);
    await close();
    await expect(insert('expenses', ROWS.expenses(731, DECEMBER))).rejects.toMatchObject(REFUSED);
  });
});

describe('what reaches a closed month from another one', () => {
  const charge = (n: number, lines: [string, number][], amount: number) => rpc('charge_stock_shortage', [
    club, id(n), 'sale', JSON.stringify(lines.map(([date, units]) => ({ date, product_id: cola, units }))), JSON.stringify([{ employee_id: izzat, amount }]), '']);

  it('charging an employee for a closed month\'s shortage is refused whole, also beside an open month\'s', async () => {
    await close();
    const counted = async () => (await sql('select (select count(*) from salary_entries) as entries, (select count(*) from stock_shortage_charges) as charges, (select count(*) from stock_shortage_charge_lines) as lines')).rows[0];
    const before = [await counted(), await december()];
    await expect(charge(801, [[DECEMBER, 1]], 12_000)).rejects.toMatchObject(REFUSED);
    // Its debt would be January's, but the line lowers December's bar cost.
    await expect(charge(802, [[DECEMBER, 1], [JANUARY, 1]], 24_000)).rejects.toMatchObject(REFUSED);
    expect([await counted(), await december()]).toEqual(before);
    await charge(803, [[JANUARY, 1]], 12_000);
  });

  it('taking such a charge back is refused, so the cost stays off December', async () => {
    await charge(804, [[DECEMBER, 1], [JANUARY, 1]], 24_000);
    // The charge's credit reaches its stock rows when its transaction ends.
    await db.exec('set constraints all immediate');
    await close();
    const entry = (await sql(`select salary_entry_id as id, entries.date::text from stock_shortage_charges charges join salary_entries entries on entries.id = salary_entry_id where batch_id = $1`, [id(804)])).rows[0];
    expect(entry.date).toBe(JANUARY);
    const before = await december();
    await expect(rpc('delete_salary_record', [club, entry.id, 'entry', 'Wrong person'])).rejects.toMatchObject(REFUSED);
    expect(await december()).toEqual(before);
    expect((await sql('select deleted_at from salary_entries where id = $1', [entry.id])).rows).toEqual([{ deleted_at: null }]);
  });

  it('a charge or a line written on its own is refused too', async () => {
    await close();
    const entry = (await sql('select salary_entry_id as id from stock_shortage_charges where batch_id = $1', [id(406)])).rows[0].id;
    await expect(insert('stock_shortage_charges', { club_id: club, batch_id: id(805), employee_id: izzat, salary_entry_id: entry, basis: 'sale', amount: 1, comment: '', created_by: owner })).rejects.toMatchObject(REFUSED);
    const chargeId = (await sql('select id from stock_shortage_charges where batch_id = $1', [id(406)])).rows[0].id;
    await expect(insert('stock_shortage_charge_lines', { club_id: club, charge_id: chargeId, stock_date: DECEMBER, product_id: cola, units: 1, unit_price: 1, amount: 1 })).rejects.toMatchObject(REFUSED);
  });

  it('a count of an older open month is refused only when it would change the closed month', async () => {
    const save = (closing: number, sold: number) => rpc('save_closing_stock_counts', [club, NOVEMBER, JSON.stringify([{
      product_id: cola, previous_stock: 500, added_today: 0, closing_stock: closing, sold_quantity: sold, adjustment_quantity: 0, adjustment_reason: null, sale_price: 12_000, cost_price: 7_000 }])]);
    await close();
    const before = await december();
    await expect(save(489, 11)).rejects.toMatchObject(REFUSED);
    expect(await december()).toEqual(before);
    // The December row with a charge is worked out again and ends as it was (228).
    await save(490, 10);
    await sql(`update public.clubs set stock_entry_mode = 'closing' where id = $1`, [club]);
    await save(490, 10);
    expect(JSON.stringify(await december()).replace(/"updated_at":"[^"]*"/g, '')).toBe(JSON.stringify(before).replace(/"updated_at":"[^"]*"/g, ''));
  });

  it('a payment in January lowers what a December debt still owes', async () => {
    await close();
    await insert('debt_payments', ROWS.debt_payments(811, '2027-01-02'));
    expect(await rowOf('new_debts', id(301))).toMatchObject({ amount: 5000, paid_amount: 300, remaining_amount: 4700, status: 'partial' });
    await expect(sql('delete from public.new_debts where id = $1', [id(301)])).rejects.toMatchObject(REFUSED);
  });

  it('a debt of an open month is not deleted with a payment of the closed one', async () => {
    await insert('new_debts', ROWS.new_debts(812, '2026-11-21'));
    await insert('debt_payments', { ...ROWS.debt_payments(813, DECEMBER), debt_id: id(812) });
    await close();
    await expect(sql('delete from public.new_debts where id = $1', [id(812)])).rejects.toMatchObject(REFUSED);
  });
});

describe('a link whose target is deleted', () => {
  const [PROMOTION, OTHER_PROMOTION] = [id(851), id(852)];
  const giveaway = id(853);
  /** Rows of December and January with a free unit of a promotion. */
  async function giveaways() {
    for (const promotion of [PROMOTION, OTHER_PROMOTION]) await insert('promotions', { id: promotion, club_id: club, name: 'Free tea', product_id: tea, free_quantity: 1, starts_on: '2026-12-01', created_by: owner });
    for (const [rowId, date] of [[giveaway, '2026-12-22'], [id(854), '2027-01-02']]) {
      await insert('daily_stock_counts', { ...stock(rowId, date, tea, 5, 0, 0), closing_stock: 4, giveaway_quantity: 1, giveaway_cost: 7000, bar_cost: 7000, bar_profit: -7000, promotion_id: PROMOTION });
    }
  }
  const setPromotion = (value: string | null) => sql('update public.daily_stock_counts set promotion_id = $2 where id = $1', [giveaway, value]);

  it('a promotion is deleted after a month that used it was closed, and only the link goes (PROMO-R12)', async () => {
    await giveaways();
    await close();
    const before = await rowOf('daily_stock_counts', giveaway);
    await attempt(owner, 'authenticated', () => db.query('delete from public.promotions where club_id = $1 and id = $2', [club, PROMOTION]));
    expect((await sql('select id from public.promotions')).rows).toEqual([{ id: OTHER_PROMOTION }]);
    expect(await rowOf('daily_stock_counts', giveaway)).toEqual({ ...before, promotion_id: null });
    expect(await rowOf('daily_stock_counts', id(854))).toMatchObject({ promotion_id: null, giveaway_quantity: 1 });
  });

  it('the promotion of a closed month\'s giveaway is not cleared, changed or given by hand, nor cleared with another change', async () => {
    await giveaways();
    await close();
    await expect(setPromotion(null)).rejects.toMatchObject(REFUSED);
    await expect(setPromotion(OTHER_PROMOTION)).rejects.toMatchObject(REFUSED);
    await expect(sql('update public.daily_stock_counts set promotion_id = null, giveaway_quantity = 0, closing_stock = 5, giveaway_cost = 0, bar_cost = 0, bar_profit = 0 where id = $1', [giveaway])).rejects.toMatchObject(REFUSED);
    // Nor once its own is gone.
    await sql('delete from public.promotions where id = $1', [PROMOTION]);
    await expect(setPromotion(OTHER_PROMOTION)).rejects.toMatchObject(REFUSED);
  });

  it('a shortage of an open month is deleted when its deleted fine is of the closed one; the fine keeps everything else', async () => {
    // Joined after the shortage, so the fine is dated in December.
    const kamola = id(861);
    await insert('salary_employees', { id: kamola, club_id: club, name: 'Kamola', joined_on: '2026-12-10', created_by: owner });
    await rpc('record_cash_shortage', [club, id(862), NOVEMBER, 'game_club', 'cash', 20_000, 'unknown', kamola, note, 5000, id(863)]);
    await rpc('delete_salary_record', [club, id(863), 'entry', 'Wrong person']);
    await close();
    const fine = await rowOf('salary_entries', id(863));
    expect(fine).toMatchObject({ date: '2026-12-10', cash_shortage_id: id(862) });
    await expect(sql('update public.salary_entries set cash_shortage_id = null where id = $1', [id(863)])).rejects.toMatchObject(REFUSED);
    await rpc('delete_cash_shortage', [club, id(862)]);
    expect(await rowOf('cash_shortages', id(862))).toBeUndefined();
    expect(await rowOf('salary_entries', id(863))).toEqual({ ...fine, cash_shortage_id: null });
  });

  it('no other foreign key of a locked table changes its rows but those the migration names', async () => {
    const { rows } = await sql(`select conrelid::regclass::text || '.' || (select string_agg(attname, ',' order by attname) from pg_attribute where attrelid = conrelid and attnum = any(conkey) and attname <> 'club_id')
        || ' ' || case confdeltype when 'c' then 'cascade' when 'n' then 'set null' else 'set default' end as key
      from pg_constraint where contype = 'f' and confrelid <> 'public.clubs'::regclass and (confdeltype in ('c', 'n', 'd') or confupdtype <> 'a')
        and conrelid::regclass::text = any($1) order by 1`, [[...TABLES, 'stock_shortage_charges', 'stock_shortage_charge_lines', 'terminal_report_photos']]);
    // A new one here needs a decision of its own.
    expect(rows.map(({ key }) => key)).toEqual([
      'daily_stock_counts.promotion_id set null', 'debt_payments.debt_id cascade', 'expenses.cash_shortage_id cascade',
      'salary_entries.cash_shortage_id set null', 'stock_shortage_charge_lines.charge_id cascade',
    ]);
  });
});

describe('terminal report photos', () => {
  const photo = async (date: string, message: number) => String((await sql(
    `insert into public.terminal_report_photos (club_id, chat_id, message_id, sender_telegram_user_id, business_date, status, card_amount) values ($1,$2,$3,7,$4,'read',90000) returning id`,
    [club, CHAT, message, date])).rows[0].id);
  const answer = (name: string, photoId: string) => attempt('', 'service_role', () => db.query<{ result: string }>(`select public.${name}($1,$2,5,'Presser') as result`, [photoId, CHAT])).then(({ rows }) => rows[0].result);
  const photoOf = async (photoId: string) => (await sql('select status, withdrawn_at from terminal_report_photos where id = $1', [photoId])).rows[0];
  const DAY = '2026-12-22';
  const saveDay = () => attempt(owner, 'authenticated', () => db.query(
    `insert into public.daily_cash_entries (club_id, date, cash_income, created_by, terminal_kind) values ($1,$2,1000,$3,'report')`, [club, DAY, owner]));

  beforeEach(async () => { await sql(`update public.clubs set terminal_reports_from = '2026-12-10' where id = $1`, [club]); });

  it('a late photo does not fill a day closed without one, and waits as it was', async () => {
    await saveDay();
    await rpc('mark_daily_cash_collected', [club, DAY]);
    const photoId = await photo(DAY, 1);
    await close();
    const before = await december();
    await expect(answer('terminal_report_approve_photo', photoId)).rejects.toMatchObject(REFUSED);
    expect(await photoOf(photoId)).toEqual({ status: 'read', withdrawn_at: null });
    expect(await december()).toEqual(before);
    await reopen();
    expect(await answer('terminal_report_approve_photo', photoId)).toBe('approved_filled_closed');
  });

  it('a photo of a day with no entry is not approved either, and an approval is not taken back', async () => {
    await saveDay();
    const approved = await photo(DAY, 2);
    expect(await answer('terminal_report_approve_photo', approved)).toBe('approved_filled');
    const waiting = await photo('2026-12-23', 3);
    await close();
    await expect(answer('terminal_report_approve_photo', waiting)).rejects.toMatchObject(REFUSED);
    await expect(answer('terminal_report_withdraw_photo', approved)).rejects.toMatchObject(REFUSED);
    expect(await photoOf(approved)).toEqual({ status: 'approved', withdrawn_at: null });
    // Denying changes no figure, and a photo of an open month is as before.
    await sql(`update public.terminal_report_photos set status = 'denied', decided_by_telegram_user_id = 5, decided_by_name = 'Presser', decided_at = now() where id = $1`, [waiting]);
    expect(await answer('terminal_report_approve_photo', await photo(JANUARY, 4))).toBe('approved_kept');
  });

  it('an entry is not counted again by a save that names no change', async () => {
    await saveDay();
    const photoId = await photo(DAY, 5);
    // Approved without the day hearing of it.
    await sql(`update public.terminal_report_photos set status = 'approved', decided_by_telegram_user_id = 5, decided_by_name = 'Presser', decided_at = now() where id = $1`, [photoId]);
    await sql(`insert into public.terminal_report_readings (photo_id, club_id, report_number, card_amount, counted) values ($1,$2,7,90000,true)`, [photoId, club]);
    await close();
    await expect(sql('update public.daily_cash_entries set updated_at = now() where club_id = $1 and date = $2', [club, DAY])).rejects.toMatchObject(REFUSED);
  });
});

describe('the money of a closed month still moves', () => {
  it('days close and open, money is collected and given back, and profit is taken, reserved and carried', async () => {
    await close();
    const before = await december();
    await rpc('mark_daily_cash_collected', [club, '2026-12-01']);
    await rpc('collect_day_money', [club, id(901), '2026-12-01', JSON.stringify({ cash: 500_000 }), null]);
    await rpc('collect_money', [club, id(902), '2026-12-31', JSON.stringify({ cash: 400_000 }), null]);
    await rpc('withdraw_owner_money_from_collected', [club, '2026-12-01', 'cash', 100_000, note, '2026-12-31']);
    await rpc('move_collected_to_reserve', [club, id(903), '2026-12-31', 'cash', 100_000, null]);
    await rpc('withdraw_owner_game_club_money_by_method', [club, '2026-12-01', 'cash', 100_000, note]);
    await rpc('move_owner_profit_to_reserve', [club, id(904), '2026-12-01', 'game_club', 'cash', 100_000, null, '2026-12-31']);
    await rpc('return_owner_reserve', [club, id(905), '2026-12-01', 'game_club', 'cash', 50_000, null, '2026-12-31']);
    await rpc('delete_money_collection', [club, id(901)]);
    await rpc('unmark_daily_cash_collected', [club, '2026-12-01']);
    await rpc('carry_owner_profit_to_next_month', [club, '2026-12-01', 'game_club', 'cash', 100_000, note]);
    expect(await december()).toEqual(before);
  });

  it('salary rates, products and recipes change, and December stays', async () => {
    await close();
    const before = await december();
    await rpc('change_salary_term', [club, izzat, 'salary', 200, 'daily', null, null, null, DECEMBER]).catch((error: { hint?: string }) => { if (error.hint === 'month_closed') throw error; });
    await sql('update public.products set sale_price = 15000, cost_price = 9000 where id = $1', [cola]);
    expect(await december()).toEqual(before);
  });

  it('deleting the whole club takes the month with it', async () => {
    await insert('cash_shortages', { ...ROWS.cash_shortages(911, DECEMBER), club_id: otherClub, employee_id: null });
    await rpc('close_month', [otherClub, '2026-12-01'], stranger);
    // A club keeps one owner (074), also while it is deleted: lifted here as maintenance would.
    await db.exec('alter table public.club_memberships disable trigger user');
    await sql('delete from public.clubs where id = $1', [otherClub]);
    expect((await sql('select (select count(*) from month_closes) as months, (select count(*) from cash_shortages where club_id = $1) as shortages', [otherClub])).rows).toEqual([{ months: 0, shortages: 0 }]);
  });
});
