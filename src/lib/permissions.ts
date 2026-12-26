import type { UserRole } from '@/types';
import { DASHBOARD_PATH } from '@/lib/routes';

export const FEATURE_DEFINITIONS = [
  { key: 'dashboard', paths: [DASHBOARD_PATH], labelKey: 'dashboard', descriptionKey: 'dashboardDescription' },
  { key: 'daily_cash', paths: ['/daily-cash', '/income'], labelKey: 'dailyCash', descriptionKey: 'dailyCashDescription' },
  { key: 'closing_stock', paths: ['/closing-stock', '/write-offs', '/promotions'], labelKey: 'closingStock', descriptionKey: 'closingStockDescription' },
  { key: 'stock_purchase', paths: ['/stock-purchase'], labelKey: 'stockPurchase', descriptionKey: 'stockPurchaseDescription' },
  { key: 'expenses', paths: ['/expenses', '/expense', '/balance'], labelKey: 'expenses', descriptionKey: 'expensesDescription' },
  { key: 'reports', paths: ['/reports', '/collected', '/daily-report', '/monthly-report'], labelKey: 'reports', descriptionKey: 'reportsDescription' },
  { key: 'owner_profit', paths: ['/money-taken'], labelKey: 'ownerProfit', descriptionKey: 'ownerProfitDescription' },
  { key: 'debts', paths: ['/debts'], labelKey: 'debts', descriptionKey: 'debtsDescription' },
  { key: 'inventory', paths: ['/products'], labelKey: 'inventory', descriptionKey: 'inventoryDescription' },
  { key: 'salaries', paths: ['/salaries'], labelKey: 'salaries', descriptionKey: 'salariesDescription' },
  { key: 'assistant', paths: ['/assistant'], labelKey: 'assistant', descriptionKey: 'assistantDescription' },
  // Ticks a date in Reports as collected; it has no page of its own.
  { key: 'collection', paths: [], labelKey: 'collection', descriptionKey: 'collectionDescription' },
  // Retired 1 December 2026: it let an admin move a Daily club entry's money into the owner reserve from
  // Reports, which now collects instead. Kept so stored grants and the database's feature list (194) stay
  // valid; Team no longer offers it (`TEAM_FEATURES`).
  { key: 'reserve_deposit', paths: [], labelKey: 'reserveDeposit', descriptionKey: 'reserveDepositDescription', retired: true },
  // Edits the public club page (/club/<slug>); owners grant it explicitly.
  { key: 'showcase', paths: ['/showcase'], labelKey: 'showcase', descriptionKey: 'showcaseDescription' },
  { key: 'team', paths: ['/team'], labelKey: 'team', descriptionKey: 'teamDescription', ownerOnly: true },
  { key: 'settings', paths: ['/settings'], labelKey: 'settings', descriptionKey: 'settingsDescription' },
] as const;

export type FeatureKey = (typeof FEATURE_DEFINITIONS)[number]['key'];

/** A feature that is kept for stored grants but no longer offered or announced. */
export function isRetiredFeature(feature: (typeof FEATURE_DEFINITIONS)[number]): boolean {
  return 'retired' in feature && feature.retired;
}

/** The features Team lists and an owner can grant or see granted: every feature but the retired ones. */
export const TEAM_FEATURES = FEATURE_DEFINITIONS.filter((feature) => !isRetiredFeature(feature));

const FEATURE_KEYS = FEATURE_DEFINITIONS.map((feature) => feature.key) as FeatureKey[];

const ROLE_DEFAULTS: Record<UserRole, FeatureKey[]> = {
  owner: FEATURE_KEYS,
  admin: [
    'dashboard',
    'daily_cash',
    'closing_stock',
    'stock_purchase',
    'expenses',
    'reports',
    'owner_profit',
    'debts',
    'inventory',
    'settings',
  ],
  viewer: ['dashboard', 'reports', 'owner_profit', 'debts', 'inventory', 'settings'],
};

export function normalizeFeatureAccess(value: unknown): FeatureKey[] | null {
  if (!Array.isArray(value)) return null;
  const requested = new Set(value.map((item) => String(item)));
  return FEATURE_KEYS.filter((key) => requested.has(key));
}

export function featureAccessForMembership(role: UserRole, explicitAccess: unknown): FeatureKey[] {
  if (role === 'owner') return FEATURE_KEYS;
  return normalizeFeatureAccess(explicitAccess) ?? ROLE_DEFAULTS[role];
}

export function updateFeatureAccessSelection(
  currentAccess: unknown,
  featureKey: FeatureKey,
  enabled: boolean,
): FeatureKey[] {
  const selected = new Set(normalizeFeatureAccess(currentAccess) ?? []);
  if (enabled) selected.add(featureKey);
  else selected.delete(featureKey);
  return FEATURE_KEYS.filter((key) => selected.has(key));
}

