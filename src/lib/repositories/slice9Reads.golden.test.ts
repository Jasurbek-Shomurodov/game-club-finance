import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SalaryEntry } from '@/lib/calculations/salaries';
import { fetchPresetTermsLocked } from '@/lib/supabase/expensePresets';
import { fetchClosedDaysUpTo } from '@/lib/supabase/dailyCashCollections';
import { isMissingDatabaseColumn, isMissingDatabaseFunction, isMissingDatabaseTable } from '@/lib/supabase/errors';
import { fetchClubMembershipAccess } from '@/lib/supabase/memberships';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { DEBT_ENTRY_COLUMNS, DEBT_ENTRY_FILTER, fetchShortageChargeNoticeRows } from '@/lib/supabase/shortageCharges';
import { countPendingRequests, type TeamMembershipRow, type TeamProfileRow } from '@/lib/team';
import type { ClubMembership } from '@/types';
import { monthRange } from '@/lib/utils';
import { run, type Failure, type Read, type Row, type StandInData } from '@/lib/usecases/__tests__/loggingSupabase';
import { fetchClubInternetPaymentDaySetting } from './clubs';
import {
  lookupDailyCashEntryIncomes,
  lookupDailyCashEntryWithComment,
  lookupDayCollections,
  lookupExpense,
  lookupMoneyExchange,
  lookupMoneyExchangeForNotice,
  lookupReserveEntry,
  lookupReserveEntryDate,
  lookupStoredCollection,
} from './entryLookups';
import { fetchOwnProfile, fetchPendingAccessCount, fetchTeamRows } from './team';

/**
 * Golden test for the reads slice 9 of docs/plans/unified-repositories-use-cases.md
 * moved out of pages, components, API routes and lib modules into the
 * repository layer. Each oracle is the code at HEAD 67e2790d, copied verbatim
 * (only the top-level names get an `old` prefix; a page's read is wrapped in a
 * function that takes the client it built): the expense plan's terms lock
 * (`components/expense-presets/useExpensePresetForm.tsx`), the closed days of
 * `lib/closedDayCollect.ts`, Settings' internet payment day
 * (`settings/SettingsPageClient.tsx`), the Team page's rows
 * (`team/useTeamMembers.ts`), the Team badge's count
 * (`components/layout/usePendingTeamCount.ts`), the shell's own profile
 * (`components/layout/DashboardShell.tsx`), the assistant's access check
 * (`lib/assistant/access.ts`), the API routes' lookups around their writes
 * (`api/daily-cash`, `api/exchanges`, `api/reserve/exchange`, `api/expenses`,
 * `api/reserve`, `api/collections`, `api/money-collections`) and the staff
 * notice's rows of `api/stock-shortage-charges`. On generated tables (some
 * reads failing, some columns or functions missing) the new code sends the
 * same reads in the same order with the same arguments and gives the same
 * answer, or fails the same way.
 */

// ---- Oracles: the code at HEAD 67e2790d, verbatim ---------------------------------------------

/** useExpensePresetForm.tsx: checkTermsLocked's read. */
async function oldTermsLocked(createClient: () => SupabaseClient, clubId: string, presetId: string) {
  const { data, error } = await createClient()
    .from('expenses')
    .select('id')
    .eq('club_id', clubId)
    .eq('preset_id', presetId)
    .limit(1);
  const termsLocked = Boolean(error) || (data?.length ?? 0) > 0;
  return termsLocked;
}

/** closedDayCollect.ts: fetchClosedDaysUpTo. */
async function oldFetchClosedDaysUpTo(supabase: SupabaseClient, clubId: string, dates: string[]): Promise<string[]> {
  const latestByMonth = new Map<string, string>();
  for (const date of dates) {
    const month = date.slice(0, 7);
    const latest = latestByMonth.get(month);
    if (!latest || date > latest) latestByMonth.set(month, date);
  }
  const closed: string[] = [];
  for (const [month, latest] of latestByMonth) {
    const { data, error } = await supabase
      .from('daily_cash_collections')
      .select('date')
      .eq('club_id', clubId)
      .gte('date', monthRange(month).from)
      .lte('date', latest)
      .order('date', { ascending: true });
    if (error) {
      if (isMissingDatabaseTable(error, 'daily_cash_collections')) return [];
      throw new Error(error.message);
    }
    for (const row of (data ?? []) as Array<{ date?: unknown }>) {
      if (typeof row.date === 'string') closed.push(row.date);
    }
  }
  return closed;
}

