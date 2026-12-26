import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarSalesRow } from '@/lib/calculations/barMoney';
import type { DailyCashRow, DebtPaymentValueRow, ExpenseRow } from '@/lib/calculations/dashboardMetrics';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { fetchClubOwnerTelegramIds } from '@/lib/repositories/ownerBot';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import { isMissingDatabaseColumn, isMissingDatabaseTable } from '@/lib/supabase/errors';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { fetchOwnerBotClubs, isOwnerBotTelegramLinked, type OwnerBotClub } from '@/lib/telegram/ownerBot/accounts';
import { fetchOwnerBotDay, fetchOwnerBotDayOn, summarizeOwnerBotDay } from '@/lib/telegram/ownerBot/day';
import type { OwnerBotDay } from '@/lib/telegram/ownerBot/texts';
import { previousClubBusinessDateIso } from '@/lib/telegram/sendDailyFinanceReport';
import { normalizeBusinessDayStartHour } from '@/lib/utils';
import { run, type Failure, type Read, type Row, type StandInData } from './__tests__/loggingSupabase';

/**
 * Golden test for the owner money bot's reads moving into the repositories and
 * a use case (docs/plans/unified-repositories-use-cases.md, slice 8b). The
 * oracle is the code at HEAD af742e9c, copied verbatim below (only the
 * top-level names get an `old` prefix): `fetchOwnerBotDayOn` and
 * `fetchOwnerBotDay` of `telegram/ownerBot/day.ts` with the report's
 * `getEnabledPaymentMethods` and `getClubBusinessDayStartHour` they called,
 * `isOwnerBotTelegramLinked` and `fetchOwnerBotClubs` of `accounts.ts`, and
 * `ownerTelegramIds` of `morning.ts`. On 200 generated days (some with a
 * failing read) the new code sends the same reads in the same order with the
 * same arguments, logs the same lines and gives the same day, or fails with
 * the same error. `summarizeOwnerBotDay` (the day's figures) did not move.
 * Since decision D2 (docs/plans/close-known-differences.md) the day also reads
 * that date's money exchanges, so each method's day is Reports' day: the oracle
 * reads them too, marked where it does.
 */

// ---- Oracle: telegram/sendDailyFinanceReport.ts and telegram/ownerBot/*.ts at HEAD af742e9c, verbatim ----

async function oldGetClubBusinessDayStartHour(
  supabase: SupabaseClient,
  clubId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from('clubs')
    .select('business_day_start_hour')
    .eq('id', clubId)
    .single();

  if (error) {
    if (isMissingDatabaseColumn(error, 'business_day_start_hour')) return 0;
    throw error;
  }
  if (!data) throw new Error('Club not found');
  return normalizeBusinessDayStartHour((data as { business_day_start_hour?: unknown }).business_day_start_hour);
}

async function oldGetEnabledPaymentMethods(
  supabase: SupabaseClient,
  clubId: string,
) {
  try {
    const { data, error } = await supabase
      .from('clubs')
      .select('enabled_payment_methods')
      .eq('id', clubId)
      .single();
    if (error) throw error;
    return normalizePaymentMethods((data as { enabled_payment_methods?: unknown } | null)?.enabled_payment_methods);
  } catch (error) {
    console.error('[telegram/daily-finance] enabled payment methods unavailable; showing every method:', error);
    return normalizePaymentMethods(undefined);
  }
}

async function oldFetchOwnerBotDay(supabase: SupabaseClient, club: OwnerBotClub, now: Date): Promise<OwnerBotDay> {
  const startHour = await oldGetClubBusinessDayStartHour(supabase, club.id);
  return oldFetchOwnerBotDayOn(supabase, club, previousClubBusinessDateIso(now, startHour));
}

async function oldFetchOwnerBotDayOn(supabase: SupabaseClient, club: OwnerBotClub, businessDate: string): Promise<OwnerBotDay> {
  const enabledPaymentMethods = await oldGetEnabledPaymentMethods(supabase, club.id);
  const onDay = <T,>(table: string, columns: string, orderBy: string[]) => fetchAllRows<T>(() => {
    let query = supabase.from(table).select(columns).eq('club_id', club.id).eq('date', businessDate);
    for (const column of orderBy) query = query.order(column, { ascending: true });
    return query as never;
  });

  const [cash, expenses, debtPayments, stock] = await Promise.all([
    onDay<DailyCashRow>('daily_cash_entries', 'date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind', ['date']),
    onDay<ExpenseRow>('expenses', 'id,date,amount,category,payment_method,payment_source,paid_from_reserve,paid_from_collected,comment,created_at', ['id']),
    onDay<DebtPaymentValueRow & { id: string }>('debt_payments', 'id,date,amount,payment_method', ['id']),
    onDay<BarSalesRow & { product_id: string }>('daily_stock_counts', 'product_id,date,bar_income', ['product_id']),
  ]);
  const error = [cash.error, expenses.error, debtPayments.error, stock.error].find(Boolean);
  if (error) throw error;
  // The day's exchanges, so each method's day is Reports' day (D2); none before migration 092.
  const exchanges = await fetchAllRows<MoneyExchangeRow>(() => supabase
    .from('money_exchanges')
    .select('id,date,from_method,to_method,from_amount,to_amount,rate,comment,created_by,created_at')
    .eq('club_id', club.id)
    .gte('date', businessDate)
    .lte('date', businessDate)
    .order('date', { ascending: true })
    .order('id', { ascending: true }));
  if (exchanges.error && !isMissingDatabaseTable(exchanges.error, 'money_exchanges')) throw exchanges.error;

  return summarizeOwnerBotDay({
    clubName: club.name,
    businessDate,
    enabledPaymentMethods,
    cashRows: cash.data ?? [],
    expenseRows: expenses.data ?? [],
    debtPaymentRows: debtPayments.data ?? [],
    stockRows: stock.data ?? [],
    exchangeRows: exchanges.error ? [] : exchanges.data ?? [],
  });
}

