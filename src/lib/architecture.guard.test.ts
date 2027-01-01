import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every figure is read in one place (a repository) and computed in one place
 * (a use case); see "Repositories and use cases" in
 * docs/agents/architecture.md and docs/plans/unified-repositories-use-cases.md.
 *
 * Slice 9 closed the ratchet. R1 lists, file by file and call by call, the
 * writes that stay outside the repository layer and the few reads kept there
 * on purpose (each with its reason); a file's database calls must match its
 * lists exactly, so a new read fails wherever it is written. R2 has no
 * allowance. R3 keeps two files that call a figure formula on purpose. The
 * R2 and R3 allowances are a ratchet: a file that breaks a rule more often,
 * or a new file that breaks it, fails; a file that breaks it less often fails
 * too until its allowance is lowered (or removed at zero). R5 has no
 * allowance: the bar's primitives are imported only by the one bar function,
 * calculations/barSummary.ts. R6 has none either: a bar day is read, built and
 * saved only through usecases/barDay.ts and barDaySave.ts. The ESLint rules in
 * eslint.config.mjs flag the same reads, figure imports, bar primitives and
 * steps of the bar day in the editor.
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

/** Where a `.from(`/`.rpc(` call's argument list ends (its matching parenthesis, skipping strings). */
function closingParen(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

/**
 * Every `.from(...)` and `.rpc(...)` call on a Supabase client, as
 * `<table>.<first chained method>` (`expenses.select`, `products.update`) or
 * `rpc <name>`; a table or function named by a variable keeps the expression
 * (`table.update`, `rpc name`). `Array.from`, `Buffer.from` and storage
 * buckets are not calls on the database.
 */
/** Receivers whose `.from(` is not a database call. Any other name, capitalised or not, counts as a client. */
const NOT_DATABASE = new Set(['Array', 'Buffer', 'Object', 'Promise', 'Uint8Array', 'Uint8ClampedArray', 'Float64Array', 'Set', 'Map', 'storage']);

function databaseCalls(text: string): string[] {
  const calls: string[] = [];
  for (const match of text.matchAll(/([\w$\])]*)\s*\.(from|rpc)\(/g)) {
    const receiver = match[1];
    if (NOT_DATABASE.has(receiver)) continue;
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen(text, open);
    const args = text.slice(open + 1, close);
    const name = /^\s*['"`](\w+)['"`]/.exec(args)?.[1] ?? args.split(',')[0].trim();
    if (match[2] === 'rpc') {
      calls.push(`rpc ${name}`);
      continue;
    }
    const method = /^\s*\.\s*(\w+)/.exec(text.slice(close + 1))?.[1] ?? '';
    calls.push(`${name}.${method}`);
  }
  return calls;
}

/** RPCs that only read (the browser read cache's list, `READ_ONLY_RPCS` in src/lib/supabase/readCache.ts). */
const READ_ONLY_RPCS = new Set(
  [...readFileSync(join(SRC, 'lib/supabase/readCache.ts'), 'utf8').matchAll(/^\s*'(\w+)',$/gm)].map((match) => match[1]),
);

/** A call that changes data: an insert, update, upsert or delete, or an RPC the read cache does not list as a read. */
function isWrite(call: string): boolean {
  if (call.startsWith('rpc ')) {
    const name = call.slice(4);
    // The same prefixes ESLint treats as read RPCs, so a read cannot be listed as a write.
    return !READ_ONLY_RPCS.has(name) && !/^(get|count|list|current)_/.test(name);
  }
  return /\.(insert|update|upsert|delete)$/.test(call);
}

/**
 * R1 writes: every database call outside the repository layer is one of these
 * writes, listed per file call by call and checked exactly, so a new read
 * (or a new write) in any of these files fails until it is moved or listed.
 * Writes stay where they are: each is the page's or module's own save, with
 * its own error handling. Reads go through a repository; there is no read
 * allowance except the few kept below.
 */
const R1_WRITES: Record<string, string[]> = {
  // The new day's insert (CASH-R26); the day's entry is read through repositories/dailyCash.ts.
  'app/(dashboard)/daily-cash/DailyCashPage.tsx': ['daily_cash_entries.insert'],
  // A new debt and a debt payment (DEBT-R07, DEBT-R08); every read goes through usecases/debts.ts.
  'app/(dashboard)/debts/DebtsPage.tsx': ['new_debts.insert', 'debt_payments.insert'],
  // Carrying a month's profit over (OWN).
  'app/(dashboard)/money-taken/MoneyTakenPage.tsx': ['rpc carry_owner_profit_to_next_month'],
  // Undoing a carryover and deleting a withdrawal, from the history tab (OWN-R47, OWN-R64).
  'app/(dashboard)/money-taken/history/OwnerProfitHistoryPage.tsx': ['rpc delete_owner_profit_carryover', 'owner_withdrawals.delete'],
  // A product's edit, its insert and the pre-sort_order retry of the insert, its tech card (263), and the soft delete.
  'app/(dashboard)/products/ProductsPage.tsx': ['products.update', 'products.insert', 'products.insert', 'rpc set_product_recipe', 'products.update'],
  // A promotion's edit, insert and delete.
  'app/(dashboard)/promotions/PromotionsPage.tsx': ['promotions.update', 'promotions.insert', 'promotions.delete'],
  // Archiving an expense plan.
  'app/(dashboard)/settings/ExpensePresetsSection.tsx': ['expense_presets.update'],
  // A new club (create_club_with_owner) and the club's details, business-day start, payment methods and internet payment day.
  'app/(dashboard)/settings/SettingsPageClient.tsx': ['rpc create_club_with_owner', 'clubs.update', 'clubs.update', 'clubs.update', 'clubs.update'],
  // The showcase brand's save.
  'app/(dashboard)/showcase/BrandSettingsCard.tsx': ['showcase_brands.upsert'],
  // The showcase settings' save and an editor item's update, insert and delete (its table picked by the item's kind).
  'app/(dashboard)/showcase/ShowcasePage.tsx': ['club_showcases.upsert', 'table.update', 'table.insert', 'EDITOR_TABLE[editor.kind].delete'],
  // The game library's additions and removals, and a new game.
  'app/(dashboard)/showcase/games/GameLibraryPage.tsx': ['showcase_games.insert', 'showcase_games.delete', 'showcase_games.insert'],
  // delete_stock_purchase (PUR); the history, spending, filter catalog and sales are read through usecases/inventory.ts.
  'app/(dashboard)/stock-purchase/StockPurchasePage.tsx': ['rpc delete_stock_purchase'],
  // Granting access, changing a role, removing access and saving page access; the rows are read through repositories/team.ts.
  'app/(dashboard)/team/useTeamMembers.ts': ['club_memberships.insert', 'club_memberships.update', 'club_memberships.delete', 'club_memberships.update'],
  // An expense plan's edit and insert; its terms lock is read through supabase/expensePresets.ts.
  'components/expense-presets/useExpensePresetForm.tsx': ['expense_presets.update', 'expense_presets.insert'],
  // save_closing_stock_counts (the day's count, CLS-R30); a count or write-off of one product is saved by lib/stockWriteOffs.ts.
  'lib/barDaySave.ts': ['rpc save_closing_stock_counts'],
  // collect_day_money for a closed day; the till and the closed days are read through the repositories.
  'lib/closedDayCollect.ts': ['rpc collect_day_money'],
  // The review digest's completion, resend and release marks.
  'lib/googleBusiness/reviewDigestRows.ts': ['google_review_digests.update', 'google_review_digests.update', 'google_review_digests.update'],
  // The write-off dialog's save (WO-R20), shared by Write-offs and Closing Stock: a count, with the day's sales or without, or an expired item or a removal.
  'lib/stockWriteOffs.ts': ['rpc record_stock_write_off', 'rpc record_stock_count_with_sales', 'rpc record_stock_count'],
  // The notice queue (release, claim and expire: TG-R38, TG-R43); the names it mentions are read through repositories/telegram.ts.
  'lib/telegram/activityDelivery.ts': ['rpc release_activity_notices', 'rpc claim_activity_notices', 'rpc expire_activity_notices'],
  // The exchange's message id.
  'lib/telegram/exchangeDelivery.ts': ['rpc set_money_exchange_telegram_message'],
  // Linking a Telegram account (TG-R47); the link and club reads go through repositories/ownerBot.ts.
  'lib/telegram/ownerBot/accounts.ts': ['rpc owner_bot_redeem_link_code_limited'],
  // The owner bot's state machine through one `call` (owner_bot_today, which inserts and renews the day's button rows,
  // owner_bot_button, owner_bot_pick, owner_bot_ask_amount, owner_bot_answer_amount, owner_bot_confirm_any,
  // owner_bot_undo_any: TG-R48 to TG-R52) and owner_bot_prompt_sent. owner_bot_button only reads, but it shares
  // `call`'s error mapping with the writes, so it stays with them.
  'lib/telegram/ownerBot/actions.ts': ['rpc name', 'rpc owner_bot_prompt_sent'],
  // The morning message's claim, finish and release through rpcOrThrow (TG-R39); the owners are read through repositories/ownerBot.ts.
  'lib/telegram/ownerBot/morning.ts': ['rpc name'],
  // The outbox of the club group's messages about a day's online payments (240, TG-R69 to TG-R72); its rows are read through
  // repositories/paymentDays.ts and the totals through usecases/onlinePayments.ts.
  'lib/telegram/paymentDayDelivery.ts': [
    'rpc settle_payment_day_message', 'rpc release_payment_day_message', 'rpc claim_payment_day_message',
    'rpc queue_late_payment_day', 'rpc expire_payment_day_messages',
  ],
  // Linking a payments group to a club, telling the admin about a new payment service, and saving the bots' messages
  // (238, TG-R64 to TG-R66); the totals are read through usecases/onlinePayments.ts.
  'lib/telegram/paymentsBot/link.ts': ['rpc payments_bot_link_group'],
  // One place among a group's answers of the last minute (242, TG-R79).
  'lib/telegram/paymentsBot/groupPayments.ts': ['rpc payments_bot_claim_group_reply'],
  'lib/telegram/paymentsBot/notices.ts': ['rpc payments_bot_claim_service_notices', 'rpc payments_bot_release_service_notice'],
  // The day's one message about a failed page (SHELL-R69); its recipients are read through repositories/ownerBot.ts.
  'lib/telegram/paymentsBot/pageFailures.ts': ['rpc claim_page_failure_notice', 'rpc release_page_failure_notice'],
  // Saving past payments from a file on the owner's Mac (241, TG-R75).
  'lib/telegram/paymentsBot/historyImport.ts': ['rpc payments_bot_import'],
  'lib/telegram/paymentsBot/save.ts': ['rpc payments_bot_save', 'rpc payments_bot_migrate_group'],
  // A terminal report's photo sent to a club's group: taken once, what was read, the bot's reply and who approved,
  // denied or took it back (docs/plans/terminal-report-photos.md); it is read through repositories/terminalReports.ts.
  'lib/telegram/terminalReports/save.ts': [
    'terminal_report_photos.insert', 'terminal_report_readings.insert', 'terminal_report_photos.update',
    'terminal_report_photos.update', 'terminal_report_photos.update', 'rpc terminal_report_approve_photo', 'terminal_report_photos.update',
    'rpc terminal_report_withdraw_photo',
  ],
  // The delivery ledger (begin, claim and complete a delivery: TG-R07 to TG-R09); its settled dates are read through repositories/telegram.ts.
  'lib/telegram/reportDelivery.ts': ['rpc begin_telegram_report_dispatch', 'rpc claim_telegram_report_delivery', 'rpc complete_telegram_report_delivery'],
};

/** The calls of a dynamic name: `rpc name` is a write through a shared helper, never a read. */
const DYNAMIC_WRITES = new Set(['rpc name', 'table.update', 'table.insert', 'EDITOR_TABLE[editor.kind].delete']);

/**
 * R1 reads kept outside the repository layer on purpose, each with its reason,
 * checked exactly like the writes. None reads a figure for a screen.
 */
const R1_READS_KEPT: Record<string, string[]> = {
  // The test checklist reads today's tables itself to cross-check the daily report's path (TCHK-R09).
  'app/(dashboard)/test-checklist/TestChecklistPage.tsx': [
    'daily_cash_entries.select',
    'daily_stock_counts.select',
    'stock_purchases.select',
    'expenses.select',
    'new_debts.select',
    'new_debts.select',
  ],
  // The Google review digest's own store (no figure): its reads sit beside the writes above in one module, which
  // the review-reply cron, the daily report and their tests use (and mock) as one.
  'lib/googleBusiness/reviewDigestRows.ts': ['google_review_digests.select', 'google_review_digests.select', 'google_review_digests.select'],
  // The Google routes' authorization (current_user_club_role and current_user_can_access_club_feature, as the
  // signed-in user) and the connection row with its encrypted refresh token, read through a service client the
  // module builds itself; a repository may not build a client (R4). No figure.
  'lib/googleBusiness/server.ts': ['rpc current_user_club_role', 'rpc current_user_can_access_club_feature', 'google_business_connections.select'],
};

const sorted = (calls: readonly string[]) => [...calls].sort();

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

// No allowance: every API route's ledger lookup goes through a repository (slice 9: repositories/entryLookups.ts).
const R2_ALLOWED: Record<string, number> = {};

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
  // Debts (slice 6): what is still owed and the Telegram report's debts as of a day.
  'debtsStillOwed',
  'calculateOutstandingDebtsAsOf',
  // The stock value, live or counted, and the low-stock count (slice 7).
  'buildInventoryValue',
  'lowStockAlertCount',
  // Owner profit's balances (slice 5a) and where the money is on a day (slice 4b).
  'buildOwnerProfitBalances',
  'buildMoneyWhereabouts',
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
};