/** SettingsPageClient.tsx: the internet payment day's read, up to what the effect used (the error, or the day). */
async function oldInternetPaymentDay(createClient: () => SupabaseClient, clubId: string) {
  const { data, error } = await createClient()
    .from('clubs')
    .select('internet_payment_day')
    .eq('id', clubId)
    .single();
  if (error) return { error };
  const day = (data as { internet_payment_day?: number | null }).internet_payment_day ?? null;
  return { day };
}

const PROFILE_COLUMNS = 'id, full_name, email, role, created_at, updated_at';

/** useTeamMembers.ts: fetchTeam. */
async function oldFetchTeam(createClient: () => SupabaseClient) {
  const supabase = createClient();
  const profiles = (columns: string) => fetchAllRows<TeamProfileRow>(() => supabase
    .from('profiles')
    .select(columns)
    .order('full_name', { ascending: true })
    .order('id', { ascending: true }) as never);
  const memberships = (columns: string) => fetchAllRows<TeamMembershipRow>(() => supabase
    .from('club_memberships')
    .select(columns)
    .order('club_id', { ascending: true })
    .order('user_id', { ascending: true }) as never);

  let [profileRes, membershipRes] = await Promise.all([
    profiles(`${PROFILE_COLUMNS}, access_rejected_at`),
    memberships('club_id, user_id, role, feature_access'),
  ]);

  // Before 072 there is no rejection mark; every member-less profile is pending.
  // Before feature_access, members keep their role defaults. Both
  // compatibility retries run together rather than one after the other.
  const hasRejectionMark = !isMissingDatabaseColumn(profileRes.error, 'access_rejected_at');
  const hasFeatureAccess = !isMissingDatabaseColumn(membershipRes.error, 'feature_access');
  [profileRes, membershipRes] = await Promise.all([
    hasRejectionMark ? profileRes : profiles(PROFILE_COLUMNS),
    hasFeatureAccess ? membershipRes : memberships('club_id, user_id, role'),
  ]);

  const error = profileRes.error ?? membershipRes.error;
  if (error) throw new Error(error.message);
  return {
    profiles: profileRes.data ?? [],
    memberships: membershipRes.data ?? [],
    hasFeatureAccess,
  };
}

type PendingProfileRow = { id: string; access_rejected_at?: string | null };

/** usePendingTeamCount.ts: loadPendingCount. */
async function oldLoadPendingCount(createClient: () => SupabaseClient) {
  const supabase = createClient();
  // Migration 149 counts in the database; the same rows, without downloading them.
  const counted = await supabase.rpc('count_pending_access_requests');
  if (!counted.error) return Number(counted.data ?? 0);
  if (!isMissingDatabaseFunction(counted.error, 'count_pending_access_requests')) return null;

  // Compatibility path until migration 149 reaches the database.
  const profiles = (columns: string) => fetchAllRows<PendingProfileRow>(() => supabase
    .from('profiles')
    .select(columns)
    .order('id') as never);

  const [initialProfileRes, membershipRes] = await Promise.all([
    profiles('id, access_rejected_at'),
    fetchAllRows<{ user_id: string }>(() => supabase
      .from('club_memberships')
      .select('user_id')
      .order('user_id')
      .order('club_id')),
  ]);
  // Before 072 there is no rejection mark; every member-less profile is pending.
  const profileRes = isMissingDatabaseColumn(initialProfileRes.error, 'access_rejected_at')
    ? await profiles('id')
    : initialProfileRes;
  if (profileRes.error || membershipRes.error) return null;
  return countPendingRequests(profileRes.data ?? [], membershipRes.data ?? []);
}

/** DashboardShell.tsx: the shell's own profile. */
function oldOwnProfile(supabase: SupabaseClient, userId: string) {
  return supabase
    .from('profiles')
    .select('full_name, role')
    .eq('id', userId)
    .maybeSingle();
}

/** assistant/access.ts: the membership lookup. */
function oldAssistantMembership(supabase: SupabaseClient, clubId: string, userId: string) {
  return supabase
    .from('club_memberships')
    .select('role,feature_access,clubs(name,business_day_start_hour)')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle<Pick<ClubMembership, 'role' | 'feature_access' | 'clubs'>>();
}

