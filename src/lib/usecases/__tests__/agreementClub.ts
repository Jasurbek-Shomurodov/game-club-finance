// Test-only. Level 2 of the cross-surface agreement test (docs/plans/unified-repositories-use-cases.md, 3.6): one
// club seeded in PGlite with the whole migration chain, served by the browser suite's stand-in for Supabase
// (e2e/fake-supabase.mjs), so every surface reads it through the real supabase-js client, RLS, RPCs and triggers.
// The member's own client is what pages, API routes and the assistant use; the service client is the Telegram cron's.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { startFakeSupabase } from '../../../../e2e/fake-supabase.mjs';
import { anonKey, serviceKey } from '../../../../e2e/settings.mjs';

const id = (n: number) => `a9000000-0000-4000-8000-${String(n).padStart(12, '0')}` as const;

/** The seeded month, and its last day as the business date every surface reads through. */
export const MONTH = '2026-11';
export const RANGE = { from: '2026-11-01', to: '2026-11-30' };
export const BUSINESS_DATE = RANGE.to;

export const OWNER = { id: id(1), email: 'agreement-owner@example.test', password: 'agreement-owner-password', name: 'Agreement Owner' };
/** The owner's Telegram account, linked to the owner money bot (190), which reads the till as the owner. */
export const OWNER_TELEGRAM_ID = 700_000_001;
export const CLUB_ID = id(2);
const COLA = id(3);
const EMPLOYEE = id(4);
const CHIPS = id(5);

export interface AgreementClub {
  clubId: string;
  /** The owner's own client: RLS and feature grants apply, as on every page. */
  member: SupabaseClient;
  /** The service-role client, as the Telegram cron reads. */
  service: SupabaseClient;
  /**
   * The owner signed in on another client whose requests go through `fetch`,
   * so a test can make one read fail (decision D5: a failed reserve read fails the figure).
   */
  signInOwner(fetch: typeof globalThis.fetch): Promise<SupabaseClient>;
  /** Stops the stand-in's server and closes its PGlite database. */
  close(): Promise<void>;
}

type Fake = Awaited<ReturnType<typeof startFakeSupabase>>;
type Tx = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

/**
 * One November of the club. Ledger rows are written as the database superuser
 * (triggers and guards still run); collections and payroll go through the
 * app's own RPCs as the owner, so they write what production would.
 *
 * Game Club: income on 2, 10 and 20 November, a debt and a payment, a cash and
 * a terminal expense, 400 000 cash into the reserve and a 300 000 purchase the
 * reserve paid, 360 000 cash exchanged for 30 dollars on 10 November and 20 of them spent,
 * 500 000 cash collected and 70 000 of it spent, a salary payment and a loan.
 * Bar: Cola sales on three days, a stock purchase before the counts and one after them, a bar-paid expense,
 * and 100 000 of bar cash collected from the bar till (201);
 * Chips at fractional unit costs (a purchase at 2 333.33 averaged into 60 at 2 500, so it sells at 2 444.4433...),
 * so every surface sums costs that have no exact binary value.
 */
