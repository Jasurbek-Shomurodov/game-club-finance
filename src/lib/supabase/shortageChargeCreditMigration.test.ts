import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/**
 * Migration 228 on the full replayed schema: what bar shortages charged to
 * staff bring back lowers the stock row's bar cost (charge_credit), capped at
 * the write-off cost (docs/plans/shortage-charge-bar-cost-credit.md).
 */

const owner = '00000000-0000-0000-0000-000000000001';
const club = '10000000-0000-0000-0000-000000000001';
const izzat = '20000000-0000-0000-0000-000000000080';
const kamola = '20000000-0000-0000-0000-000000000081';
const cola = '40000000-0000-0000-0000-000000000001';
const chips = '40000000-0000-0000-0000-000000000002';
const gum = '40000000-0000-0000-0000-000000000003';
const tea = '40000000-0000-0000-0000-000000000004';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

type Line = { date: string; product_id: string; units: number };
type Share = { employee_id: string; amount: number };
type Amounts = { charge_credit: string; bar_cost: string; bar_profit: string; writeoff_cost: string };

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

const charge = (n: number, basis: string, lines: Line[], shares: Share[]) => asUser(owner, () => db.query<{ salary_entry_id: string }>(
  'select * from charge_stock_shortage($1,$2,$3,$4::jsonb,$5::jsonb,$6)',
  [club, id(n), basis, JSON.stringify(lines), JSON.stringify(shares), ''],
));
const removeEntry = (entryId: string) => asUser(owner, () => db.query('select delete_salary_record($1,$2,$3,$4)', [club, entryId, 'entry', 'Wrong person']));
const amounts = async (date: string, product: string) => Object.fromEntries(Object.entries((await db.query<Amounts>(
  'select charge_credit::text, bar_cost::text, bar_profit::text, writeoff_cost::text from public.daily_stock_counts where club_id = $1 and date = $2 and product_id = $3',
  [club, date, product],
)).rows[0]).map(([key, value]) => [key, Number(value)]));
const credit = async (date: string, product: string) => (await amounts(date, product)).charge_credit;

