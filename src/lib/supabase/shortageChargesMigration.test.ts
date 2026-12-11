import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase, readMigration } from './__tests__/snapshotDatabase';

/** Migration 215 on the full replayed schema: bar shortages charged to employees as a debt. */

const owner = '00000000-0000-0000-0000-000000000001';
const viewer = '00000000-0000-0000-0000-000000000002';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
const izzat = '20000000-0000-0000-0000-000000000080';
const kamola = '20000000-0000-0000-0000-000000000081';
const resting = '20000000-0000-0000-0000-000000000082';
const cola = '40000000-0000-0000-0000-000000000001';
const chips = '40000000-0000-0000-0000-000000000002';
const juice = '40000000-0000-0000-0000-000000000003';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

type Line = { date: string; product_id: string; units: number };
type Share = { employee_id: string; amount: number };
type ChargeRow = { charge_id: string; employee_id: string; salary_entry_id: string; amount: string; created: boolean };

async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

const charge = (n: number, basis: string, lines: Line[], shares: Share[], userId = owner, clubId = club, comment = 'found at the count') => asUser(userId, () => db.query<ChargeRow>(
  'select * from charge_stock_shortage($1,$2,$3,$4::jsonb,$5::jsonb,$6)',
  [clubId, id(n), basis, JSON.stringify(lines), JSON.stringify(shares), comment],
));
const repay = (n: number, who: string, amount: number, date = '2025-11-25') => asUser(owner, () => db.query(
  `select * from record_employee_loan_repayment_with_status($1,$2,$3,$4,$5,'back','salary')`, [club, who, id(n), date, amount],
));
const removeEntry = (entryId: string) => asUser(owner, () => db.query('select delete_salary_record($1,$2,$3,$4)', [club, entryId, 'entry', 'Wrong person']));
const owes = async (who: string) => Number((await db.query<{ left: string }>('select employee_loan_outstanding($1,$2) as left', [club, who])).rows[0].left);
const chargedUnits = async (date: string, product: string) => Number((await db.query<{ units: string }>(
  'select stock_shortage_charged_units($1,$2,$3) as units', [club, date, product],
)).rows[0].units);
const countRows = async (table: string) => Number((await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0].n);

