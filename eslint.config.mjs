import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

// No autocorrect, auto-capitalisation, spellcheck or saved suggestions on any
// typed field. Use Input/Textarea/SearchInput, or spread textEntryProps on a
// raw <input>/<textarea>.
const TEXT_ENTRY_RULE = {
  selector:
    "JSXOpeningElement[name.name=/^(input|textarea)$/]:not(:has(JSXSpreadAttribute[argument.name='textEntryProps'])):not(:has(JSXAttribute[name.name='type'][value.value=/^(file|hidden|checkbox|radio|range|color|submit|button|reset|image)$/]))",
  message:
    'Typed fields must not autocorrect: use Input/Textarea/SearchInput from PresentationFoundation, or spread {...textEntryProps} on this element.',
};

// Figures are read through repositories and computed through use cases
// (docs/agents/architecture.md, "Repositories and use cases"). The same rules
// as src/lib/architecture.guard.test.ts (R1 reads, R3 figure functions), so
// the editor flags them before the test does; the guard stays the full check.
const REPOSITORY_LAYER = ['src/lib/repositories/**', 'src/lib/supabase/**', 'src/app/api/**'];
const TESTS = ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/__tests__/**'];
const DATABASE_READ_RULES = [
  {
    selector: "CallExpression[callee.property.name='select'][callee.object.type='CallExpression'][callee.object.callee.property.name='from']",
    message:
      'Read tables through a repository (src/lib/repositories, or a reader in src/lib/supabase) and a use case, not in a page, component or module.',
  },
  {
    selector: "CallExpression[callee.property.name='rpc'][arguments.0.value=/^(get|count|list|current)_/]",
    message:
      'Call a read RPC through a repository (src/lib/repositories, or a reader in src/lib/supabase), not in a page, component or module.',
  },
];
const FIGURE_FUNCTIONS = [
  'calculateSalaries',
  'calculateDashboardTotals',
  'calculateFinancialReportTotals',
  'buildClubMoney',
  'buildMoneyReport',
  'buildPeriodMoneyReport',
  'buildDailyReport',
  'buildMonthlyReport',
  'reserveBalances',
  'reserveHoldingsOn',
  'collectedHeldNow',
  'collectedOutOfTillOn',
  'calculateAvailableMoneyByMonth',
  'debtsOpenAsOf',
  'debtsStillOwed',
  'calculateOutstandingDebtsAsOf',
  'buildInventoryValue',
  'lowStockAlertCount',
  'buildOwnerProfitBalances',
  'buildMoneyWhereabouts',
];

// The bar's primitives are steps of the one bar function, src/lib/calculations/barSummary.ts
// (guard R5, docs/plans/one-bar-use-case.md); everything else calls buildBarSummary.
const BAR_PRIMITIVES_PATTERN = {
  regex: '(^|/)barMoney$',
  importNamePattern: '^(calculateBarMoney|calculateBarMoneyLeft|sumBarSales|sumStockPurchaseCost)$',
  message: 'Bar figures come from buildBarSummary (src/lib/calculations/barSummary.ts), not the primitives in barMoney.ts.',
};

// Figure formulas belong to use cases (guard R3).
const FIGURE_FUNCTIONS_PATTERN = {
  regex: '(^|/)calculations/',
  importNamePattern: `^(${FIGURE_FUNCTIONS.join('|')}|calculateInventoryValue\\w*)$`,
  message:
    'Figure formulas are called by use cases (src/lib/usecases): read the figure through its use case or hook instead.',
};

// A bar day is read and built by usecases/barDay.ts and saved by barDaySave.ts (guard R6,
// docs/plans/bar-day-use-case.md); pages and components never take its steps themselves.
const BAR_DAY_PATTERN = {
  regex: '(^|/)(closingStock|closingStockRecipes|closingStockQueries|barDayView)$',
  importNamePattern:
    '^(loadClosingStockDay|buildEditableClosingStockRows|buildClosingDayRecipes|buildSavedBarDayRows|buildBarDay|savedCountFingerprints|calculatePurchaseCostsByProduct|applyClosingStockDraft|closingStockRowsToSave|validateClosingStockRows|fetchSavedCountValues|staleClosingStockProductIds|buildClosingStockUpserts)$',
  message:
    'A bar day comes from loadBarDay or loadWriteOffRows (src/lib/usecases/barDay.ts) and is saved with planBarDaySave and saveBarDay (src/lib/barDaySave.ts).',
};
const BAR_DAY_SAVE_RULE = {
  selector: "CallExpression[callee.property.name='rpc'][arguments.0.value='save_closing_stock_counts']",
  message: 'Save a bar day with saveBarDay (src/lib/barDaySave.ts).',
};

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // Data-loading effects intentionally update local UI state after external
      // Supabase requests. The exhaustive-deps rule remains enabled.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {
    files: ['src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', TEXT_ENTRY_RULE],
    },
  },
  {
    // No table or read-RPC reads outside the repository layer. The kept reads
    // of the guard's R1_READS_KEPT are its exceptions: the test checklist's
    // cross-check (TCHK-R09) and the Google integration's own store and
    // access checks. This block repeats the text-entry rule because a later
    // block's options replace an earlier one's for the same rule.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      ...REPOSITORY_LAYER,
      ...TESTS,
      'src/app/(dashboard)/test-checklist/TestChecklistPage.tsx',
      'src/lib/googleBusiness/reviewDigestRows.ts',
      'src/lib/googleBusiness/server.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', TEXT_ENTRY_RULE, ...DATABASE_READ_RULES, BAR_DAY_SAVE_RULE],
    },
  },
  {
    // The one place that saves a bar day.
    files: ['src/lib/barDaySave.ts'],
    rules: {
      'no-restricted-syntax': ['error', TEXT_ENTRY_RULE, ...DATABASE_READ_RULES],
    },
  },
  {
    // The bar primitives inside use cases and formulas (the block below covers every other file):
    // only barSummary.ts calls them.
    files: ['src/lib/usecases/**/*.ts', 'src/lib/calculations/**/*.ts'],
    ignores: [...TESTS, 'src/lib/calculations/barSummary.ts', 'src/lib/calculations/barMoney.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [BAR_PRIMITIVES_PATTERN] }],
    },
  },
  {
    // The two files the figure rule below leaves out still never take a bar primitive or a step of the bar day.
    files: ['src/app/(dashboard)/daily-cash/DailyCashPage.tsx', 'src/app/(dashboard)/test-checklist/TestChecklistPage.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [BAR_PRIMITIVES_PATTERN, BAR_DAY_PATTERN] }],
    },
  },
  {
    // Figure functions only in use cases and formulas. The guard's R3_ALLOWED
    // are its exceptions: Daily Cash's day summary over the form's unsaved
    // total (CASH-R08) and the test checklist's direct cross-check (TCHK-R09).
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      'src/lib/usecases/**',
      'src/lib/calculations/**',
      ...TESTS,
      'src/app/(dashboard)/daily-cash/DailyCashPage.tsx',
      'src/app/(dashboard)/test-checklist/TestChecklistPage.tsx',
    ],
    rules: {
      'no-restricted-imports': ['error', { patterns: [FIGURE_FUNCTIONS_PATTERN, BAR_PRIMITIVES_PATTERN] }],
    },
  },
  {
    // The same in pages and components, which also never take a step of the bar day. The guard checks every other file.
    files: ['src/app/**/*.ts', 'src/app/**/*.tsx', 'src/components/**/*.ts', 'src/components/**/*.tsx'],
    ignores: [
      ...TESTS,
      'src/app/(dashboard)/daily-cash/DailyCashPage.tsx',
      'src/app/(dashboard)/test-checklist/TestChecklistPage.tsx',
    ],
    rules: {
      'no-restricted-imports': ['error', { patterns: [FIGURE_FUNCTIONS_PATTERN, BAR_PRIMITIVES_PATTERN, BAR_DAY_PATTERN] }],
    },
  },
  {
    files: ['scripts/**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
  ]),
]);