export function featureForPath(pathname: string): FeatureKey | null {
  const normalizedPath = pathname !== '/' ? pathname.replace(/\/$/, '') : pathname;
  if (
    normalizedPath === '/bar-money-details'
    || normalizedPath === '/game-club-money-details'
    || normalizedPath === '/financial-analysis'
  ) {
    return 'dashboard';
  }
  // Owner-only pages that belong to club management.
  if (normalizedPath === '/test-checklist' || normalizedPath === '/history' || normalizedPath === '/reserve') return 'team';

  return FEATURE_DEFINITIONS.find((feature) =>
    feature.paths.some((path) => normalizedPath === path || normalizedPath.startsWith(`${path}/`)),
  )?.key ?? null;
}

export function canAccessFeature(role: UserRole, explicitAccess: unknown, featureKey: FeatureKey): boolean {
  const definition = FEATURE_DEFINITIONS.find((feature) => feature.key === featureKey);
  if (definition && 'ownerOnly' in definition && definition.ownerOnly && role !== 'owner') return false;
  return featureAccessForMembership(role, explicitAccess).includes(featureKey);
}

export function canAccessPath(role: UserRole, explicitAccess: unknown, pathname: string): boolean {
  const normalizedPath = pathname !== '/' ? pathname.replace(/\/$/, '') : pathname;
  // Salary balances are visible to club members; the salaries feature grants editing.
  if (normalizedPath === '/salaries' || normalizedPath.startsWith('/salaries/')) return true;
  if (normalizedPath === '/reports') {
    return canAccessFeature(role, explicitAccess, 'reports') || canAccessFeature(role, explicitAccess, 'expenses');
  }

  const feature = featureForPath(pathname);
  return feature === null || canAccessFeature(role, explicitAccess, feature);
}

export function defaultPathForAccess(role: UserRole, explicitAccess: unknown): string | null {
  const access = featureAccessForMembership(role, explicitAccess);
  for (const feature of FEATURE_DEFINITIONS) {
    if (
      access.includes(feature.key)
      && feature.paths.length > 0
      && (!('ownerOnly' in feature) || !feature.ownerOnly || role === 'owner')
    ) {
      return feature.key === 'expenses' ? '/reports' : (feature.paths as readonly string[])[0];
    }
  }
  return '/salaries';
}

/**
 * Who may add a product to the bar catalog: the owner only. Admins edit,
 * reorder and deactivate products, and ask the owner to add a new one.
 */
export function canAddProduct(role: UserRole | null | undefined): boolean {
  return role === 'owner';
}

/** Mirrors the `club_read_stock_counts` read policy (migration 054); keep the two in step. */
export const STOCK_COUNT_READ_FEATURES = ['dashboard', 'closing_stock', 'reports', 'owner_profit'] as const satisfies readonly FeatureKey[];

/** Without one of these features RLS returns no stock counts: no rows, not zero sales. */
export function canReadStockCounts(role: UserRole, explicitAccess: unknown): boolean {
  return STOCK_COUNT_READ_FEATURES.some((key) => canAccessFeature(role, explicitAccess, key));
}

/** These feature unions grant reads of every input to accounting net profit. */
export function canReadFinancialTotals(role: UserRole, explicitAccess: unknown): boolean {
  return (['dashboard', 'reports', 'owner_profit'] as const).some((key) => canAccessFeature(role, explicitAccess, key));
}

/** Who counts a day's online payments and sees them on Daily Cash: only owners and admins write an entry (014), whatever pages a viewer was given. */
export function canSeeDailyOnlinePayments(role: UserRole, explicitAccess: unknown): boolean {
  return (role === 'owner' || role === 'admin') && canAccessFeature(role, explicitAccess, 'daily_cash');
}

/** Month totals on Daily Cash are report figures. */
export function canSeeDailyCashMonth(role: UserRole, explicitAccess: unknown): boolean {
  return role === 'owner' || canAccessFeature(role, explicitAccess, 'reports');
}

/** Mirrors `get_finance_report_snapshot`'s check (migration 156); keep the two in step. */
export const FINANCE_REPORT_SNAPSHOT_FEATURES = ['dashboard', 'reports'] as const satisfies readonly FeatureKey[];

/**
 * Whether the member may call `get_finance_report_snapshot`. Owner Profit alone
 * reads the profit inputs (RLS lets it) but not through that function, which
 * refuses it: such a member reads the ledgers directly (CASH-R09).
 */
export function canReadFinanceReportSnapshot(role: UserRole, explicitAccess: unknown): boolean {
  return FINANCE_REPORT_SNAPSHOT_FEATURES.some((key) => canAccessFeature(role, explicitAccess, key));
}
