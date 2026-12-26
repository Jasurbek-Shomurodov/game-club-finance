import type { PGlite } from '@electric-sql/pglite';
import { random } from '../../calculations/__tests__/paymentDaySteps';
import { shiftPaymentDate } from '../../calculations/paymentDays';

/**
 * Generated ledgers of one club, the same rows for any database, for comparing
 * the figures of migration 244 with the ones before it (`qrIncomeTotals.test.ts`).
 */

export const LEDGER_OWNER = '00000000-0000-0000-0000-000000000001';
export const LEDGER_CLUB = '10000000-0000-0000-0000-000000000001';
export const LEDGER_FROM = '2026-10-20';
export const LEDGER_TO = '2026-12-10';
export const METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;
const PRODUCT = '40000000-0000-0000-0000-000000000001';
const DEBT = '50000000-0000-0000-0000-000000000001';

export interface LedgerEntry { date: string; cash: number; terminal: number; card: number; playstation: number; qr: number | null }

const id = (kind: number, place: number) => `${String(kind).padStart(8, '0')}-0000-0000-0000-${String(place).padStart(12, '0')}`;
const month = (date: string) => `${date.slice(0, 7)}-01`;

/** The daily income of the ledger; the second half of the days has a QR amount of either kind, some of them 0. */
export function ledgerEntries(seed: number): LedgerEntry[] {
  const next = random(seed);
  const entries: LedgerEntry[] = [];
  for (let date = LEDGER_FROM, place = 0; date <= LEDGER_TO; date = shiftPaymentDate(date, 1), place += 1) {
    const amounts = [0, 1, 2, 3, 4].map(() => (next(4) === 0 ? 0 : next(3_000) * 1_000));
    if (next(8) === 0) continue;
    entries.push({ date, cash: amounts[0], terminal: amounts[1], card: amounts[2], playstation: amounts[3], qr: place > 25 ? amounts[4] : null });
  }
  return entries;
}

export const ledgerClub = async (db: PGlite) => {
  await db.exec(`
    insert into auth.users values ('${LEDGER_OWNER}','o@x.test');
    insert into public.clubs (id, name, business_day_start_hour) values ('${LEDGER_CLUB}','Square',6);
    insert into public.club_memberships (club_id, user_id, role) values ('${LEDGER_CLUB}','${LEDGER_OWNER}','owner');
    insert into public.products (id, club_id, name, sale_price, cost_price) values ('${PRODUCT}','${LEDGER_CLUB}','Cola',10000,7000);
  `);
};

