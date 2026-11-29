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
  // Moves a Daily club entry's money into the owner reserve from Reports; no page of its own. Admins only
  // (canMoveEntryToReserve; migration 194 checks the same).
  { key: 'reserve_deposit', paths: [], labelKey: 'reserveDeposit', descriptionKey: 'reserveDepositDescription' },
  // Edits the public club page (/club/<slug>); owners grant it explicitly.
  { key: 'showcase', paths: ['/showcase'], labelKey: 'showcase', descriptionKey: 'showcaseDescription' },
  { key: 'team', paths: ['/team'], labelKey: 'team', descriptionKey: 'teamDescription', ownerOnly: true },
  { key: 'settings', paths: ['/settings'], labelKey: 'settings', descriptionKey: 'settingsDescription' },
] as const;

export type FeatureKey = (typeof FEATURE_DEFINITIONS)[number]['key'];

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

/**
 * One-tap Move to reserve from a Reports entry: owners, and admins granted
 * `reserve_deposit`. Mirrors the guard of move_owner_profit_to_reserve
 * (migration 194), which also limits a non-owner to Game Club money on a named day.
 */
export function canMoveEntryToReserve(role: UserRole, explicitAccess: unknown): boolean {
  if (role === 'owner') return true;
  return role === 'admin' && canAccessFeature(role, explicitAccess, 'reserve_deposit');
}