async function oldIsOwnerBotTelegramLinked(supabase: SupabaseClient, telegramUserId: number): Promise<boolean> {
  const { data, error } = await supabase
    .from('owner_telegram_links')
    .select('user_id')
    .eq('telegram_user_id', telegramUserId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

async function oldFetchOwnerBotClubs(supabase: SupabaseClient, telegramUserId: number): Promise<OwnerBotClub[]> {
  const { data, error } = await supabase.rpc('owner_bot_owner_clubs', { p_telegram_user_id: telegramUserId });
  if (error) throw error;
  return ((data ?? []) as Array<{ id: unknown; name: unknown }>)
    .filter((row) => typeof row.id === 'string')
    .map((row) => ({ id: row.id as string, name: typeof row.name === 'string' && row.name ? row.name : '—' }));
}

async function oldOwnerTelegramIds(supabase: SupabaseClient, clubId: string): Promise<number[]> {
  const { data, error } = await supabase.rpc('owner_bot_club_owner_telegram_ids', { p_club_id: clubId });
  if (error) throw error;
  return ((data ?? []) as Array<{ telegram_user_id: unknown } | number>)
    .map((row) => Number(typeof row === 'object' && row !== null ? row.telegram_user_id : row))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

// ---- Generated days ----------------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const CLUB: OwnerBotClub = { id: 'club-1', name: 'Pixel' };
const OTHER = 'club-2';
const DAYS = ['2026-11-26', '2026-11-27', '2026-11-28'];
const FAILURES = ['clubs:enabled_payment_methods', 'clubs:business_day_start_hour', 'clubs:business_day_start_hour (before 019)', 'daily_cash_entries', 'expenses', 'debt_payments', 'daily_stock_counts', 'money_exchanges', 'money_exchanges (before 092)'] as const;

function failureOf(name: string | null): (read: Read) => Failure {
  if (!name) return () => null;
  return (read) => {
    if (read.kind !== 'from') return null;
    if (name.startsWith('clubs:')) {
      const column = name.slice(6).split(' ')[0];
      if (read.name !== 'clubs' || read.calls.find(([method]) => method === 'select')?.[1][0] !== column) return null;
      return name.endsWith('(before 019)') ? { message: `column clubs.${column} does not exist`, code: '42703' } : { message: 'clubs unavailable', code: 'XX000' };
    }
    if (name === 'money_exchanges (before 092)') {
      return read.name === 'money_exchanges' ? { message: 'relation "public.money_exchanges" does not exist', code: '42P01' } : null;
    }
    return read.name === name ? { message: `${name} unavailable`, code: 'XX000' } : null;
  };
}

function generate(seed: number): StandInData & { failure: string | null } {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const club = () => (next() < 0.9 ? CLUB.id : OTHER);
  const rows = (count: number, build: (index: number) => Row) => Array.from({ length: count }, (_, index) => build(index));
  const big = seed % 50 === 0;
  const tables: Record<string, Row[]> = {
    clubs: [{ id: CLUB.id, business_day_start_hour: pick([0, 6, 10]), enabled_payment_methods: pick([null, ['cash'], ['cash', 'terminal'], ['card', 'cash', 'terminal']]) }],
    daily_cash_entries: DAYS.filter(() => next() < 0.8).map((date) => ({
      club_id: club(), date,
      cash_income: Math.round(next() * 40) * 25_000, terminal_income: Math.round(next() * 20) * 25_000,
      card_income: Math.round(next() * 8) * 25_000, playstation_income: Math.round(next() * 6) * 25_000,
    })),
    expenses: rows(Math.floor(next() * 25), (index) => ({
      id: `e${String(index).padStart(3, '0')}`, club_id: club(), date: pick(DAYS), amount: Math.round(next() * 40) * 10_000,
      category: pick(['salary', 'rent', 'other']), payment_method: pick(['cash', 'terminal', 'card', 'usd']),
      payment_source: pick(['game_club', 'game_club', 'bar']), paid_from_reserve: next() < 0.1, paid_from_collected: next() < 0.1,
      comment: null, created_at: '2026-11-27T09:00:00Z',
    })),
    debt_payments: rows(Math.floor(next() * 8), (index) => ({
      id: `dp${index}`, club_id: club(), date: pick(DAYS), amount: Math.round(next() * 6) * 25_000, payment_method: pick(['cash', 'terminal', 'card']),
    })),
    // A big day pages past 1 000 rows.
    daily_stock_counts: rows(big ? 1_300 : Math.floor(next() * 40), (index) => ({
      club_id: club(), product_id: `p${String(index).padStart(4, '0')}`, date: big ? DAYS[1] : pick(DAYS), bar_income: Math.round(next() * 20) * 10_000,
    })),
    // Cash or terminal into dollars, or between the sum methods (D2).
    money_exchanges: rows(Math.floor(next() * 4), (index) => {
      const toUsd = next() < 0.6;
      const amount = Math.round(next() * 20) * 25_000;
      return {
        id: `x${index}`, club_id: club(), date: pick(DAYS), from_method: pick(['cash', 'terminal', 'card']), to_method: toUsd ? 'usd' : pick(['cash', 'terminal', 'card']),
        from_amount: amount, to_amount: toUsd ? Math.round(amount / 12_500) : amount, rate: toUsd ? 12_500 : null,
        comment: null, created_by: null, created_at: '2026-11-27T12:00:00Z',
      };
    }),
  };
  const failure = next() < 0.3 ? pick(FAILURES) : null;
  return { tables, rpcs: {}, fail: failureOf(failure), failure };
}

const GENERATED = Array.from({ length: 200 }, (_, seed) => generate(seed + 1));

describe('the owner bot: the new reads give what the old code gave', () => {
  it("one business day's message figures (fetchOwnerBotDayOn), 200 generated days", async () => {
    let days = 0;
    for (const [index, data] of GENERATED.entries()) {
      const businessDate = DAYS[index % DAYS.length];
      const old = await run((db) => oldFetchOwnerBotDayOn(db, CLUB, businessDate), data);
      const next = await run((db) => fetchOwnerBotDayOn(db, CLUB, businessDate), data);
      expect(next, `day ${index} failing ${data.failure ?? 'nothing'}`).toEqual(old);
      if ('ok' in old.outcome) days += 1;
    }
    expect(days).toBeGreaterThan(120);
  });

  it('the last closed business day (fetchOwnerBotDay)', async () => {
    for (const [index, data] of GENERATED.slice(0, 60).entries()) {
      const now = new Date(Date.UTC(2026, 10, 28, index % 24));
      const old = await run((db) => oldFetchOwnerBotDay(db, CLUB, now), data);
      const next = await run((db) => fetchOwnerBotDay(db, CLUB, now), data);
      expect(next, `day ${index} failing ${data.failure ?? 'nothing'}`).toEqual(old);
    }
  });

  it('the link, the owned clubs and the club owners (accounts.ts, morning.ts)', async () => {
    const tables = { owner_telegram_links: [{ telegram_user_id: 4242, user_id: 'u1' }] };
    const answers: Row[][] = [[], [{ id: 'c1', name: 'Square' }, { id: 'c2', name: '' }, { id: 7, name: 'x' }, { id: 'c3', name: null }]];
    const ownerAnswers: Row[][] = [[], [{ telegram_user_id: 4242 }, { telegram_user_id: '5353' }, { telegram_user_id: -1 }, { telegram_user_id: 1.5 }, { telegram_user_id: null }]];
    for (const fails of [false, true]) {
      const fail = (read: Read): Failure => (fails ? { message: `${read.name} unavailable`, code: 'XX000' } : null);
      for (const telegramUserId of [4242, 5353]) {
        const data: StandInData = { tables, rpcs: {}, fail };
        expect(await run((db) => isOwnerBotTelegramLinked(db, telegramUserId), data))
          .toEqual(await run((db) => oldIsOwnerBotTelegramLinked(db, telegramUserId), data));
      }
      for (const answer of answers) {
        const data: StandInData = { tables: {}, rpcs: { owner_bot_owner_clubs: answer }, fail };
        expect(await run((db) => fetchOwnerBotClubs(db, 4242), data)).toEqual(await run((db) => oldFetchOwnerBotClubs(db, 4242), data));
      }
      for (const answer of ownerAnswers) {
        const data: StandInData = { tables: {}, rpcs: { owner_bot_club_owner_telegram_ids: answer }, fail };
        expect(await run((db) => fetchClubOwnerTelegramIds(db, CLUB.id), data)).toEqual(await run((db) => oldOwnerTelegramIds(db, CLUB.id), data));
      }
    }
  });
});