/** Writes the ledger past the triggers, so both databases have exactly these rows, also ones that no save would allow. */
export async function writeLedger(db: PGlite, seed: number, entries: readonly LedgerEntry[]) {
  const next = random(seed + 50_000);
  const pick = <T>(items: readonly T[]) => items[next(items.length)];
  const day = () => shiftPaymentDate(LEDGER_FROM, next(52));
  const sum = () => (1 + next(400)) * 1_000;
  await db.exec(`
    set session_replication_role = replica;
    truncate daily_cash_entries, expenses, debt_payments, debts, money_exchanges, owner_reserve_entries, money_collections, owner_withdrawals, owner_profit_carryovers, daily_stock_counts cascade;
  `);
  try {
    for (const [place, { date, qr, ...entry }] of entries.entries()) {
      // Counted by the app and typed by hand, by turns.
      const kind = place % 2 === 0 ? 'auto' : 'manual';
      const made = kind === 'auto' ? [date, date, '[]'] : [null, null, null];
      await db.query(
        `insert into daily_cash_entries (id, club_id, date, cash_income, terminal_income, card_income, playstation_income, created_by, created_at, updated_at${qr === null ? '' : ', qr_income, qr_kind, qr_counted_from, qr_counted_until, qr_services'})
         values ($1,$2,$3,$4,$5,$6,$7,$8,$3::date,$3::date${qr === null ? '' : ',$9,$10,$11,$12,$13'})`,
        [id(20, place), LEDGER_CLUB, date, entry.cash, entry.terminal, entry.card, entry.playstation, LEDGER_OWNER, ...(qr === null ? [] : [qr, kind, ...made])],
      );
    }
    for (let place = 0; place < 60; place += 1) {
      const source = pick(['game_club', 'game_club', 'game_club', 'bar']);
      const method = source === 'bar' ? 'cash' : pick(['cash', 'terminal', 'terminal', 'card', 'playstation', 'usd']);
      const amount = sum();
      await db.query(
        `insert into expenses (id, club_id, date, amount, category, payment_method, payment_source, comment, created_by, created_at, updated_at, usd_amount, usd_rate, paid_from_reserve, paid_from_collected)
         values ($1,$2,$3,$4,$5,$6,$7,'generated note',$8,$3::date,$3::date,$9,$10,$11,$12)`,
        [id(21, place), LEDGER_CLUB, day(), amount, pick(['supplies', 'salary', 'discount', 'correction', 'investments', 'internet']), method, source, LEDGER_OWNER,
          method === 'usd' ? amount / 1000 : null, method === 'usd' ? 1000 : null, ...(method === 'usd' ? [false, false] : pick([[false, false], [false, false], [false, false], [true, false], [false, source === 'game_club']]))],
      );
    }
    await db.query(`insert into debts (id, club_id, customer_name, amount, debt_date, created_by, created_at) values ($1,$2,'Someone',90000000,$3,$4,$3::date)`, [DEBT, LEDGER_CLUB, LEDGER_FROM, LEDGER_OWNER]);
    for (let place = 0; place < 12; place += 1) {
      await db.query('insert into debt_payments (id, debt_id, club_id, date, amount, payment_method, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$4::date)',
        [id(22, place), DEBT, LEDGER_CLUB, day(), sum(), pick(['cash', 'terminal', 'card']), LEDGER_OWNER]);
    }
    for (let place = 0; place < 14; place += 1) {
      const [from, to] = pick([['cash', 'terminal'], ['terminal', 'cash'], ['terminal', 'card'], ['card', 'cash'], ['cash', 'usd'], ['usd', 'cash']]);
      const amount = sum();
      await db.query(
        `insert into money_exchanges (id, club_id, date, from_method, to_method, from_amount, to_amount, rate, comment, created_by, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'generated note',$9,$3::date)`,
        [id(23, place), LEDGER_CLUB, day(), from, to, from === 'usd' ? amount / 1000 : amount, to === 'usd' ? amount / 1000 : amount, from === 'usd' || to === 'usd' ? 1000 : null, LEDGER_OWNER],
      );
    }
    for (let place = 0; place < 10; place += 1) {
      const date = day();
      const source = pick(['game_club', 'game_club', 'bar']);
      await db.query(
        `insert into owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, created_by, created_at, entry_date, from_collected)
         values ($1,$2,'deposit',$3,$4,$5,$6,$7,$8::date,$8,$9)`,
        [id(24, place), LEDGER_CLUB, month(date), source, source === 'bar' ? null : pick(METHODS), sum(), LEDGER_OWNER, date, source === 'game_club' && next(3) === 0],
      );
    }
    for (let place = 0; place < 12; place += 1) {
      await db.query('insert into money_collections (id, club_id, request_id, date, payment_method, amount, collected_by, created_at) values ($1,$2,$1,$3,$4,$5,$6,$3::date)',
        [id(25, place), LEDGER_CLUB, day(), pick(METHODS), sum(), LEDGER_OWNER]);
    }
    for (let place = 0; place < 10; place += 1) {
      const date = day();
      const source = pick(['game_club', 'game_club', 'bar']);
      await db.query(
        `insert into owner_withdrawals (id, club_id, period_month, source, payment_method, amount, created_by, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8::date,$8::date)`,
        [id(26, place), LEDGER_CLUB, month(date), source, source === 'bar' ? null : pick(METHODS), sum(), LEDGER_OWNER, date],
      );
    }
    for (const [place, method] of METHODS.entries()) {
      await db.query(`insert into owner_profit_carryovers (id, club_id, from_month, source, payment_method, amount, created_by, created_at) values ($1,$2,'2026-10-01','game_club',$3,$4,$5,'2026-11-01')`,
        [id(27, place), LEDGER_CLUB, method, sum(), LEDGER_OWNER]);
    }
    for (let place = 0; place < 20; place += 1) {
      await db.query(
        `insert into daily_stock_counts (id, club_id, product_id, date, bar_income, bar_cost, bar_profit, created_by, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$4::date,$4::date)`,
        [id(28, place), LEDGER_CLUB, PRODUCT, shiftPaymentDate(LEDGER_FROM, place * 2), 50_000 + place, 30_000, 20_000 + place, LEDGER_OWNER],
      );
    }
  } finally {
    await db.exec('set session_replication_role = origin');
  }
}
