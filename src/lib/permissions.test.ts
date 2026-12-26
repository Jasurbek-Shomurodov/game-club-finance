import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  STOCK_COUNT_READ_FEATURES,
  canAccessPath,
  canAccessFeature,
  canAddProduct,
  TEAM_FEATURES,
  FEATURE_DEFINITIONS,
  canReadFinancialTotals,
  canReadStockCounts,
  canSeeDailyCashMonth,
  canSeeDailyOnlinePayments,
  defaultPathForAccess,
  featureAccessForMembership,
  featureForPath,
  normalizeFeatureAccess,
  updateFeatureAccessSelection,
} from './permissions';

describe('feature permissions', () => {
  it('keeps current role defaults until an owner saves an explicit list', () => {
    expect(featureAccessForMembership('admin', null)).toContain('expenses');
    expect(featureAccessForMembership('viewer', null)).not.toContain('expenses');
    expect(featureAccessForMembership('admin', [])).toEqual([]);
  });

  it('normalizes unknown and duplicate feature keys', () => {
    expect(normalizeFeatureAccess(['reports', 'unknown', 'reports', 'dashboard'])).toEqual([
      'dashboard',
      'reports',
    ]);
  });

  it('updates an explicit selection in stable display order', () => {
    expect(updateFeatureAccessSelection(['reports'], 'dashboard', true)).toEqual(['dashboard', 'reports']);
    expect(updateFeatureAccessSelection(['dashboard', 'reports'], 'dashboard', false)).toEqual(['reports']);
  });

  it('maps detail and retired redirect routes to their destination feature', () => {
    expect(featureForPath('/game-club-money-details')).toBe('dashboard');
    expect(featureForPath('/financial-analysis')).toBe('dashboard');
    expect(featureForPath('/monthly-report')).toBe('reports');
    // Owner Profit's history tab is the same feature as its month page.
    expect(featureForPath('/money-taken/history')).toBe('owner_profit');
    expect(featureForPath('/expense')).toBe('expenses');
    expect(featureForPath('/balance')).toBe('expenses');
    expect(featureForPath('/income')).toBe('daily_cash');
  });

  it('keeps the entry history owner-only, even with every feature granted', () => {
    expect(featureForPath('/history')).toBe('team');
    expect(canAccessPath('owner', null, '/history')).toBe(true);
    expect(canAccessPath('admin', ['team', 'reports', 'expenses'], '/history')).toBe(false);
    expect(canAccessPath('viewer', null, '/history')).toBe(false);
    // The owner reserve is owner-only too, even for members who can see Owner Profit.
    expect(featureForPath('/reserve')).toBe('team');
    expect(canAccessPath('owner', null, '/reserve')).toBe(true);
    expect(canAccessPath('admin', null, '/reserve')).toBe(false);
    expect(canAccessPath('viewer', ['owner_profit'], '/reserve')).toBe(false);
  });

  it('guards paths and picks the first allowed destination', () => {
    expect(canAccessPath('admin', ['reports'], '/expenses')).toBe(false);
    // Write-offs belong to the bar: whoever can open Closing Stock opens them.
    expect(canAccessPath('admin', null, '/write-offs')).toBe(true);
    expect(canAccessPath('admin', ['reports'], '/write-offs')).toBe(false);
    expect(canAccessPath('viewer', null, '/write-offs')).toBe(false);
    expect(canAccessPath('admin', ['reports'], '/reports')).toBe(true);
    expect(canAccessPath('admin', ['expenses'], '/reports')).toBe(true);
    // Collected money is a Reports page: expenses alone does not open it.
    expect(featureForPath('/collected')).toBe('reports');
    expect(canAccessPath('admin', ['reports'], '/collected')).toBe(true);
    expect(canAccessPath('admin', ['expenses', 'collection'], '/collected')).toBe(false);
    expect(canAccessPath('admin', ['expenses'], '/income')).toBe(false);
    expect(canAccessPath('admin', ['daily_cash'], '/income')).toBe(true);
    expect(canAccessPath('admin', ['expenses'], '/balance')).toBe(true);
    expect(defaultPathForAccess('admin', ['reports'])).toBe('/reports');
    expect(defaultPathForAccess('admin', ['expenses'])).toBe('/reports');
    // Collection has no page; a collector lands on the next page they can open.
    expect(defaultPathForAccess('admin', ['collection', 'reports'])).toBe('/reports');
    expect(defaultPathForAccess('admin', ['collection'])).toBe('/salaries');
    expect(canAccessFeature('admin', null, 'collection')).toBe(false);
  });

  it('always gives owners full access and keeps Team owner-only', () => {
    expect(canAccessPath('owner', [], '/expenses')).toBe(true);
    expect(canAccessPath('admin', ['team'], '/team')).toBe(false);
    expect(canAccessPath('owner', [], '/showcase')).toBe(true);
    expect(canAccessPath('viewer', null, '/dashboard')).toBe(true);
    expect(canAccessPath('admin', ['reports'], '/dashboard')).toBe(false);
    expect(canAccessPath('owner', [], '/salaries')).toBe(true);
    expect(canAccessPath('admin', [], '/salaries')).toBe(true);
    expect(canAccessPath('viewer', [], '/salaries')).toBe(true);
  });
  it('opens the public page editor only with an explicit grant for nonowners', () => {
    expect(canAccessPath('admin', null, '/showcase')).toBe(false);
    expect(canAccessPath('admin', ['team'], '/showcase')).toBe(false);
    expect(canAccessPath('admin', ['showcase'], '/showcase')).toBe(true);
    expect(canAccessFeature('viewer', ['showcase'], 'showcase')).toBe(true);
  });
  it('keeps a stored Move to reserve grant readable though the feature is retired', () => {
    expect(canAccessFeature('owner', null, 'reserve_deposit')).toBe(true);
    expect(canAccessFeature('owner', [], 'reserve_deposit')).toBe(true);
    for (const role of ['admin', 'viewer'] as const) {
      expect(canAccessFeature(role, null, 'reserve_deposit')).toBe(false);
      expect(canAccessFeature(role, ['reports'], 'reserve_deposit')).toBe(false);
      expect(canAccessFeature(role, ['reports', 'reserve_deposit'], 'reserve_deposit')).toBe(true);
    }
    // It has no page: a member with it still lands on a page they can open, and the reserve page stays the owner's.
    expect(defaultPathForAccess('admin', ['reserve_deposit', 'reports'])).toBe('/reports');
    expect(canAccessPath('admin', ['reserve_deposit', 'reports'], '/reserve')).toBe(false);
  });
  it('leaves the retired Move to reserve out of what Team offers, and keeps every other feature', () => {
    expect(TEAM_FEATURES.map((feature) => feature.key)).not.toContain('reserve_deposit');
    expect(TEAM_FEATURES.map((feature) => feature.key)).toEqual(
      FEATURE_DEFINITIONS.map((feature) => feature.key).filter((key) => key !== 'reserve_deposit'),
    );
  });
  it('requires an explicit salary editing grant for nonowners', () => {
    for (const role of ['admin', 'viewer'] as const) {
      expect(canAccessFeature(role, null, 'salaries')).toBe(false);
      expect(canAccessFeature(role, [], 'salaries')).toBe(false);
      expect(canAccessFeature(role, ['salaries'], 'salaries')).toBe(true);
      expect(defaultPathForAccess(role, [])).toBe('/salaries');
    }
    expect(canAccessFeature('owner', [], 'salaries')).toBe(true);
  });

});

