import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every figure is read in one place (a repository) and computed in one place
 * (a use case); see "Repositories and use cases" in
 * docs/agents/architecture.md and docs/plans/unified-repositories-use-cases.md.
 *
 * Today's tree predates that, so each rule has an allowance: the files that
 * break it now and how many times. The allowance is a ratchet. A file that
 * breaks a rule more often, or a new file that breaks it, fails. A file that
 * breaks it less often fails too until its allowance is lowered (or removed
 * at zero), so the numbers only ever go down and always match the tree.
 */
const SRC = join(__dirname, '..');

/** Application source: tests, test-only `__tests__` helpers (the agreement harness builds its own clients) and messages are not. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'messages' || name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const FILES = sourceFiles(SRC).map((path) => ({
  file: relative(SRC, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

const under = (file: string, dirs: readonly string[]) => dirs.some((dir) => file.startsWith(dir));

/** The import statements of a file: what each names and the module it comes from. */
function importsOf(text: string): { names: string[]; typeOnly: boolean; source: string }[] {
  const found: { names: string[]; typeOnly: boolean; source: string }[] = [];
  for (const match of text.matchAll(/^\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/gm)) {
    const braces = /\{([^}]*)\}/.exec(match[2]);
    const names = (braces ? braces[1].split(',') : [])
      .map((part) => part.trim())
      .filter((part) => part && !part.startsWith('type '))
      .map((part) => part.split(/\s+as\s+/)[0].trim());
    found.push({ names, typeOnly: Boolean(match[1]), source: match[3] });
  }
  for (const match of text.matchAll(/\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    found.push({ names: [], typeOnly: false, source: match[1] });
  }
  return found;
}

// R1: a table or RPC is named only in the repository layer (and API routes, which write).
const R1_HOMES = ['lib/repositories/', 'lib/supabase/', 'app/api/'];

/** `.from(...)` and `.rpc(...)` calls on a Supabase client; `Array.from`, `Buffer.from` and storage buckets are not. */
function countDatabaseCalls(text: string): number {
  let count = 0;
  for (const match of text.matchAll(/([\w$\])]*)\s*\.(from|rpc)\(/g)) {
    const receiver = match[1];
    if (/^[A-Z]/.test(receiver) || receiver === 'storage') continue;
    count += 1;
  }
  return count;
}