// R5: the bar's primitives are steps of the one bar function (docs/plans/one-bar-use-case.md): every other
// file takes its bar figures from buildBarSummary (src/lib/calculations/barSummary.ts). No allowance.
const BAR_PRIMITIVES = new Set(['calculateBarMoney', 'calculateBarMoneyLeft', 'sumBarSales', 'sumStockPurchaseCost']);
const R5_HOME = ['lib/calculations/barSummary.ts'];

/** Bar primitives a file imports (or re-exports) by name. */
function countBarPrimitiveImports(text: string): number {
  return importsOf(text)
    .filter((entry) => !entry.typeOnly)
    .reduce((sum, entry) => sum + entry.names.filter((name) => BAR_PRIMITIVES.has(name)).length, 0);
}

// R6: a bar day's rows are built, and what a save sends is worked out, in one place (docs/plans/bar-day-use-case.md).
// Pages take the day from loadBarDay or loadWriteOffRows and save it with planBarDaySave and saveBarDay. No allowance.
const BAR_DAY_STEPS = new Set([
  'loadClosingStockDay', 'buildEditableClosingStockRows', 'buildClosingDayRecipes', 'buildSavedBarDayRows', 'buildBarDay',
  'savedCountFingerprints', 'calculatePurchaseCostsByProduct', 'applyClosingStockDraft',
  'closingStockRowsToSave', 'validateClosingStockRows', 'fetchSavedCountValues', 'staleClosingStockProductIds', 'buildClosingStockUpserts',
]);
const R6_HOMES = [
  'lib/closingStock.ts', 'lib/closingStockRecipes.ts', 'lib/supabase/closingStockQueries.ts',
  'lib/calculations/barDayView.ts', 'lib/usecases/barDay.ts', 'lib/barDaySave.ts',
];