/** A saved count: 20 opening, 5 sold, the adjustment, the rest counted; bar_cost before any credit, as every writer sends it. */
function stockRow(date: string, product: string, sale: number, cost: number, adjustment: number, reason: string | null) {
  const writeOff = adjustment < 0 && reason && /^(shortage|expired)(:|$)/.test(reason) ? -adjustment : 0;
  const closing = 20 + adjustment - 5;
  return `insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity,
      adjustment_quantity, adjustment_reason, sale_price, cost_price, bar_income, bar_cost, bar_profit, writeoff_cost)
    values ('${club}','${date}','${product}',20,0,${closing},5,${adjustment},${reason === null ? 'null' : `'${reason}'`},
      ${sale},${cost},${5 * sale},${5 * cost + writeOff * cost},${5 * sale - 5 * cost - writeOff * cost},${writeOff * cost});`;
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values
      ('${izzat}','${club}','Izzat','2025-01-01','${owner}'), ('${kamola}','${club}','Kamola','2025-01-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values
      ('${club}','${izzat}','2025-01-01','daily',100,0,true,'${owner}'),
      ('${club}','${kamola}','2025-01-01','daily',100,0,true,'${owner}');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',12000,7000,0), ('${chips}','${club}','Chips',8000,3000,0),
      ('${gum}','${club}','Gum',2000,1000,0), ('${tea}','${club}','Tea',5000,2000,0);
    insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity,
      adjustment_quantity, adjustment_reason, sale_price, cost_price, bar_income, bar_cost, bar_profit, writeoff_cost)
      values ('${club}','2025-11-19','${cola}',20,0,20,0,0,null,12000,7000,0,0,0,0);
    ${stockRow('2025-11-20', cola, 12000, 7000, -10, 'shortage')}
    ${stockRow('2025-11-21', chips, 8000, 3000, -4, 'shortage')}
    ${stockRow('2025-11-22', gum, 2000, 1000, -6, 'shortage')}
    ${stockRow('2025-11-22', tea, 5000, 2000, -2, 'shortage')}
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('charge credit on bar cost (228)', () => {
  let izzatCola = '';

  it('starts every row at no credit, the cost before it', async () => {
    // Cola: 5 sold x 7 000 + 10 written off x 7 000.
    expect(await amounts('2025-11-20', cola)).toEqual({ charge_credit: 0, bar_cost: 105_000, bar_profit: -45_000, writeoff_cost: 70_000 });
  });

  it('takes a committed charge off bar cost, at most the write-off cost', async () => {
    // 4 Cola at the sale price: 48 000 charged, a credit of 48 000 on a 70 000 write-off.
    izzatCola = (await charge(1, 'sale', [{ date: '2025-11-20', product_id: cola, units: 4 }], [{ employee_id: izzat, amount: 48000 }])).rows[0].salary_entry_id;
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 48_000, bar_cost: 57_000, bar_profit: 3_000 });
    // 6 more at the sale price: 72 000 more, but the credit stops at the 70 000 lost.
    await charge(2, 'sale', [{ date: '2025-11-20', product_id: cola, units: 6 }], [{ employee_id: kamola, amount: 72000 }]);
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 70_000, bar_cost: 35_000, bar_profit: 25_000 });
  });

  it('spreads a charge over its rows by value and credits a part of a shortage', async () => {
    // 2 of 4 Chips at cost, shared 5 000 of 6 000: the row gets 5 000.
    await charge(3, 'cost', [{ date: '2025-11-21', product_id: chips, units: 2 }], [{ employee_id: izzat, amount: 5000 }]);
    expect(await amounts('2025-11-21', chips)).toMatchObject({ charge_credit: 5_000, bar_cost: 22_000, bar_profit: 18_000 });
  });

  it('puts the cost back when the charge\'s salary entry is deleted', async () => {
    await removeEntry(izzatCola);
    // Kamola's 72 000 is still above the 70 000 lost.
    expect(await credit('2025-11-20', cola)).toBe(70000);
    const kamolaCola = (await db.query<{ id: string }>(
      'select salary_entry_id as id from public.stock_shortage_charges where batch_id = $1', [id(2)],
    )).rows[0].id;
    await removeEntry(kamolaCola);
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 0, bar_cost: 105_000, bar_profit: -45_000 });
    await charge(4, 'sale', [{ date: '2025-11-20', product_id: cola, units: 3 }], [{ employee_id: izzat, amount: 30000 }]);
    expect(await credit('2025-11-20', cola)).toBe(30000);
  });

  it('works the credit out again on a re-save, and keeps it when a save leaves the amounts alone', async () => {
    // More shortage units: the write-off and its cost grow; the writer sends the cost before the credit.
    await db.query(
      `update public.daily_stock_counts set adjustment_quantity = -12, closing_stock = 3, writeoff_cost = 84000,
         bar_cost = 5 * 7000 + 84000, bar_profit = 60000 - 5 * 7000 - 84000 where club_id = $1 and date = '2025-11-20' and product_id = $2`,
      [club, cola],
    );
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 30_000, bar_cost: 89_000, bar_profit: -29_000 });
    // A purchase deleted on the day (224) and 223's sold-entry branch move only quantities: the net cost stays.
    await db.query(
      `update public.daily_stock_counts set added_today = added_today + 1, closing_stock = closing_stock + 1, updated_at = now()
       where club_id = $1 and date = '2025-11-20' and product_id = $2`, [club, cola],
    );
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 30_000, bar_cost: 89_000 });
    await db.query(
      `update public.daily_stock_counts set added_today = added_today - 1, closing_stock = closing_stock - 1, updated_at = now()
       where club_id = $1 and date = '2025-11-20' and product_id = $2`, [club, cola],
    );
  });

  it('keeps the credit when an earlier day\'s save recalculates the later rows (223, closing mode)', async () => {
    await asUser(owner, () => db.query('select save_closing_stock_counts($1,$2,$3::jsonb)', [
      club, '2025-11-19', JSON.stringify([{ product_id: cola, closing_stock: 20, sold_quantity: 0 }]),
    ]));
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 30_000, bar_cost: 89_000, bar_profit: -29_000 });
  });

  it('refuses a bar cost that is neither before nor after the credit', async () => {
    await expect(db.query(
      `update public.daily_stock_counts set bar_cost = 1, bar_profit = bar_income - 1 where club_id = $1 and date = '2025-11-20' and product_id = $2`,
      [club, cola],
    )).rejects.toThrow(/Saved bar amounts do not match/);
    await expect(db.query(
      `update public.daily_stock_counts set charge_credit = 1 where club_id = $1 and date = '2025-11-20' and product_id = $2`,
      [club, cola],
    ).then(() => credit('2025-11-20', cola))).resolves.toBe(30000);
  });

  it('returns the credit from the dashboard and report snapshots', async () => {
    const dashboard = (await asUser(owner, () => db.query<{ s: { stockRows: { date: string; bar_cost: number; charge_credit: number }[] } }>(
      "select get_dashboard_snapshot($1,'2025-11-01','2025-11-30','2025-10-01','2025-10-31','2025-10-01','2025-10-31') as s", [club],
    ))).rows[0].s;
    expect(dashboard.stockRows.find((row) => row.date === '2025-11-20')).toMatchObject({ bar_cost: 89000, charge_credit: 30000 });
    const report = (await asUser(owner, () => db.query<{ s: { stockTotalRows: { date: string; charge_credit: number }[]; stockCountRows: { date: string; charge_credit: number }[] } }>(
      "select get_finance_report_snapshot($1,'2025-11-01','2025-11-30',array['stock_totals','stock_counts']) as s", [club],
    ))).rows[0].s;
    expect(report.stockTotalRows.find((row) => row.date === '2025-11-21')).toMatchObject({ charge_credit: 5000 });
    expect(report.stockCountRows.find((row) => row.date === '2025-11-20')).toMatchObject({ charge_credit: 30000 });
  });

  it('backfills the rows a charge points at and can run again without changing anything', async () => {
    // A row whose credit was lost (as before 228) gets it back when the migration runs.
    await db.exec(`alter table public.daily_stock_counts disable trigger trg_validate_daily_stock_count_integrity;
      update public.daily_stock_counts set charge_credit = 0, bar_cost = 22000 + 5000, bar_profit = 40000 - 27000
        where club_id = '${club}' and date = '2025-11-21' and product_id = '${chips}';
      alter table public.daily_stock_counts enable trigger trg_validate_daily_stock_count_integrity;`);
    await db.exec(readMigration('228_shortage_charge_bar_cost_credit.sql'));
    expect(await amounts('2025-11-21', chips)).toMatchObject({ charge_credit: 5_000, bar_cost: 22_000, bar_profit: 18_000 });
    expect(await amounts('2025-11-20', cola)).toMatchObject({ charge_credit: 30_000, bar_cost: 89_000 });
    expect(await amounts('2025-11-19', cola)).toMatchObject({ charge_credit: 0 });
  });

  it('gives an archived product\'s cost back when its charge is deleted, past the archive guard (055)', async () => {
    // 6 Gum at cost (6 000), charged whole; the product is archived afterwards.
    const entry = (await charge(5, 'cost', [{ date: '2025-11-22', product_id: gum, units: 6 }], [{ employee_id: izzat, amount: 6000 }])).rows[0].salary_entry_id;
    expect(await credit('2025-11-22', gum)).toBe(6000);
    await db.exec(`update public.products set is_deleted = true where id = '${gum}'`);
    await removeEntry(entry);
    expect(await amounts('2025-11-22', gum)).toMatchObject({ charge_credit: 0, bar_cost: 11_000, bar_profit: -1_000 });
    // Any real change of the archived product's row is still refused.
    await expect(db.query(
      `update public.daily_stock_counts set closing_stock = closing_stock - 1, sold_quantity = sold_quantity + 1,
         bar_income = bar_income + 2000, bar_cost = bar_cost + 1000, bar_profit = bar_profit + 1000
       where club_id = $1 and date = '2025-11-22' and product_id = $2`, [club, gum],
    )).rejects.toThrow(/Archived products cannot receive new stock operations/);
  });

  it('credits a charge on an archived product\'s shortage when it commits', async () => {
    await db.exec(`update public.products set is_deleted = true where id = '${tea}'`);
    await charge(6, 'cost', [{ date: '2025-11-22', product_id: tea, units: 2 }], [{ employee_id: kamola, amount: 4000 }]);
    expect(await amounts('2025-11-22', tea)).toMatchObject({ charge_credit: 4_000, bar_cost: 10_000, bar_profit: 15_000 });
  });

  it('backfills a charge on an archived product without stopping the migration', async () => {
    await db.exec(`alter table public.daily_stock_counts disable trigger trg_validate_daily_stock_count_integrity;
      update public.daily_stock_counts set charge_credit = 0, bar_cost = 14000, bar_profit = 25000 - 14000
        where club_id = '${club}' and date = '2025-11-22' and product_id = '${tea}';
      alter table public.daily_stock_counts enable trigger trg_validate_daily_stock_count_integrity;`);
    await db.exec(readMigration('228_shortage_charge_bar_cost_credit.sql'));
    expect(await amounts('2025-11-22', tea)).toMatchObject({ charge_credit: 4_000, bar_cost: 10_000, bar_profit: 15_000 });
  });

  it('gives a row with nothing written off no credit', async () => {
    expect(await amounts('2025-11-19', cola)).toMatchObject({ charge_credit: 0, writeoff_cost: 0 });
  });

  it('lets no API role work out a credit or re-save a row', async () => {
    for (const fn of ['stock_shortage_charged_money(uuid,date,uuid)', 'resave_stock_row_charge_credit(uuid,date,uuid)']) {
      const { rows } = await db.query<{ allowed: boolean }>(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') as allowed`);
      expect(rows[0].allowed, fn).toBe(false);
    }
  });
});