const R1_ALLOWED: Record<string, number> = {
  'app/(dashboard)/bar-money-details/BarMoneyDetailsPage.tsx': 3,
  // The two writes (save_closing_stock_counts and record_stock_write_off, CLS); its reads go through src/lib/closingStock.ts and the stock readers.
  'app/(dashboard)/closing-stock/ClosingStockPage.tsx': 2,
  // The new day's insert (a write, CASH-R26); the day's entry is read through repositories/dailyCash.ts.
  'app/(dashboard)/daily-cash/DailyCashPage.tsx': 1,
  // The two inserts (writes: a debt and a payment, DEBT-R07, DEBT-R08); every read goes through usecases/debts.ts.
  'app/(dashboard)/debts/DebtsPage.tsx': 2,
  'app/(dashboard)/game-club-money-details/GameClubMoneyDetailsPage.tsx': 3,
  'app/(dashboard)/money-taken/MoneyTakenPage.tsx': 3,
  // The product edits (writes: update, insert and its pre-sort_order retry, the soft delete); the catalog and its sales are read through repositories.
  'app/(dashboard)/products/ProductsPage.tsx': 4,
  'app/(dashboard)/promotions/PromotionsPage.tsx': 3,
  'app/(dashboard)/settings/ExpensePresetsSection.tsx': 1,
  'app/(dashboard)/settings/SettingsPageClient.tsx': 6,
  'app/(dashboard)/showcase/BrandSettingsCard.tsx': 1,
  'app/(dashboard)/showcase/ShowcasePage.tsx': 4,
  'app/(dashboard)/showcase/games/GameLibraryPage.tsx': 3,
  // delete_stock_purchase (a write, PUR); the history, spending, filter catalog and sales are read through usecases/inventory.ts.
  'app/(dashboard)/stock-purchase/StockPurchasePage.tsx': 1,
  'app/(dashboard)/team/useTeamMembers.ts': 6,
  // Kept on purpose: the checklist reads today's tables itself to cross-check the daily report's path (TCHK-R09).
  'app/(dashboard)/test-checklist/TestChecklistPage.tsx': 6,
  // record_stock_write_off (a write, WO); the ledger is read through usecases/inventory.ts.
  'app/(dashboard)/write-offs/WriteOffsPage.tsx': 1,
  'components/expense-presets/useExpensePresetForm.tsx': 3,
  'components/layout/DashboardShell.tsx': 1,
  'components/layout/usePendingTeamCount.ts': 3,
  'lib/assistant/access.ts': 1,
  'lib/closedDayCollect.ts': 2,
  'lib/googleBusiness/reviewDigestRows.ts': 6,
  'lib/googleBusiness/server.ts': 3,
  // The notice queue's writes (claim_activity_notices, release_activity_notices, expire_activity_notices: TG-R38, TG-R43); the names it mentions are read through repositories/telegram.ts.
  'lib/telegram/activityDelivery.ts': 3,
  // set_money_exchange_telegram_message (a write: the exchange's message id).
  'lib/telegram/exchangeDelivery.ts': 1,
  // owner_bot_redeem_link_code_limited (a write: linking, TG-R47); the link and club reads go through repositories/ownerBot.ts.
  'lib/telegram/ownerBot/accounts.ts': 1,
  // The day's state machine (owner_bot_today, owner_bot_button, owner_bot_pick, ...) through one `call`, and owner_bot_prompt_sent: the bot's write path (TG-R48 to TG-R52).
  'lib/telegram/ownerBot/actions.ts': 2,
  // The morning message's claim, finish and release (rpcOrThrow, a write: TG-R39); the owners are read through repositories/ownerBot.ts.
  'lib/telegram/ownerBot/morning.ts': 1,
  // The delivery ledger's writes (begin, claim and complete a delivery: TG-R07 to TG-R09); its settled dates are read through repositories/telegram.ts.
  'lib/telegram/reportDelivery.ts': 3,
};

// R2: an API route reads a finance ledger only through a repository.
const FINANCE_LEDGERS = [
  'daily_cash_entries',
  'daily_stock_counts',
  'stock_purchases',
  'expenses',
  'new_debts',
  'debt_payments',
  'money_exchanges',
  'money_collections',
  'daily_cash_collections',
  'owner_withdrawals',
  'owner_profit_carryovers',
  'owner_reserve_entries',
  'cash_shortages',
  'stock_shortage_charges',
  'stock_shortage_charge_lines',
  'salary_entries',
  'salary_rates',
] as const;
const LEDGER_SET = new Set<string>(FINANCE_LEDGERS);