/** The API routes' lookups, each as its route sent it. */
const OLD_LOOKUPS = {
  /** api/daily-cash DELETE. */
  dailyCashIncomes: (supabase: SupabaseClient, clubId: string, entryId: string) => supabase
    .from('daily_cash_entries')
    .select('date, cash_income, terminal_income, card_income, playstation_income, qr_income, qr_kind')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle(),
  /** api/daily-cash PATCH (NOTICE_COLUMNS). */
  dailyCashWithComment: (supabase: SupabaseClient, clubId: string, entryId: string) => supabase.from('daily_cash_entries').select('date, cash_income, terminal_income, card_income, playstation_income, qr_income, qr_kind, comment').eq('club_id', clubId).eq('id', entryId).maybeSingle(),
  /** api/exchanges POST and api/reserve/exchange. */
  exchange: (supabase: SupabaseClient, clubId: string, id: string) => supabase
    .from('money_exchanges')
    .select('*')
    .eq('club_id', clubId)
    .eq('id', id)
    .maybeSingle(),
  /** api/exchanges DELETE. */
  exchangeForNotice: (supabase: SupabaseClient, clubId: string, exchangeId: string) => supabase
    .from('money_exchanges')
    .select('date, from_method, to_method, from_amount, to_amount, comment, telegram_chat_id, telegram_message_id')
    .eq('club_id', clubId)
    .eq('id', exchangeId)
    .maybeSingle(),
  /** api/expenses: the retried save, the deletion and the correction. */
  expense: (supabase: SupabaseClient, clubId: string, expenseId: string) => supabase
    .from('expenses')
    .select('*')
    .eq('club_id', clubId)
    .eq('id', expenseId)
    .maybeSingle(),
  /** api/reserve: tillDepositDate. */
  reserveEntryDate: (supabase: SupabaseClient, clubId: string, entryId: string) => supabase
    .from('owner_reserve_entries')
    .select('entry_date, from_collected')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle(),
  /** api/reserve DELETE. */
  reserveEntry: (supabase: SupabaseClient, clubId: string, entryId: string) => supabase
    .from('owner_reserve_entries')
    .select('kind, period_month, source, payment_method, amount, comment')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle(),
  /** api/collections: returnDayCollections. */
  dayCollections: (supabase: SupabaseClient, clubId: string, date: string) => supabase
    .from('money_collections')
    .select('request_id, payment_method, amount')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('created_at', { ascending: true }),
  /** api/money-collections: storedAmount. */
  storedCollection: (supabase: SupabaseClient, clubId: string, requestId: string, method: string) => supabase
    .from('money_collections')
    .select('amount')
    .eq('club_id', clubId)
    .eq('request_id', requestId)
    .eq('payment_method', method)
    .maybeSingle(),
};

/** api/stock-shortage-charges: announce's reads. */
function oldShortageNoticeRows(supabase: SupabaseClient, clubId: string, charge: { chargeId: string; employeeId: string }) {
  return Promise.all([
    supabase.from('salary_employees').select('name').eq('club_id', clubId).eq('id', charge.employeeId).maybeSingle(),
    fetchAllRows<{ stock_date: string; product_id: string; units: number | string }>(() => supabase
      .from('stock_shortage_charge_lines').select('stock_date,product_id,units')
      .eq('club_id', clubId).eq('charge_id', charge.chargeId).order('stock_date').order('product_id')),
    fetchAllRows<SalaryEntry>(() => supabase
      .from('salary_entries').select(DEBT_ENTRY_COLUMNS)
      .eq('club_id', clubId).eq('employee_id', charge.employeeId).is('deleted_at', null)
      .or(DEBT_ENTRY_FILTER).order('id')),
  ]);
}

// ---- Generated tables --------------------------------------------------------------------------

const CLUB = 'club-1';
const OTHER = 'club-2';
const USER = 'user-1';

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

/** What fails in one run: a table, a table read that selects a column it lacks, or a function that is missing or failing. */
type Breakage =
  | null
  | { kind: 'table'; name: string; code?: string }
  | { kind: 'column'; table: string; column: string }
  | { kind: 'rpc'; name: string; code: string };

function failureOf(breakage: Breakage): (read: Read) => Failure {
  return (read) => {
    if (!breakage) return null;
    if (breakage.kind === 'table') {
      return read.kind === 'from' && read.name === breakage.name ? { message: `relation "public.${breakage.name}" unavailable`, code: breakage.code ?? 'XX000' } : null;
    }
    if (breakage.kind === 'column') {
      const columns = read.calls.find(([method]) => method === 'select')?.[1][0];
      return read.kind === 'from' && read.name === breakage.table && typeof columns === 'string' && columns.includes(breakage.column)
        ? { message: `column ${breakage.table}.${breakage.column} does not exist`, code: '42703' }
        : null;
    }
    return read.kind === 'rpc' && read.name === breakage.name ? { message: `function public.${breakage.name} does not exist`, code: breakage.code } : null;
  };
}