describe('canReadStockCounts', () => {
  it('mirrors the club_read_stock_counts read policy', () => {
    const migration = readFileSync(join(process.cwd(), 'migrations/054_cache_ledger_read_permissions.sql'), 'utf8');
    const policy = /alter policy "club_read_stock_counts"[\s\S]*?array\[(.*?)\]/.exec(migration);
    expect(policy?.[1].replace(/['\s]/g, '').split(',')).toEqual([...STOCK_COUNT_READ_FEATURES]);
  });

  it('is false for a daily-cash-only member and true with closing stock', () => {
    expect(canReadStockCounts('admin', ['daily_cash'])).toBe(false);
    expect(canReadStockCounts('admin', ['daily_cash', 'closing_stock'])).toBe(true);
  });

  it('holds for every member who may see net profit', () => {
    for (const access of [['dashboard'], ['reports'], ['owner_profit']]) {
      expect(canReadFinancialTotals('viewer', access)).toBe(true);
      expect(canReadStockCounts('viewer', access)).toBe(true);
    }
    expect(canReadStockCounts('owner', null)).toBe(true);
    expect(canReadStockCounts('admin', null)).toBe(true);
  });
});

describe('the online payments on Daily Cash', () => {
  it('are for owners and for admins with the page, never for a viewer', () => {
    expect([canSeeDailyOnlinePayments('owner', []), canSeeDailyOnlinePayments('admin', null), canSeeDailyOnlinePayments('admin', ['daily_cash'])]).toEqual([true, true, true]);
    expect([canSeeDailyOnlinePayments('admin', ['reports']), canSeeDailyOnlinePayments('viewer', ['daily_cash'])]).toEqual([false, false]);
  });

  it('show their month to who may read reports', () => {
    expect([canSeeDailyCashMonth('owner', []), canSeeDailyCashMonth('admin', ['daily_cash', 'reports']), canSeeDailyCashMonth('admin', ['daily_cash'])]).toEqual([true, true, false]);
  });
});

describe('canAddProduct', () => {
  it('lets the owner add a bar product, and nobody else', () => {
    expect(canAddProduct('owner')).toBe(true);
    expect(canAddProduct('admin')).toBe(false);
    expect(canAddProduct('viewer')).toBe(false);
  });

  it('refuses while the role is not known yet', () => {
    expect(canAddProduct(null)).toBe(false);
    expect(canAddProduct(undefined)).toBe(false);
  });
});