async function seed(fake: Fake) {
  await fake.addUser(OWNER);
  const q = (sql: string, params: unknown[] = []) => fake.query(sql, params);
  await q(`update public.profiles set role = 'owner' where id = $1`, [OWNER.id]);
  await q(`insert into public.clubs (id, name, address) values ($1, 'Agreement Club', 'Street 1')`, [CLUB_ID]);
  await q(`insert into public.club_memberships (club_id, user_id, role) values ($1, $2, 'owner')`, [CLUB_ID, OWNER.id]);
  await q(`insert into public.owner_telegram_links (user_id, telegram_user_id) values ($1, $2)`, [OWNER.id, OWNER_TELEGRAM_ID]);
  await q(`insert into public.products (id, club_id, name, category, sale_price, cost_price, current_stock, low_stock_threshold, is_active, tracks_inventory)
    values ($1, $2, 'Cola', 'drinks', 10000, 5000, 100, 5, true, true)`, [COLA, CLUB_ID]);

  const cash = [
    ['2026-11-02', 1_000_000, 400_000, 200_000, 100_000],
    ['2026-11-10', 800_000, 300_000, 0, 50_000],
    ['2026-11-20', 600_000, 200_000, 100_000, 0],
  ];
  for (const [date, cashIncome, terminal, card, playstation] of cash) {
    await q(`insert into public.daily_cash_entries (club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by)
      values ($1, $2, $3, $4, $5, $6, $7)`, [CLUB_ID, date, cashIncome, terminal, card, playstation, OWNER.id]);
  }
  await q(`insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ($1, '2026-11-03', $2, 40, 5000)`, [CLUB_ID, COLA]);
  const sales = [['2026-11-02', 100, 80, 20], ['2026-11-10', 120, 105, 15], ['2026-11-20', 105, 95, 10]];
  for (const [date, previous, closing, sold] of sales) {
    await q(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit, created_by)
      values ($1, $2, $3, $4, 0, $5, $6, 10000, 5000, $7, $8, $9, $10)`,
    [CLUB_ID, date, COLA, previous, closing, sold, Number(sold) * 10_000, Number(sold) * 5_000, Number(sold) * 5_000, OWNER.id]);
  }

  // Chips at fractional unit costs: 60 in stock at 2 500, 30 bought on 4 November at 2 333.33, which the
  // purchase trigger averages into the catalog cost (2 444.4433..., Postgres numeric), and 9 sold on
  // 10 November at that cost, as the closing count stores it.
  await q(`insert into public.products (id, club_id, name, category, sale_price, cost_price, current_stock, low_stock_threshold, is_active, tracks_inventory)
    values ($1, $2, 'Chips', 'snacks', 6000, 2500, 60, 5, true, true)`, [CHIPS, CLUB_ID]);
  await q(`insert into public.stock_purchases (club_id, date, product_id, quantity, cost_price) values ($1, '2026-11-04', $2, 30, 2333.33)`, [CLUB_ID, CHIPS]);
  await q(`insert into public.daily_stock_counts (club_id, date, product_id, previous_stock, added_today, closing_stock, sold_quantity, sale_price, cost_price, bar_income, bar_cost, bar_profit, created_by)
    select $1, '2026-11-10', id, 90, 0, 81, 9, 6000, cost_price, 54000, 9 * cost_price, 54000 - 9 * cost_price, $3 from public.products where id = $2`,
  [CLUB_ID, CHIPS, OWNER.id]);

  const expense = (n: number, date: string, amount: number, category: string, method: string, source: string, extra: Record<string, unknown> = {}) => q(
    `insert into public.expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, paid_from_reserve, paid_from_collected, usd_amount, usd_rate)
      values ($1, $2, $3, $4, $5, $6, $7, 'Agreement fixture expense', $8, $9, $10, $11, $12)`,
    [id(n), CLUB_ID, date, amount, category, method, source, OWNER.id, extra.reserve === true, extra.collected === true, extra.usd ?? null, extra.rate ?? null],
  );
  await expense(10, '2026-11-04', 120_000, 'cleaning', 'cash', 'game_club');
  await q(`insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, comment, entry_date, created_by)
    values ($1, $2, 'deposit', '2026-11-01', 'game_club', 'cash', 400000, 'Agreement fixture deposit', '2026-11-05', $3)`, [id(20), CLUB_ID, OWNER.id]);
  await q(`insert into public.money_exchanges (id, club_id, date, from_method, to_method, from_amount, to_amount, rate, comment, created_by)
    values ($1, $2, '2026-11-10', 'cash', 'usd', 360000, 30, 12000, 'Agreement fixture exchange', $3)`, [id(21), CLUB_ID, OWNER.id]);
  await q(`insert into public.new_debts (id, club_id, person_name, amount, remaining_amount, date, category, status, comment, created_by)
    values ($1, $2, 'Guest', 300000, 300000, '2026-11-08', 'other', 'unpaid', 'Agreement fixture debt', $3)`, [id(22), CLUB_ID, OWNER.id]);
  await fake.asUser(OWNER, async (tx: Tx) => {
    await tx.query(`select public.collect_money($1, $2, '2026-11-10', '{"cash": 500000}'::jsonb, 'Agreement fixture collect')`, [CLUB_ID, id(23)]);
  });
  await expense(11, '2026-11-12', 90_000, 'internet', 'terminal', 'game_club');
  await q(`insert into public.debt_payments (id, club_id, debt_id, amount, payment_method, date, comment) values ($1, $2, $3, 100000, 'cash', '2026-11-14', 'Agreement fixture payment')`, [id(24), CLUB_ID, id(22)]);
  await expense(12, '2026-11-15', 40_000, 'supplies', 'cash', 'bar');
  await expense(13, '2026-11-16', 300_000, 'equipment', 'cash', 'game_club', { reserve: true });
  await expense(14, '2026-11-18', 240_000, 'equipment', 'usd', 'game_club', { usd: 20, rate: 12_000 });
  await expense(15, '2026-11-21', 70_000, 'cleaning', 'cash', 'game_club', { collected: true });
  // Bar cash collected from the bar till: collected bar money, never part of a Game Club figure.
  await fake.asUser(OWNER, async (tx: Tx) => {
    await tx.query(`select public.collect_money($1, $2, '2026-11-20', '{"bar": 100000}'::jsonb, 'Agreement fixture bar collect')`, [CLUB_ID, id(25)]);
  });

  await q(`insert into public.salary_employees (id, club_id, name, job_title, joined_on, created_by) values ($1, $2, 'Admin', 'Admin', '2026-11-01', $3)`, [EMPLOYEE, CLUB_ID, OWNER.id]);
  await q(`insert into public.salary_rates (club_id, employee_id, effective_date, salary_type, amount, kpi_percent, active, created_by)
    values ($1, $2, '2026-11-01', 'monthly', 3000000, 0, true, $3)`, [CLUB_ID, EMPLOYEE, OWNER.id]);
  await fake.asUser(OWNER, async (tx: Tx) => {
    await tx.query(`select * from public.record_salary_entry_with_status($1, $2, $3, '2026-11-25', 'payment', 900000, 'November', 'cash', 'game_club')`, [CLUB_ID, EMPLOYEE, id(30)]);
    await tx.query(`select * from public.record_employee_loan_with_status($1, $2, $3, '2026-11-26', 200000, 'Loan', 'cash', 'game_club')`, [CLUB_ID, EMPLOYEE, id(31)]);
    // After the last closing count: live stock is now 50 000 above the counted value (D3).
    await tx.query(`select public.record_stock_purchase(p_request_id => $1, p_club_id => $2, p_date => '2026-11-25', p_product_id => $3, p_quantity => 10,
      p_cost_price => 5000, p_sale_price => 10000, p_payment_method => 'cash', p_comment => 'Agreement fixture restock', p_paid_from_collected => false)`, [id(32), CLUB_ID, COLA]);
    // The owner takes month profit: 200 000 of Game Club terminal money and 40 000 of the bar's (222, with request ids).
    await tx.query(`select public.withdraw_owner_game_club_money_by_method($1, '2026-11-01', 'terminal', 200000, 'Agreement fixture owner withdrawal', $2)`, [CLUB_ID, id(33)]);
    await tx.query(`select public.withdraw_owner_money_for_month($1, '2026-11-01', 'bar', 40000, 'Agreement fixture owner withdrawal', $2)`, [CLUB_ID, id(34)]);
  });
}

/**
 * Starts the stand-in on a port the system picks while listening (so two test
 * files cannot race for one), seeds the club and signs the owner in. About two
 * seconds, most of it the migration chain.
 */
export async function startAgreementClub(): Promise<AgreementClub> {
  const fake = await startFakeSupabase({ port: 0 });
  try {
    await seed(fake);
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const signIn = async (fetch?: typeof globalThis.fetch) => {
      const client = createClient(fake.url, anonKey, fetch ? { ...options, global: { fetch } } : options);
      const { error } = await client.auth.signInWithPassword({ email: OWNER.email, password: OWNER.password });
      if (error) throw error;
      return client;
    };
    const member = await signIn();
    const service = createClient(fake.url, serviceKey, options);
    return { clubId: CLUB_ID, member, service, signInOwner: signIn, close: () => fake.close() };
  } catch (error) {
    await fake.close();
    throw error;
  }
}