/** Steps of the bar day a file imports (or re-exports) by name. */
function countBarDayStepImports(text: string): number {
  return importsOf(text)
    .filter((entry) => !entry.typeOnly)
    .reduce((sum, entry) => sum + entry.names.filter((name) => BAR_DAY_STEPS.has(name)).length, 0);
}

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
  {
    id: 'R5',
    what: 'a bar primitive (calculateBarMoney, calculateBarMoneyLeft, sumBarSales, sumStockPurchaseCost) imported outside calculations/barSummary.ts',
    counts: countsOver({ exempt: R5_HOME }, countBarPrimitiveImports),
    allowed: {} as Record<string, number>,
  },
  {
    id: 'R6',
    what: 'a step of building or saving a bar day imported outside usecases/barDay.ts and barDaySave.ts',
    counts: countsOver({ exempt: R6_HOMES }, countBarDayStepImports),
    allowed: {} as Record<string, number>,
  },
];

/** Imports of a test-only helper (a path through a `__tests__` folder), which the scan above skips. */
function testOnlyImports(text: string): string[] {
  return importsOf(text).map((entry) => entry.source).filter((source) => /(^|\/)__tests__(\/|$)/.test(source));
}

describe('repositories and use cases', () => {
  const outside = FILES.filter(({ file }) => !under(file, R1_HOMES));

  it('R1: outside src/lib/repositories, src/lib/supabase and src/app/api a file calls the database only for its listed writes and kept reads', () => {
    const offenders = outside
      .map(({ file, text }) => ({ file, calls: sorted(databaseCalls(text)) }))
      .filter(({ file, calls }) => JSON.stringify(calls) !== JSON.stringify(sorted([...(R1_WRITES[file] ?? []), ...(R1_READS_KEPT[file] ?? [])])))
      .map(({ file, calls }) => `${file}: ${calls.join(', ') || 'no database call'}`);
    expect(offenders).toEqual([]);
  });

  it('R1: every listed write is a write and every kept read a read, in a file outside the repository layer', () => {
    const misfiled = [
      ...Object.entries(R1_WRITES).flatMap(([file, calls]) => calls
        .filter((call) => !isWrite(call) && !DYNAMIC_WRITES.has(call))
        .map((call) => `${file}: ${call} is listed as a write`)),
      // A kept table call must be a select; a kept RPC is a lookup the read cache need not list (an access check).
      ...Object.entries(R1_READS_KEPT).flatMap(([file, calls]) => calls
        .filter((call) => !call.startsWith('rpc ') && !call.endsWith('.select'))
        .map((call) => `${file}: ${call} is listed as a read`)),
      ...[...Object.keys(R1_WRITES), ...Object.keys(R1_READS_KEPT)]
        .filter((file) => under(file, R1_HOMES) || !FILES.some((entry) => entry.file === file))
        .map((file) => `${file}: not a file outside the repository layer`),
    ];
    expect(misfiled).toEqual([]);
  });

  for (const rule of RULES) {
    it(`${rule.id}: no file adds ${rule.what}`, () => {
      expect(ratchet(rule.counts, rule.allowed).over).toEqual([]);
    });

    it(`${rule.id}: the allowance matches the tree (lower it when a file improves)`, () => {
      expect(ratchet(rule.counts, rule.allowed).stale).toEqual([]);
    });
  }

  it('R6: only barDaySave.ts calls save_closing_stock_counts, API routes and repositories included', () => {
    const callers = FILES.filter(({ text }) => databaseCalls(text).includes('rpc save_closing_stock_counts')).map(({ file }) => file);
    expect(callers).toEqual(['lib/barDaySave.ts']);
  });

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
  it('R1 names Supabase calls across lines and skips Array.from, Buffer.from and storage buckets', () => {
    const text = [
      "const { data } = await supabase",
      "  .from('expenses')",
      "  .select('id');",
      "await db.rpc('get_money_report_snapshot', args);",
      "await supabase.from(table).select(columns);",
      "await createClient().from('products').update({ name: f('x)') }).eq('id', id);",
      "await supabase.rpc(name, args);",
      "Array.from(rows); Buffer.from(`Bearer ${secret}`); supabase.storage.from(BUCKET).upload(path);",
    ].join('\n');
    expect(databaseCalls(text)).toEqual(['expenses.select', 'rpc get_money_report_snapshot', 'table.select', 'products.update', 'rpc name']);
  });

  it('R1 tells writes from reads: inserts, updates, upserts, deletes and RPCs the read cache does not list', () => {
    expect(['expenses.insert', 'products.update', 'showcase_brands.upsert', 'owner_withdrawals.delete', 'rpc collect_money', 'rpc collect_day_money'].every(isWrite)).toBe(true);
    expect(['expenses.select', 'rpc get_money_report_snapshot', 'rpc count_pending_access_requests'].some(isWrite)).toBe(false);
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

  it('R5 counts the bar primitives a file imports, not their types or the bar function', () => {
    const text = [
      'import {',
      '  calculateBarMoneyLeft,',
      '  sumStockPurchaseCost as cost,',
      '  type BarSalesRow,',
      '  STOCK_PURCHASE_DEDUCTION_START_DATE,',
      "} from './barMoney';",
      "import { buildBarSummary } from './barSummary';",
      "import type { calculateBarMoney } from './barMoney';",
    ].join('\n');
    expect(countBarPrimitiveImports(text)).toBe(2);
  });

  it('R6 counts the steps of the bar day a file imports, not types or what a sheet does after an edit', () => {
    const text = [
      'import {',
      '  buildEditableClosingStockRows,',
      '  buildClosingStockUpserts as upserts,',
      '  type ClosingStockRowData,',
      '  withClosingStock,',
      "} from '@/lib/closingStock';",
      "import { deriveRecipeRows } from '@/lib/closingStockRecipes';",
      "import type { loadClosingStockDay } from '@/lib/supabase/closingStockQueries';",
      "import { loadBarDay } from '@/lib/usecases/barDay';",
    ].join('\n');
    expect(countBarDayStepImports(text)).toBe(2);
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