/** Reads (`.from(<ledger>).select(`) of a finance ledger; a write that selects its result starts with insert/update. */
function countLedgerReads(text: string): number {
  let count = 0;
  for (const match of text.matchAll(/\.from\(([^)]*)\)\s*\.select\(/g)) {
    const tables = [...match[1].matchAll(/['"`](\w+)['"`]/g)].map((name) => name[1]);
    if (tables.some((table) => LEDGER_SET.has(table))) count += 1;
  }
  return count;
}

const R2_ALLOWED: Record<string, number> = {
  'app/api/collections/route.ts': 1,
  'app/api/daily-cash/route.ts': 2,
  'app/api/exchanges/route.ts': 2,
  'app/api/expenses/route.ts': 3,
  'app/api/money-collections/route.ts': 1,
  'app/api/reserve/exchange/route.ts': 1,
  'app/api/reserve/route.ts': 2,
  'app/api/stock-shortage-charges/route.ts': 2,
};

// R3: the figure functions are called by use cases (and formulas), never by pages, components or other readers.
const R3_HOMES = ['lib/usecases/', 'lib/calculations/'];
const FIGURE_FUNCTIONS = new Set([
  'calculateSalaries',
  'calculateDashboardTotals',
  'calculateFinancialReportTotals',
  // The one totals formula both of the above are built on (slice 3a).
  'buildClubMoney',
  'buildMoneyReport',
  // Reports' whole-period report over buildMoneyReport (slice 2): a page gets it from loadMoneyReport.
  'buildPeriodMoneyReport',
  // The day and month report pages' figures (slice 3b): a page gets them from loadDailyReport / loadMonthlyReport.
  'buildDailyReport',
  'buildMonthlyReport',
  // The reserve's figures (slice 4a): a surface gets them from loadReserve / useReserve, or buildReserveView over ledgers it already read.
  'reserveBalances',
  'reserveHoldingsOn',
  // Collected money held (slice 4b): a surface gets it from buildMoneyWhereabouts / buildCollectedView over moves it read.
  'collectedHeldNow',
  'collectedOutOfTillOn',
  'calculateAvailableMoneyByMonth',
  'debtsOpenAsOf',
]);
const isFigureFunction = (name: string) => FIGURE_FUNCTIONS.has(name) || name.startsWith('calculateInventoryValue');

/** Figure functions a file imports (or re-exports) by name. */
function countFigureImports(text: string): number {
  return importsOf(text)
    .filter((entry) => !entry.typeOnly)
    .reduce((sum, entry) => sum + entry.names.filter(isFigureFunction).length, 0);
}

const R3_ALLOWED: Record<string, number> = {
  // Kept on purpose: the day summary is computed from the form's unsaved total (CASH-R08), so it calls the shared formula itself.
  'app/(dashboard)/daily-cash/DailyCashPage.tsx': 1,
  // Kept on purpose: the direct side of the profit cross-check over today's own table rows (TCHK-R09); the report side is loadDailyReport.
  'app/(dashboard)/test-checklist/TestChecklistPage.tsx': 1,
  'lib/telegram/dailyFinanceReport.ts': 1,
};

// R4: use cases and repositories take the client as an argument; they never build one. No allowance.
const R4_SCOPE = ['lib/usecases/', 'lib/repositories/'];

/** Imports of a Supabase client factory: the app's browser, server or service client, or a factory package. */
function clientFactoryImports(text: string): string[] {
  return importsOf(text)
    .filter((entry) => !entry.typeOnly && (
      /(^|\/)supabase\/(client|server|service)(\.ts)?$/.test(entry.source)
      || entry.source === '@supabase/ssr'
      || (entry.source === '@supabase/supabase-js' && entry.names.includes('createClient'))
    ))
    .map((entry) => entry.source);
}

function countsOver(dirs: { scope?: readonly string[]; exempt?: readonly string[] }, count: (text: string) => number): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { file, text } of FILES) {
    if (dirs.scope && !under(file, dirs.scope)) continue;
    if (dirs.exempt && under(file, dirs.exempt)) continue;
    const n = count(text);
    if (n > 0) counts[file] = n;
  }
  return counts;
}

/** Files over their allowance, and allowances the tree no longer needs. */
function ratchet(counts: Record<string, number>, allowed: Record<string, number>) {
  const over = Object.entries(counts)
    .filter(([file, n]) => n > (allowed[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} (allowed ${allowed[file] ?? 0})`);
  const stale = Object.entries(allowed)
    .filter(([file, max]) => (counts[file] ?? 0) < max)
    .map(([file, max]) => `${file}: ${counts[file] ?? 0} (allowed ${max}; lower the allowance${counts[file] ? '' : ' or remove the line'})`);
  return { over, stale };
}

const RULES = [
  {
    id: 'R1',
    what: 'a .from()/.rpc() call outside src/lib/repositories, src/lib/supabase and src/app/api',
    counts: countsOver({ exempt: R1_HOMES }, countDatabaseCalls),
    allowed: R1_ALLOWED,
  },
  {
    id: 'R2',
    what: 'an API route reading a finance ledger table itself',
    counts: countsOver({ scope: ['app/api/'] }, countLedgerReads),
    allowed: R2_ALLOWED,
  },
  {
    id: 'R3',
    what: 'a figure function imported outside src/lib/usecases and src/lib/calculations',
    counts: countsOver({ exempt: R3_HOMES }, countFigureImports),
    allowed: R3_ALLOWED,
  },
];

/** Imports of a test-only helper (a path through a `__tests__` folder), which the scan above skips. */
function testOnlyImports(text: string): string[] {
  return importsOf(text).map((entry) => entry.source).filter((source) => /(^|\/)__tests__(\/|$)/.test(source));
}

describe('repositories and use cases', () => {
  for (const rule of RULES) {
    it(`${rule.id}: no file adds ${rule.what}`, () => {
      expect(ratchet(rule.counts, rule.allowed).over).toEqual([]);
    });

    it(`${rule.id}: the allowance matches the tree (lower it when a file improves)`, () => {
      expect(ratchet(rule.counts, rule.allowed).stale).toEqual([]);
    });
  }

  it('R4: use cases and repositories never import a Supabase client factory', () => {
    const offenders = FILES
      .filter(({ file }) => under(file, R4_SCOPE))
      .flatMap(({ file, text }) => clientFactoryImports(text).map((source) => `${file}: ${source}`));
    expect(offenders).toEqual([]);
  });

  it('no application file imports a test-only `__tests__` helper (the scan skips those folders)', () => {
    const offenders = FILES.flatMap(({ file, text }) => testOnlyImports(text).map((source) => `${file}: ${source}`));
    expect(offenders).toEqual([]);
  });
});

describe('architecture guard matchers', () => {
  it('R1 counts Supabase calls across lines and skips Array.from, Buffer.from and storage buckets', () => {
    const text = [
      "const { data } = await supabase",
      "  .from('expenses')",
      "  .select('id');",
      "await db.rpc('get_money_report_snapshot', args);",
      "await supabase.from(table).select(columns);",
      "Array.from(rows); Buffer.from(`Bearer ${secret}`); supabase.storage.from(BUCKET).upload(path);",
    ].join('\n');
    expect(countDatabaseCalls(text)).toBe(3);
  });

  it('R2 counts ledger reads, including a table picked by a ternary, but not writes or other tables', () => {
    const text = [
      "await supabase.from('expenses').select('id').eq('club_id', clubId);",
      "await supabase.from(kind === 'entry' ? 'salary_entries' : 'salary_rates').select('id');",
      "await supabase.from('expenses').insert(row).select('id');",
      "await supabase.from('club_memberships').select('role');",
    ].join('\n');
    expect(countLedgerReads(text)).toBe(2);
  });

  it('R3 counts figure functions in multi-line and aliased imports, not types or other names', () => {
    const text = [
      'import {',
      '  buildMoneyReport,',
      '  calculateInventoryValueFromLatestStockCounts as counted,',
      '  type MoneyReport,',
      '  withCollectedPaidExpenses,',
      "} from '@/lib/calculations/moneyReport';",
      "import type { reserveBalances } from '@/lib/calculations/ownerReserve';",
    ].join('\n');
    expect(countFigureImports(text)).toBe(2);
  });

  it('the ratchet fails a rise, a new offender and an allowance left higher than the tree', () => {
    expect(ratchet({ 'a.ts': 3, 'new.ts': 1 }, { 'a.ts': 2 }).over).toEqual([
      'a.ts: 3 (allowed 2)',
      'new.ts: 1 (allowed 0)',
    ]);
    expect(ratchet({ 'a.ts': 1 }, { 'a.ts': 2, 'gone.ts': 1 }).stale).toEqual([
      'a.ts: 1 (allowed 2; lower the allowance)',
      'gone.ts: 0 (allowed 1; lower the allowance or remove the line)',
    ]);
    expect(ratchet({ 'a.ts': 2 }, { 'a.ts': 2 })).toEqual({ over: [], stale: [] });
  });

  it('finds an import of a __tests__ helper, static or dynamic, and nothing else', () => {
    expect(testOnlyImports([
      "import { startAgreementClub } from './__tests__/agreementClub';",
      "const club = await import('@/lib/usecases/__tests__/agreementClub');",
      "import { fetchAllRows } from '@/lib/supabase/pagination';",
      "import { buildTests } from './testsHelpers';",
    ].join('\n'))).toEqual(['./__tests__/agreementClub', '@/lib/usecases/__tests__/agreementClub']);
  });

  it('R4 flags a client factory but not a client type', () => {
    expect(clientFactoryImports([
      "import { createClient } from '@/lib/supabase/client';",
      "import { createServiceClient } from '../supabase/service';",
      "import { createServerClient } from '@supabase/ssr';",
      "import type { SupabaseClient } from '@supabase/supabase-js';",
      "import { fetchAllRows } from '@/lib/supabase/pagination';",
    ].join('\n'))).toEqual(['@/lib/supabase/client', '../supabase/service', '@supabase/ssr']);
  });
});