const BREAKAGES: Breakage[] = [
  null,
  null,
  null,
  { kind: 'table', name: 'expenses' },
  { kind: 'table', name: 'daily_cash_collections' },
  { kind: 'table', name: 'daily_cash_collections', code: 'PGRST205' },
  { kind: 'table', name: 'clubs' },
  { kind: 'column', table: 'clubs', column: 'internet_payment_day' },
  { kind: 'table', name: 'profiles' },
  { kind: 'table', name: 'club_memberships' },
  { kind: 'column', table: 'profiles', column: 'access_rejected_at' },
  { kind: 'column', table: 'club_memberships', column: 'feature_access' },
  { kind: 'rpc', name: 'count_pending_access_requests', code: 'PGRST202' },
  { kind: 'rpc', name: 'count_pending_access_requests', code: 'XX000' },
  { kind: 'table', name: 'daily_cash_entries' },
  { kind: 'table', name: 'money_exchanges' },
  { kind: 'table', name: 'owner_reserve_entries' },
  { kind: 'table', name: 'money_collections' },
  { kind: 'table', name: 'salary_employees' },
  { kind: 'table', name: 'stock_shortage_charge_lines' },
  { kind: 'table', name: 'salary_entries' },
];

function generate(seed: number): StandInData & { breakage: Breakage } {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const club = () => (next() < 0.85 ? CLUB : OTHER);
  const rows = (count: number, build: (index: number) => Row) => Array.from({ length: count }, (_, index) => build(index));
  const day = () => pick(['2026-10-30', '2026-11-03', '2026-11-14', '2026-11-27', '2026-12-02']);
  const id = (prefix: string) => `${prefix}${Math.floor(next() * 4)}`;
  const many = () => Math.floor(next() * 6);
  const breakage = BREAKAGES[seed % BREAKAGES.length];
  return {
    breakage,
    fail: failureOf(breakage),
    tables: {
      expenses: rows(many(), (i) => ({ id: `e${i}`, club_id: club(), preset_id: id('p'), date: day(), amount: 1000 * i })),
      daily_cash_collections: rows(many(), () => ({ club_id: club(), date: day() })),
      clubs: [{ id: CLUB, internet_payment_day: pick([null, 5, 28]) }],
      profiles: rows(many(), (i) => ({
        id: `u${i}`, full_name: pick(['Ali', 'Bobur', null]), email: `u${i}@example.test`, role: pick(['owner', 'admin', 'viewer']),
        created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', access_rejected_at: pick([null, null, '2026-11-02T00:00:00Z']),
      })).concat([{ id: USER, full_name: 'Owner', role: 'owner' }]),
      club_memberships: rows(many(), (i) => ({
        club_id: club(), user_id: pick([`u${i}`, USER]), role: pick(['owner', 'admin', 'viewer']), feature_access: pick([null, ['assistant']]),
        clubs: { name: 'Pixel', business_day_start_hour: 6 },
      })),
      daily_cash_entries: rows(many(), (i) => ({ id: id('c'), club_id: club(), date: day(), cash_income: i, terminal_income: 1, card_income: 2, playstation_income: 3, comment: null })),
      money_exchanges: rows(many(), () => ({ id: id('x'), club_id: club(), date: day(), from_method: 'cash', to_method: 'usd', from_amount: 1, to_amount: 2 })),
      owner_reserve_entries: rows(many(), () => ({ id: id('r'), club_id: club(), entry_date: day(), kind: 'deposit', from_collected: next() < 0.5 })),
      money_collections: rows(many(), (i) => ({ club_id: club(), date: day(), request_id: id('q'), payment_method: pick(['cash', 'terminal']), amount: i * 100, created_at: `2026-11-0${1 + i}T00:00:00Z` })),
      salary_employees: rows(many(), () => ({ id: id('m'), club_id: club(), name: pick(['Bobur', 'Izzat']) })),
      stock_shortage_charge_lines: rows(many(), (i) => ({ club_id: club(), charge_id: id('g'), stock_date: day(), product_id: `p${i}`, units: i })),
      salary_entries: rows(many(), (i) => ({ id: `s${i}`, club_id: club(), employee_id: id('m'), deleted_at: pick([null, null, '2026-11-05']), kind: 'shortage_charge', amount: 1000 })),
    },
    rpcs: { count_pending_access_requests: rows(Math.min(1, many()), () => ({ count: 3 })) },
  };
}