/** A saved count: 20 opening, 5 sold, the adjustment, the rest counted. Amounts follow the integrity trigger (141). */
function stockRow(date: string, product: string, sale: number, cost: number, adjustment: number, reason: string | null) {
  const writeOff = adjustment < 0 && reason && /^(shortage|expired)(:|$)/.test(reason) ? -adjustment : 0;
  const closing = 20 + adjustment - 5;
  return `insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity,
      adjustment_quantity, adjustment_reason, sale_price, cost_price, bar_income, bar_cost, bar_profit, writeoff_cost)
    values ('${club}','${date}','${product}',20,0,${closing},5,${adjustment},${reason === null ? 'null' : `'${reason}'`},
      ${sale},${cost},${5 * sale},${5 * cost + writeOff * cost},${5 * sale - 5 * cost - writeOff * cost},${writeOff * cost});`;
}
/** The same row with another adjustment, sold kept at 5. */
const setAdjustment = (date: string, product: string, cost: number, adjustment: number, reason: string) => {
  const writeOff = /^(shortage|expired)(:|$)/.test(reason) ? -adjustment : 0;
  return db.query(
    `update public.daily_stock_counts set adjustment_quantity = $1, adjustment_reason = $2, closing_stock = $3,
       writeoff_cost = $4, bar_cost = 5 * cost_price + $4, bar_profit = bar_income - 5 * cost_price - $4
     where club_id = $5 and date = $6 and product_id = $7`,
    [adjustment, reason, 20 + adjustment - 5, writeOff * cost, club, date, product],
  );
};

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${viewer}','v@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role) values ('${club}','${owner}','owner'), ('${club}','${viewer}','viewer');
    insert into public.salary_employees (id, club_id, name, joined_on, created_by) values
      ('${izzat}','${club}','Izzat','2025-01-01','${owner}'), ('${kamola}','${club}','Kamola','2025-11-21','${owner}'),
      ('${resting}','${club}','Resting','2025-01-01','${owner}');
    insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by) values
      ('${club}','${izzat}','2025-01-01','daily',100,0,true,'${owner}'),
      ('${club}','${kamola}','2025-11-21','daily',100,0,true,'${owner}'),
      ('${club}','${resting}','2025-01-01','daily',100,0,false,'${owner}');
    insert into public.products (id, club_id, name, sale_price, cost_price, current_stock) values
      ('${cola}','${club}','Cola',12000,7000,0), ('${chips}','${club}','Chips',8000,3000,0), ('${juice}','${club}','Juice',9000,4000,0);
    ${stockRow('2025-11-20', cola, 12000, 7000, -10, 'shortage: big count')}
    ${stockRow('2025-11-21', chips, 8000, 3000, -3, 'shortage')}
    ${stockRow('2025-11-21', juice, 9000, 4000, -2, 'expired')}
    grant select on all tables in schema public to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('bar shortages charged to an employee (215)', () => {
  let firstEntry = '';

  it('charges units of one shortage at the sale price as a debt that moves no money', async () => {
    const { rows } = await charge(1, 'sale', [{ date: '2025-11-20', product_id: cola, units: 4 }], [{ employee_id: izzat, amount: 48000 }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ employee_id: izzat, amount: '48000', created: true });
    firstEntry = rows[0].salary_entry_id;
    const entry = (await db.query('select kind, amount, date::text, payment_method, payment_source, is_loan from public.salary_entries where id = $1', [firstEntry])).rows[0];
    expect(entry).toEqual({ kind: 'shortage_charge', amount: '48000.00', date: '2025-11-20', payment_method: null, payment_source: null, is_loan: false });
    expect((await db.query('select 1 from public.expenses where salary_entry_id = $1', [firstEntry])).rows).toEqual([]);
    expect((await db.query('select units, unit_price, amount from public.stock_shortage_charge_lines where charge_id = $1', [rows[0].charge_id])).rows)
      .toEqual([{ units: '4.000', unit_price: '12000', amount: '48000.00' }]);
    expect(await owes(izzat)).toBe(48000);
    expect(await chargedUnits('2025-11-20', cola)).toBe(4);
  });

  it('answers a retried request id with the first result, and refuses it for a different charge', async () => {
    const retry = await charge(1, 'sale', [{ date: '2025-11-20', product_id: cola, units: 4 }], [{ employee_id: izzat, amount: 48000 }]);
    expect(retry.rows).toEqual([expect.objectContaining({ salary_entry_id: firstEntry, created: false })]);
    await expect(charge(1, 'sale', [{ date: '2025-11-20', product_id: cola, units: 4 }], [{ employee_id: izzat, amount: 40000 }]))
      .rejects.toThrow(/already been used for a different entry/);
    await expect(charge(1, 'sale', [{ date: '2025-11-20', product_id: cola, units: 3 }], [{ employee_id: izzat, amount: 36000 }]))
      .rejects.toThrow(/already been used for a different entry/);
    expect(await countRows('stock_shortage_charges')).toBe(1);
    expect(await owes(izzat)).toBe(48000);
  });

  it('splits several rows between people by their shares, forgiving what no share covers', async () => {
    // At cost: 6 Cola x 7 000 + 3 Chips x 3 000 = 51 000; the shares take 30 000, the club keeps 21 000 as its loss.
    const { rows } = await charge(2, 'cost', [
      { date: '2025-11-20', product_id: cola, units: 6 },
      { date: '2025-11-21', product_id: chips, units: 3 },
    ], [{ employee_id: izzat, amount: 20000 }, { employee_id: kamola, amount: 10000 }]);
    expect(rows.map((row) => [row.employee_id, row.amount, row.created])).toEqual([[kamola, '10000', true], [izzat, '20000', true]]);
    const lines = (await db.query<{ employee_id: string; stock_date: string; units: string; amount: string }>(
      `select charges.employee_id, lines.stock_date::text, lines.units, lines.amount
       from public.stock_shortage_charge_lines lines join public.stock_shortage_charges charges on charges.id = lines.charge_id
       where charges.batch_id = $1 order by charges.employee_id, lines.stock_date`, [id(2)],
    )).rows;
    expect(lines).toEqual([
      { employee_id: izzat, stock_date: '2025-11-20', units: '4.000', amount: '28000.00' },
      { employee_id: izzat, stock_date: '2025-11-21', units: '2.000', amount: '6000.00' },
      { employee_id: kamola, stock_date: '2025-11-20', units: '2.000', amount: '14000.00' },
      { employee_id: kamola, stock_date: '2025-11-21', units: '1.000', amount: '3000.00' },
    ]);
    // Every chosen unit is charged; the entry is dated on the latest write-off day.
    expect(await chargedUnits('2025-11-20', cola)).toBe(10);
    expect(await chargedUnits('2025-11-21', chips)).toBe(3);
    expect((await db.query<{ date: string }>('select date::text from public.salary_entries where id = $1', [rows[0].salary_entry_id])).rows[0].date).toBe('2025-11-21');
    expect(await owes(izzat)).toBe(68000);
    expect(await owes(kamola)).toBe(10000);
  });

  it('reads charged units and money per stock row for the owner only', async () => {
    const { rows } = await asUser(owner, () => db.query<{ stock_date: string; product_id: string; charged_units: string; charged_value: string; charged_amount: string; charges: { employee_name: string; amount: number }[] }>(
      "select stock_date::text, product_id, charged_units, charged_value, charged_amount, charges from get_stock_shortage_charges($1,'2025-11-01','2025-11-30')", [club],
    ));
    expect(rows.map(({ stock_date, product_id, charged_units, charged_value, charged_amount }) => ({ stock_date, product_id, charged_units, charged_value, charged_amount }))).toEqual([
      // 48 000 at sale price, then 42 000 of value carrying 30 000 x 42/51 of the second save.
      { stock_date: '2025-11-20', product_id: cola, charged_units: '10.000', charged_value: '90000.00', charged_amount: '72705.88' },
      { stock_date: '2025-11-21', product_id: chips, charged_units: '3.000', charged_value: '9000.00', charged_amount: '5294.12' },
    ]);
    expect(rows[0].charges.map((item) => item.employee_name)).toEqual(['Izzat', 'Izzat', 'Kamola']);
    await expect(asUser(viewer, () => db.query("select * from get_stock_shortage_charges($1,'2025-11-01','2025-11-30')", [club]))).rejects.toMatchObject({ code: '42501' });
    expect((await asUser(viewer, () => db.query('select * from public.stock_shortage_charges'))).rows).toEqual([]);
    expect((await asUser(viewer, () => db.query('select * from public.stock_shortage_charge_lines'))).rows).toEqual([]);
    expect((await asUser(owner, () => db.query('select * from public.stock_shortage_charges'))).rows).toHaveLength(3);
  });

  it('refuses more units than are left, anything but a shortage, and bad shares', async () => {
    await expect(charge(3, 'sale', [{ date: '2025-11-20', product_id: cola, units: 1 }], [{ employee_id: izzat, amount: 1000 }]))
      .rejects.toMatchObject({ hint: 'shortage_overcharged' });
    await expect(charge(4, 'sale', [{ date: '2025-11-21', product_id: juice, units: 1 }], [{ employee_id: izzat, amount: 1000 }]))
      .rejects.toMatchObject({ hint: 'not_a_shortage' });
    await expect(charge(5, 'sale', [{ date: '2025-11-22', product_id: juice, units: 1 }], [{ employee_id: izzat, amount: 1000 }]))
      .rejects.toMatchObject({ hint: 'not_a_shortage' });
    await setAdjustment('2025-11-21', chips, 3000, -5, 'shortage');
    const chipsLine = [{ date: '2025-11-21', product_id: chips, units: 2 }];
    await expect(charge(6, 'sale', chipsLine, [{ employee_id: izzat, amount: 16001 }])).rejects.toMatchObject({ hint: 'shortage_shares_too_large' });
    await expect(charge(7, 'sale', chipsLine, [{ employee_id: izzat, amount: 100.5 }])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(8, 'sale', chipsLine, [])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(9, 'retail', chipsLine, [{ employee_id: izzat, amount: 100 }])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(10, 'sale', [...chipsLine, ...chipsLine], [{ employee_id: izzat, amount: 100 }])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(11, 'sale', chipsLine, [{ employee_id: izzat, amount: 100 }, { employee_id: izzat, amount: 100 }])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(12, 'sale', [{ ...chipsLine[0], units: 0.0001 }], [{ employee_id: izzat, amount: 1 }])).rejects.toThrow(/Invalid shortage charge/);
    await expect(charge(13, 'sale', chipsLine, [{ employee_id: resting, amount: 100 }])).rejects.toMatchObject({ hint: 'employee_not_active' });
    // 1 of 16 000 takes round(2 x 1 / 16 000, 3) = 0 units: too small to cover anything.
    await expect(charge(18, 'sale', chipsLine, [{ employee_id: izzat, amount: 15999 }, { employee_id: kamola, amount: 1 }]))
      .rejects.toMatchObject({ hint: 'shortage_share_too_small' });
    expect(await countRows('stock_shortage_charges')).toBe(3);
  });

  it('is for the owner of the club only', async () => {
    const chipsLine = [{ date: '2025-11-21', product_id: chips, units: 1 }];
    await expect(charge(14, 'sale', chipsLine, [{ employee_id: izzat, amount: 100 }], viewer)).rejects.toMatchObject({ code: '42501' });
    await expect(charge(15, 'sale', chipsLine, [{ employee_id: izzat, amount: 100 }], owner, otherClub)).rejects.toMatchObject({ code: '42501' });
    expect(await countRows('stock_shortage_charges')).toBe(3);
  });

  it('writes the debt entry only through the RPC, and never edits a charge', async () => {
    await db.exec(`begin; select set_config('app.salary_shortage_charge', '${id(16)}', true); commit;`);
    await expect(db.query(
      `insert into public.salary_entries (id, club_id, employee_id, date, kind, amount, comment, created_by)
       values ($1,$2,$3,'2025-11-20','shortage_charge',10,'',$4)`, [id(17), club, izzat, owner],
    )).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('update public.salary_entries set amount = 1 where id = $1', [firstEntry])).rejects.toMatchObject({ code: '42501' });
    await expect(db.query("update public.salary_entries set kind = 'fine' where id = $1", [firstEntry])).rejects.toThrow(/cannot change its kind/);
    await expect(db.query('update public.stock_shortage_charges set amount = 1')).rejects.toMatchObject({ hint: 'shortage_charge_append_only' });
    await expect(db.query('delete from public.stock_shortage_charges')).rejects.toMatchObject({ hint: 'shortage_charge_append_only' });
    await expect(db.query('update public.stock_shortage_charge_lines set units = 1')).rejects.toMatchObject({ hint: 'shortage_charge_append_only' });
    await expect(db.query('delete from public.stock_shortage_charge_lines')).rejects.toMatchObject({ hint: 'shortage_charge_append_only' });
    await expect(asUser(owner, () => db.query('delete from public.stock_shortage_charges'))).rejects.toThrow();
    expect(await countRows('stock_shortage_charge_lines')).toBe(5);
  });

  it('refuses a stock edit that would leave charged units without a shortage', async () => {
    // Cola: 10 shortage units, all charged.
    await expect(setAdjustment('2025-11-20', cola, 7000, -8, 'shortage')).rejects.toMatchObject({ hint: 'shortage_charged' });
    await expect(setAdjustment('2025-11-20', cola, 7000, -10, 'expired')).rejects.toMatchObject({ hint: 'shortage_charged' });
    await expect(db.query('delete from public.daily_stock_counts where club_id = $1 and date = $2 and product_id = $3', [club, '2025-11-20', cola]))
      .rejects.toMatchObject({ hint: 'shortage_charged' });
    await expect(db.query("update public.daily_stock_counts set date = '2025-11-19' where club_id = $1 and date = '2025-11-20' and product_id = $2", [club, cola]))
      .rejects.toMatchObject({ hint: 'shortage_charged' });
    // Its note, more shortage units, and a recount that leaves the adjustment alone are fine.
    await setAdjustment('2025-11-20', cola, 7000, -10, 'shortage: counted twice');
    await setAdjustment('2025-11-20', cola, 7000, -12, 'shortage');
    expect(await chargedUnits('2025-11-20', cola)).toBe(10);
    // Chips holds 3 charged units of its 5: down to 3 is fine, below is not.
    await setAdjustment('2025-11-21', chips, 3000, -3, 'shortage');
    await expect(setAdjustment('2025-11-21', chips, 3000, -2, 'shortage')).rejects.toMatchObject({ hint: 'shortage_charged' });
  });

  it('takes the club stock lock every stock save takes, before any count row or employee', async () => {
    // One connection cannot race two saves; the order is what prevents the deadlock.
    const def = (await db.query<{ def: string }>("select pg_get_functiondef('public.charge_stock_shortage(uuid,uuid,text,jsonb,jsonb,text)'::regprocedure) as def")).rows[0].def;
    const stockLock = def.indexOf('pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0))');
    expect(stockLock).toBeGreaterThan(0);
    expect(stockLock).toBeLessThan(def.indexOf('for update'));
    const writeOff = (await db.query<{ def: string }>("select pg_get_functiondef('public.record_stock_write_off(uuid,date,uuid,text,numeric,text)'::regprocedure) as def")).rows[0].def;
    expect(writeOff).toContain('pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0))');
  });

  it('refuses a repayment dated before the first debt, a shortage charge included', async () => {
    // Izzat has no loan; his first live debt is the 20 November charge.
    await expect(repay(23, izzat, 1000, '2025-11-19')).rejects.toThrow(/Invalid salary entry/);
    expect((await db.query('select 1 from public.salary_entries where id = $1', [id(23)])).rows).toEqual([]);
  });

  it('caps repayments at what is owed, loans and charges together', async () => {
    await repay(20, izzat, 30000);
    expect(await owes(izzat)).toBe(38000);
    await expect(repay(21, izzat, 38001)).rejects.toMatchObject({ hint: 'loan_repayment_too_large' });
    // Someone who still owes cannot be hidden (209's guard, through the shared figure).
    await expect(db.query('update public.salary_employees set deleted_at = now() where id = $1', [kamola])).rejects.toMatchObject({ hint: 'employee_has_loan' });
  });

  it('reverses a charge by deleting its entry, which frees its units, unless repayments would be left above what is owed', async () => {
    // Izzat owes 68 000 in charges and repaid 30 000: dropping the 48 000 one would leave 30 000 repaid against 20 000.
    await expect(removeEntry(firstEntry)).rejects.toMatchObject({ hint: 'loan_has_repayments' });
    const second = (await db.query<{ id: string }>(
      'select salary_entry_id as id from public.stock_shortage_charges where batch_id = $1 and employee_id = $2', [id(2), izzat],
    )).rows[0].id;
    await removeEntry(second);
    expect(await owes(izzat)).toBe(18000);
    // Its 4 Cola and 2 Chips can be charged again; the rows and lines stay for the history.
    expect(await chargedUnits('2025-11-20', cola)).toBe(6);
    expect(await chargedUnits('2025-11-21', chips)).toBe(1);
    expect(await countRows('stock_shortage_charge_lines')).toBe(5);
    const again = await charge(22, 'sale', [{ date: '2025-11-21', product_id: chips, units: 2 }], [{ employee_id: kamola, amount: 16000 }]);
    expect(again.rows[0].created).toBe(true);
    expect(await chargedUnits('2025-11-21', chips)).toBe(3);
    // A stock edit is free again once nothing charged is left above it.
    await removeEntry(again.rows[0].salary_entry_id);
    await setAdjustment('2025-11-21', chips, 3000, -1, 'shortage');
  });

  it('logs each charge and its deletion in the activity history', async () => {
    const logs = (await db.query<{ action: string; reason: string | null }>(
      "select action, new_row->>'delete_reason' as reason from public.entry_audit_logs where table_name = 'stock_shortage_charges' order by id",
    )).rows;
    expect(logs.filter((log) => log.action === 'insert')).toHaveLength(4);
    expect(logs.filter((log) => log.action === 'update')).toEqual([
      { action: 'update', reason: 'Wrong person' }, { action: 'update', reason: 'Wrong person' },
    ]);
  });

  it('can run again without changing anything', async () => {
    const before = await countRows('stock_shortage_charges');
    await db.exec(readMigration('215_stock_shortage_charges.sql'));
    expect(await countRows('stock_shortage_charges')).toBe(before);
    expect(await owes(izzat)).toBe(18000);
    const { rows } = await db.query<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'salary_entries_kind_check'");
    expect(rows[0].def).toContain('shortage_charge');
  });
});
