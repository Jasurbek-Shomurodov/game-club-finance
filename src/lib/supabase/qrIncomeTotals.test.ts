import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calculateAvailableMoneyForMonth } from '@/lib/calculations/availableMoney';
import type { DailyCashRow, ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import { buildMoneyReport, type MoneyReportDebtPaymentRow } from '@/lib/calculations/moneyReport';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';
import { LEDGER_CLUB, LEDGER_FROM, LEDGER_OWNER, LEDGER_TO, ledgerClub, ledgerEntries, METHODS, writeLedger, type LedgerEntry } from './__tests__/qrLedger';

/**
 * Migration 244 against the schema before it, on the same generated ledgers:
 * without a QR amount every figure is the same, and with one it is what the old
 * figure would be with that money in Terminal, which is where it was before the
 * field. So nothing that adds the methods misses QR, and nothing counts it twice.
 * 255 (the bar's spending limit, no QR in it) is on both sides, so only QR differs.
 */
let before: PGlite;
let after: PGlite;
const SEEDS = [1, 2, 3, 4, 5, 6];

beforeAll(async () => {
  [before, after] = await Promise.all([fullSchemaDatabase((name) => name < '243' || name === '255_bar_spending_limit.sql'), fullSchemaDatabase()]);
  await Promise.all([ledgerClub(before), ledgerClub(after)]);
}, 180_000);
afterAll(async () => { await Promise.all([before?.close(), after?.close()]); });

async function asOwner<T>(db: PGlite, work: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${LEDGER_OWNER}',false)`);
  try { return await work(); } finally { await db.exec(`select set_config('request.jwt.claim.sub','',false)`); }
}
/** A bare number comes as text, with as many decimals as its columns happen to have. */
const value = async (db: PGlite, expression: string) => {
  const answer = (await db.query<{ value: unknown }>(`select ${expression} as value`)).rows[0].value;
  return typeof answer === 'string' && Number.isFinite(Number(answer)) ? Number(answer) : answer;
};
const club = `'${LEDGER_CLUB}'`;
const LISTS = {
  dashboard: `get_dashboard_snapshot(${club},'${LEDGER_FROM}','${LEDGER_TO}','2026-10-01','2026-12-10','2026-12-10','2026-12-10')`,
  financeReport: `get_finance_report_snapshot(${club},'${LEDGER_FROM}','${LEDGER_TO}',array['cash','stock_totals','expenses','debts','debt_payments'])`,
  moneyReport: `get_money_report_snapshot(${club},'${LEDGER_FROM}','${LEDGER_TO}')`,
} as const;
const lists = (db: PGlite) => asOwner(db, async () => Object.fromEntries(await Promise.all(Object.entries(LISTS).map(async ([name, call]) => [name, await value(db, call)]))));

/** Every database figure that has the income of a payment method in it. */
const figures = (db: PGlite) => asOwner(db, async () => {
  const answer: Record<string, unknown> = {
    ownerProfit: await value(db, `get_owner_profit_snapshot(${club},'${LEDGER_TO}')`),
    ownerProfitWithMethods: await value(db, `get_owner_profit_snapshot_with_methods(${club},'${LEDGER_TO}')`),
    salary: await value(db, `get_salary_profit_snapshot(${club},'${LEDGER_TO}')`),
  };
  for (const date of ['2026-10-31', '2026-11-20', '2026-12-05', LEDGER_TO]) {
    answer[`expenseBalances ${date}`] = await value(db, `get_expense_method_balances(${club},'${date}')`);
    answer[`collectionBalances ${date}`] = await value(db, `get_collection_balances(${club},'${date}')`);
  }
  for (const month of ['2026-10-01', '2026-11-01', '2026-12-01']) {
    for (const source of ['game_club', 'bar']) answer[`earned ${source} ${month}`] = await value(db, `owner_source_earned_for_month(${club},'${source}','${month}')`);
    answer[`shortage limits ${month}`] = await value(db, `(select jsonb_agg(to_jsonb(l)) from cash_shortage_limits(${club},'${month}') l)`);
    for (const method of METHODS) {
      answer[`earned ${method} ${month}`] = await value(db, `owner_payment_method_earned_for_month(${club},'${method}','${month}')`);
      for (const holder of ['till', 'collected']) {
        answer[`${holder} ${method} ${month}`] = await value(db, `(select jsonb_agg(to_jsonb(b) order by b.day) from method_daily_balances(${club},'${method}','${month}','${holder}') b)`);
      }
      answer[`days ${method} ${month}`] = await value(db, `(select jsonb_agg(collection_day_method_money(${club},'${method}',day::date) order by day) from generate_series('${month}'::date, '${month}'::date + 30, '1 day') day)`);
    }
  }
  return answer;
});

/** Whether the database lets each entry be deleted, one by one, with nothing kept of it: the never-negative trigger. */
const deletable = async (db: PGlite, entries: readonly LedgerEntry[]) => asOwner(db, async () => {
  const answers: string[] = [];
  for (const { date } of entries) {
    await db.exec('begin');
    answers.push(await db.query('delete from daily_cash_entries where date = $1', [date]).then(() => 'deleted', (error: { hint?: string }) => error.hint ?? String(error)));
    await db.exec('rollback');
  }
  return answers;
});

const withoutQr = (entries: readonly LedgerEntry[]) => entries.map((entry) => ({ ...entry, qr: null }));
const qrIn = (entries: readonly LedgerEntry[], method: (typeof METHODS)[number]) => entries.map((entry) => ({ ...entry, [method]: entry[method] + (entry.qr ?? 0), qr: null }));

it('every function 243 and 244 replaced keeps its signature, security, settings, owner and grants', async () => {
  const functions = async (db: PGlite) => new Map((await db.query<{ name: string; body: string; kept: string }>(`
    select oid::regprocedure::text as name, prosrc as body, jsonb_build_array(
      pg_get_function_result(oid), pg_get_function_arguments(oid), prosecdef, provolatile, proisstrict, proparallel, prolang, proconfig, proowner::regrole::text,
      (select array_agg(grantee::regrole::text || ':' || privilege_type || ':' || is_grantable order by 1)
        from (select case when a.grantee = 0 then 'pg_database_owner'::regrole::oid else a.grantee end as grantee, a.privilege_type, a.is_grantable
          from aclexplode(coalesce(proacl, acldefault('f', proowner))) a) g))::text as kept
    from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'`)).rows.map(({ name, ...row }) => [name, row]));
  const [old, now] = [await functions(before), await functions(after)];
  const replaced = [...old].filter(([name, row]) => now.get(name)?.body !== row.body).map(([name]) => name.replace(/\(.*/, ''));
  // collect_money: 251, members of the club only. claim_activity_notices: 258, a bar delivery handed out whole.
  expect(replaced.sort()).toEqual([
    'claim_activity_notices', 'collect_money', 'collection_day_method_money', 'daily_cash_never_negative', 'expense_method_balance', 'get_dashboard_bootstrap', 'get_dashboard_snapshot',
    'get_finance_report_snapshot', 'get_migration_health', 'get_money_report_snapshot', 'get_owner_profit_snapshot', 'get_salary_profit_snapshot',
    'method_daily_balances', 'owner_payment_method_earned_for_month', 'owner_source_earned_for_month', 'payment_day_count_fits',
    'payment_day_counted_end', 'payment_day_limit', 'payments_bot_link_group', 'queue_payment_day_message',
    // 263: ingredients and tech cards.
    'charge_stock_shortage', 'record_stock_write_off', 'save_closing_stock_counts', 'validate_daily_stock_count_integrity',
    // 277: collected money pays on a closed day.
    'expenses_never_negative', 'prevent_collected_day_expense_changes',
  ].sort());
  for (const [name, { kept }] of old) expect([name, now.get(name)?.kept]).toEqual([name, kept]);
});

it('no database function or view reads Terminal of the entries without their QR amount', async () => {
  // These fill or refill the Terminal field itself from report photos, which have no QR money in them (265), or compare it with what it was (275); no figure is made from it.
  const { rows } = await after.query<{ name: string }>(`
    select proname as name from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'terminal_income' and prosrc !~ 'qr_income'
      and proname not in ('set_terminal_income', 'terminal_report_approve_photo', 'terminal_report_withdraw_photo', 'terminal_report_fills_closed_day', 'prevent_collected_entry_changes')
    union all select viewname from pg_views where schemaname = 'public' and definition ~ 'terminal_income' and definition !~ 'qr_income'`);
  expect(rows).toEqual([]);
});

describe('without a QR amount', () => {
  it.each(SEEDS)('every figure and list is as before (ledger %i)', async (seed) => {
    const entries = withoutQr(ledgerEntries(seed));
    await Promise.all([writeLedger(before, seed, entries), writeLedger(after, seed, entries)]);
    expect(await figures(after)).toEqual(await figures(before));
    expect(await deletable(after, entries)).toEqual(await deletable(before, entries));
    // The lists name two more fields, both empty.
    const listed = await lists(after) as Record<string, Record<string, Array<Record<string, unknown>>>>;
    for (const rows of [listed.dashboard.cashRows, listed.financeReport.cashRows, listed.moneyReport.cash]) {
      expect(rows).toHaveLength(entries.length);
      for (const row of rows) {
        expect([row.qr_income, row.qr_kind]).toEqual([null, null]);
        delete row.qr_income; delete row.qr_kind;
      }
    }
    expect(listed).toEqual(await lists(before));
  }, 60_000);
});

describe('with QR amounts', () => {
  it.each(SEEDS)('every figure is the old one with the same money in Terminal (ledger %i)', async (seed) => {
    const entries = ledgerEntries(seed);
    await Promise.all([writeLedger(before, seed, qrIn(entries, 'terminal')), writeLedger(after, seed, entries)]);
    const [old, now] = [await figures(before), await figures(after)];
    expect(now).toEqual(old);
    expect(await deletable(after, entries)).toEqual(await deletable(before, entries));
    // And QR is really in them.
    await writeLedger(after, seed, withoutQr(entries));
    const without = await figures(after);
    for (const key of ['ownerProfit', 'salary', 'earned game_club 2026-12-01', 'earned terminal 2026-12-01', 'till terminal 2026-12-01', 'days terminal 2026-12-01', 'expenseBalances 2026-12-05']) {
      expect(without[key], key).not.toEqual(now[key]);
    }
  }, 60_000);

  it('the money left moves to another method by qr_money_method() alone', async () => {
    const definition = await value(after, `pg_get_functiondef('qr_money_method()'::regprocedure)`) as string;
    try {
      await after.exec(definition.replace("'terminal'", "'card'"));
      const entries = ledgerEntries(7);
      await Promise.all([writeLedger(before, 7, qrIn(entries, 'card')), writeLedger(after, 7, entries)]);
      expect(await figures(after)).toEqual(await figures(before));
      expect(await deletable(after, entries)).toEqual(await deletable(before, entries));
    } finally {
      await after.exec(definition);
    }
  }, 60_000);
});

describe('the app and the database', () => {
  const rowsOf = async <T>(sql: string) => (await after.query<{ row: T }>(`select to_jsonb(r) as row from (${sql}) r order by date, id`)).rows.map(({ row }) => row);

  it.each(SEEDS)('have the same income and the same money left by method, with and without QR amounts (ledger %i)', async (seed) => {
    for (const entries of [ledgerEntries(seed), withoutQr(ledgerEntries(seed))]) {
      await writeLedger(after, seed, entries);
      for (const [month, last] of [['2026-10', '31'], ['2026-11', '30'], ['2026-12', '31']]) {
        const within = `from %s where club_id = ${club} and date between '${month}-01' and '${month}-${last}'`;
        const read = <T>(table: string) => rowsOf<T>(`select * ${within.replace('%s', table)}`);
        const [cashRows, expenseRows, debtPaymentRows, exchangeRows] = [
          await read<DailyCashRow>('daily_cash_entries'), await read<ExpenseRow>('expenses'), await read<MoneyReportDebtPaymentRow>('debt_payments'), await read<MoneyExchangeRow>('money_exchanges'),
        ];
        const reserveMoves = await asOwner(after, async () => (await after.query<{ moves: ReserveMove[] }>(`select get_reserve_moves(${club},'${month}-01','${month}-${last}') as moves`)).rows[0].moves);
        const carried = Number(await value(after, `(select coalesce(sum(case when to_month = '${month}-01' then amount else -amount end), 0) from owner_profit_carryovers where club_id = ${club} and source = 'game_club' and (to_month = '${month}-01' or from_month = '${month}-01'))`));
        const effect = Number(await value(after, `owner_reserve_month_effect(${club},'game_club',null,'${month}-01')`));
        const earned = Number(await value(after, `owner_source_earned_for_month(${club},'game_club','${month}-01')`));
        const { gameClub } = calculateAvailableMoneyForMonth({ month, cashRows, stockRows: [], purchaseRows: [], expenseRows, debtPaymentRows });
        const report = buildMoneyReport(cashRows, expenseRows, debtPaymentRows, [], [], exchangeRows, reserveMoves);
        // The app leaves out what the reserve paid; the database gives it back in the reserve's effect.
        expect(report.gameClubLeft, month).toBe(earned - carried);
        expect(gameClub.earned, month).toBe(earned - carried - effect);
        for (const method of METHODS) {
          expect(report.paymentMethods[method].left, `${method} ${month}`).toBe(Number(await value(after, `expense_method_balance(${club},'${method}','${month}-${last}')`)));
        }
      }
    }
  }, 120_000);
});