const SEEDS = Array.from({ length: BREAKAGES.length * 3 }, (_, index) => index + 1);

async function same(read: { old: (db: SupabaseClient) => Promise<unknown>; next: (db: SupabaseClient) => Promise<unknown> }) {
  for (const seed of SEEDS) {
    const data = generate(seed);
    const old = await run(read.old, data);
    const next = await run(read.next, data);
    expect(next, `seed ${seed}`).toEqual(old);
  }
}

describe('slice 9 golden test: the moved reads send and give what the old code did', () => {
  it("the expense plan's terms lock (useExpensePresetForm)", async () => {
    await same({
      old: (db) => oldTermsLocked(() => db, CLUB, 'p1'),
      next: (db) => fetchPresetTermsLocked(db, CLUB, 'p1'),
    });
  });

  it('the closed days a correction collects again (closedDayCollect)', async () => {
    const dates = ['2026-11-14', '2026-11-03', '2026-12-02', '2026-10-30'];
    await same({
      old: (db) => oldFetchClosedDaysUpTo(db, CLUB, dates),
      next: (db) => fetchClosedDaysUpTo(db, CLUB, dates),
    });
  });

  it("Settings' internet payment day: the same day, or the same error", async () => {
    await same({
      old: (db) => oldInternetPaymentDay(() => db, CLUB),
      next: async (db) => {
        const { day, error } = await fetchClubInternetPaymentDaySetting(db, CLUB);
        return error ? { error } : { day };
      },
    });
  });

  it("the Team page's rows, the Team badge's count and the shell's own profile", async () => {
    await same({ old: (db) => oldFetchTeam(() => db), next: (db) => fetchTeamRows(db) });
    await same({ old: (db) => oldLoadPendingCount(() => db), next: (db) => fetchPendingAccessCount(db) });
    await same({ old: async (db) => oldOwnProfile(db, USER), next: async (db) => fetchOwnProfile(db, USER) });
  });

  it("the assistant's access check", async () => {
    await same({
      old: async (db) => oldAssistantMembership(db, CLUB, USER),
      next: async (db) => fetchClubMembershipAccess(db, CLUB, USER),
    });
  });

  it("the API routes' lookups around their writes", async () => {
    const cases: Array<[keyof typeof OLD_LOOKUPS, (db: SupabaseClient) => PromiseLike<unknown>]> = [
      ['dailyCashIncomes', (db) => lookupDailyCashEntryIncomes(db, CLUB, 'c1')],
      ['dailyCashWithComment', (db) => lookupDailyCashEntryWithComment(db, CLUB, 'c2')],
      ['exchange', (db) => lookupMoneyExchange(db, CLUB, 'x1')],
      ['exchangeForNotice', (db) => lookupMoneyExchangeForNotice(db, CLUB, 'x2')],
      ['expense', (db) => lookupExpense(db, CLUB, 'e1')],
      ['reserveEntryDate', (db) => lookupReserveEntryDate(db, CLUB, 'r1')],
      ['reserveEntry', (db) => lookupReserveEntry(db, CLUB, 'r2')],
      ['dayCollections', (db) => lookupDayCollections(db, CLUB, '2026-11-14')],
      ['storedCollection', (db) => lookupStoredCollection(db, CLUB, 'q1', 'cash')],
    ];
    const ids: Record<string, string[]> = {
      dailyCashIncomes: ['c1'], dailyCashWithComment: ['c2'], exchange: ['x1'], exchangeForNotice: ['x2'], expense: ['e1'],
      reserveEntryDate: ['r1'], reserveEntry: ['r2'], dayCollections: ['2026-11-14'], storedCollection: ['q1', 'cash'],
    };
    for (const [name, next] of cases) {
      const old = OLD_LOOKUPS[name] as (db: SupabaseClient, clubId: string, ...args: string[]) => PromiseLike<unknown>;
      await same({ old: async (db) => old(db, CLUB, ...ids[name]), next: async (db) => next(db) });
    }
  });

  it("the staff notice's rows of a new shortage charge", async () => {
    await same({
      old: (db) => oldShortageNoticeRows(db, CLUB, { chargeId: 'g1', employeeId: 'm1' }),
      next: (db) => fetchShortageChargeNoticeRows(db, CLUB, 'g1', 'm1'),
    });
  });
});
