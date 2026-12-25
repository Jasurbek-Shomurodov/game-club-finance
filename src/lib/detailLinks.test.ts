import { describe, expect, it } from 'vitest';
import type { MoneyCheck } from './calculations/moneyChecks';
import {
  barBridgeLinks,
  barPeriodLinks,
  barTillBridgeLinks,
  cashShortagesHref,
  closingStockHref,
  dailyReportHref,
  chargedToStaffHref,
  dayRange,
  debtsHref,
  employeeSalaryHref,
  moneyCheckHref,
  moneyDetailLineHref,
  moneyDetailsHref,
  monthlyReportHref,
  ownerProfitHistoryHref,
  purchaseHistoryRangeHref,
  rangeThrough,
  reportsHref,
  reportsTabHref,
  collectedHref,
  reserveHistoryHref,
  reserveHref,
  stockPurchaseHref,
  writeOffsDayHref,
  writeOffsHref,
} from './detailLinks';

const november = { from: '2026-11-01', to: '2026-11-30' };

describe('detail links', () => {
  it('opens every Reports tab on the period already picked', () => {
    const range = { from: '2026-10-10', to: '2026-10-20' };
    expect(reportsTabHref('/reports', range)).toBe('/reports?from=2026-10-10&to=2026-10-20');
    expect(reportsTabHref('/reports?view=writeOffs', range)).toBe('/reports?from=2026-10-10&to=2026-10-20&view=writeOffs');
    expect(reportsTabHref('/collected', range)).toBe('/collected?from=2026-10-10&to=2026-10-20');
    // The day report shows the period's last day, the month report that day's month.
    expect(reportsTabHref('/daily-report', range)).toBe('/daily-report?date=2026-10-20');
    expect(reportsTabHref('/monthly-report', range)).toBe('/monthly-report?month=2026-10');
    expect(monthlyReportHref('2026-10')).toBe('/monthly-report?month=2026-10');
    expect(reportsTabHref('/somewhere-else', range)).toBe('/somewhere-else');
  });

  it('opens the reserve overview or its history', () => {
    expect(reserveHref()).toBe('/reserve');
    expect(collectedHref()).toBe('/collected');
    expect(collectedHref({ from: '2026-11-01', to: '2026-11-15' })).toBe('/collected?from=2026-11-01&to=2026-11-15');
    expect(reserveHistoryHref()).toBe('/reserve?view=history');
  });

  it('opens debts added in a period or open on a day', () => {
    expect(debtsHref()).toBe('/debts');
    expect(debtsHref(dayRange('2026-11-12'))).toBe('/debts?from=2026-11-12&to=2026-11-12');
    expect(debtsHref({ asOf: '2026-10-31' })).toBe('/debts?asOf=2026-10-31');
  });

  it('cuts a running month off at the business today', () => {
    expect(rangeThrough(november, '2026-11-28')).toEqual({ from: '2026-11-01', to: '2026-11-28' });
    expect(rangeThrough(november, '2026-12-03')).toBe(november);
    expect(rangeThrough(november, '2026-10-30')).toEqual({ from: '2026-10-30', to: '2026-10-30' });
  });

  it('opens each side’s money details for the period', () => {
    expect(moneyDetailsHref('game_club', november)).toBe('/game-club-money-details?from=2026-11-01&to=2026-11-30');
    expect(moneyDetailsHref('bar', dayRange('2026-11-05'))).toBe('/bar-money-details?from=2026-11-05&to=2026-11-05');
  });

  it('narrows reports to a category, the paying side and a tab', () => {
    expect(reportsHref(november)).toBe('/reports?from=2026-11-01&to=2026-11-30');
    expect(reportsHref(november, { category: 'expense:salary', source: 'bar' }))
      .toBe('/reports?from=2026-11-01&to=2026-11-30&category=expense%3Asalary&source=bar');
    expect(reportsHref(november, { view: 'writeOffs', source: null })).toBe('/reports?from=2026-11-01&to=2026-11-30&view=writeOffs');
  });

  it('opens cash shortages on Owner Profit', () => {
    expect(cashShortagesHref()).toBe('/money-taken');
  });

  it('opens Owner Profit\'s history on its own tab', () => {
    expect(ownerProfitHistoryHref()).toBe('/money-taken/history');
  });

  describe('moneyCheckHref', () => {
    const everything = { canOpen: () => true, isOwner: true, businessMonth: '2026-11' };
    const shortages: MoneyCheck = {
      kind: 'repeated_shortage', severity: 'warning', side: 'bar', date: null,
      range: { from: '2026-11-01', to: '2026-11-20' }, category: 'shortage', amount: 150_000, count: 3,
    };
    const shortageReports = '/reports?from=2026-11-01&to=2026-11-20&category=expense%3Ashortage&source=bar';

    it('opens Owner Profit for the owner in the current business month', () => {
      expect(moneyCheckHref(shortages, everything)).toBe('/money-taken');
    });

    it('opens the shortage expenses in Reports for a past month or a member who is not the owner', () => {
      expect(moneyCheckHref(shortages, { ...everything, businessMonth: '2026-12' })).toBe(shortageReports);
      // Owner Profit can be granted to an admin, but its shortage section is the owner's alone.
      expect(moneyCheckHref(shortages, { ...everything, isOwner: false })).toBe(shortageReports);
      expect(moneyCheckHref(shortages, { ...everything, canOpen: (path) => path !== '/reports', isOwner: false })).toBeUndefined();
    });

    it('opens a duplicate in Reports and a low day in its daily report, when the member may', () => {
      const duplicate: MoneyCheck = {
        kind: 'duplicate_expense', severity: 'danger', side: 'game_club', date: '2026-11-10',
        range: dayRange('2026-11-10'), category: 'repair', amount: 100_000, count: 2, recordIds: ['a', 'b'],
      };
      expect(moneyCheckHref(duplicate, everything)).toBe('/reports?from=2026-11-10&to=2026-11-10&category=expense%3Arepair&source=game_club');
      const low: MoneyCheck = { kind: 'low_income_day', severity: 'warning', side: 'game_club', date: '2026-11-16', range: dayRange('2026-11-16'), amount: 1 };
      expect(moneyCheckHref(low, everything)).toBe('/daily-report?date=2026-11-16');
      expect(moneyCheckHref(low, { ...everything, canOpen: () => false })).toBeUndefined();
    });
  });

  it('opens an employee\u2019s own salary page', () => {
    expect(employeeSalaryHref('emp-1')).toBe('/salaries/employees/emp-1');
  });

  it('opens a day in closing stock and the daily report', () => {
    expect(closingStockHref('2026-11-05')).toBe('/closing-stock?date=2026-11-05');
    expect(dailyReportHref('2026-11-05')).toBe('/daily-report?date=2026-11-05');
    expect(writeOffsDayHref('2026-11-05')).toBe('/reports?from=2026-11-05&to=2026-11-05&view=writeOffs');
    expect(writeOffsHref()).toBe('/write-offs');
  });

  it('prefills the purchase form with the missing units', () => {
    expect(stockPurchaseHref({ id: 'cola', shortfall: 12 })).toBe('/stock-purchase?product=cola&quantity=12');
    expect(stockPurchaseHref({ id: 'cola', shortfall: 2.5 })).toBe('/stock-purchase?product=cola&quantity=3');
    expect(stockPurchaseHref({ id: 'cola', shortfall: 0 })).toBe('/stock-purchase?product=cola');
  });
});

describe('the bar bridge lines', () => {
  const everything = () => true;

  it('opens the records behind each line of the period', () => {
    expect(purchaseHistoryRangeHref(november)).toBe('/stock-purchase?period=range&from=2026-11-01&to=2026-11-30');
    expect(barBridgeLinks(november, everything, { currentMonth: '2026-11' })).toEqual({
      profit: '/financial-analysis?month=2026-11',
      stockNotSold: '/stock-purchase?period=range&from=2026-11-01&to=2026-11-30',
      soldFromEarlierStock: '/stock-purchase?period=range&from=2026-11-01&to=2026-11-30',
      // Shortages charged to staff open where they are charged; those repaid from salary, the salary history.
      chargedToStaff: '/write-offs',
      salaryRepaidShortages: '/salaries/history',
      reservePaidExpenses: '/reports?from=2026-11-01&to=2026-11-30&category=expense&source=bar',
      collectedPaid: '/collected?from=2026-11-01&to=2026-11-30',
      reserveNet: '/reserve?view=history',
      moneyLeft: moneyDetailsHref('bar', november),
    });
  });

  it('opens the records behind each line of the bridge to the till now, and leaves the rest plain', () => {
    expect(barTillBridgeLinks(november, { canOpen: everything })).toEqual({
      periodLeft: moneyDetailsHref('bar', november),
      collectedPaid: '/collected?from=2026-11-01&to=2026-11-30',
      collected: '/collected?from=2026-11-01&to=2026-11-30',
      withdrawals: '/money-taken',
      // The history tab lists what was carried over.
      carriedOver: '/money-taken/history',
    });
    const plain = barTillBridgeLinks(november, { canOpen: (path) => path !== '/collected', periodLeft: false });
    expect(plain).toEqual({ withdrawals: '/money-taken', carriedOver: '/money-taken/history' });
    // The owner's withdrawals open Owner Profit only for a member who may open it.
    expect(barTillBridgeLinks(november, { canOpen: (path) => path !== '/money-taken' }).withdrawals).toBeUndefined();
    expect(barTillBridgeLinks(november, { canOpen: (path) => !path.startsWith('/money-taken') }).carriedOver).toBeUndefined();
  });

  it('leaves plain what the member may not open, money left on its own page, and profit over two months', () => {
    const links = barBridgeLinks({ from: '2026-11-20', to: '2026-12-05' }, (path) => path !== '/reserve', { moneyLeft: false });
    expect(links.profit).toBeUndefined();
    expect(links.reserveNet).toBeUndefined();
    expect(links.moneyLeft).toBeUndefined();
    expect(links.stockNotSold).toBe('/stock-purchase?period=range&from=2026-11-20&to=2026-12-05');
    // An admin without the Write-offs page or Salaries sees both shortage lines plain.
    const admin = barBridgeLinks(november, (path) => path !== '/write-offs' && !path.startsWith('/salaries'), { currentMonth: '2026-11' });
    expect(admin.chargedToStaff).toBeUndefined();
    expect(admin.salaryRepaidShortages).toBeUndefined();
  });
});

describe('barPeriodLinks', () => {
  it("opens the bar money details, Reports' bar expenses and Reports for the period, only what the member may open", () => {
    expect(barPeriodLinks(november, () => true)).toEqual({
      sales: '/bar-money-details?from=2026-11-01&to=2026-11-30',
      purchases: '/bar-money-details?from=2026-11-01&to=2026-11-30',
      expenses: '/reports?from=2026-11-01&to=2026-11-30&category=expense&source=bar',
      tillNow: '/reports?from=2026-11-01&to=2026-11-30',
    });
    // Collected needs the reports feature, the bar money details the dashboard's.
    expect(Object.keys(barPeriodLinks(november, (path) => path !== '/bar-money-details'))).toEqual(['expenses', 'tillNow']);
  });
});

describe('chargedToStaffHref', () => {
  it('opens Write-offs in the running month, a past period\'s write-offs on Reports for the owner, and nothing for anyone else', () => {
    expect(chargedToStaffHref(november, '2026-11', false)).toBe('/write-offs');
    expect(chargedToStaffHref(dayRange('2026-11-05'), '2026-11', true)).toBe('/write-offs');
    expect(chargedToStaffHref(november, '2026-12', true)).toBe('/reports?from=2026-11-01&to=2026-11-30&view=writeOffs');
    expect(chargedToStaffHref({ from: '2026-11-20', to: '2026-12-05' }, '2026-12', true)).toBe('/reports?from=2026-11-20&to=2026-12-05&view=writeOffs');
    expect(chargedToStaffHref(november, '2026-12', false)).toBeUndefined();
    // The bridge takes the same rule.
    expect(barBridgeLinks(november, () => true, { currentMonth: '2026-12', owner: true }).chargedToStaff).toBe('/reports?from=2026-11-01&to=2026-11-30&view=writeOffs');
    expect(barBridgeLinks(november, () => true, { currentMonth: '2026-12' }).chargedToStaff).toBeUndefined();
  });
});

describe('money details lines', () => {
  it('opens purchases and bar sales in closing stock', () => {
    expect(moneyDetailLineHref('bar', '2026-11-05', { kind: 'purchase' })).toBe('/closing-stock?date=2026-11-05');
    expect(moneyDetailLineHref('bar', '2026-11-05', { kind: 'collected', key: 'barSales' })).toBe('/closing-stock?date=2026-11-05');
  });

  it('opens expenses and income on that day in reports', () => {
    expect(moneyDetailLineHref('bar', '2026-11-05', { kind: 'expense', category: 'rent' }))
      .toBe('/reports?from=2026-11-05&to=2026-11-05&category=expense%3Arent&source=bar');
    expect(moneyDetailLineHref('game_club', '2026-11-05', { kind: 'collected', key: 'cash' }))
      .toBe('/reports?from=2026-11-05&to=2026-11-05&category=income');
    expect(moneyDetailLineHref('game_club', '2026-11-05', { kind: 'collected', key: 'debtPayments' }))
      .toBe('/reports?from=2026-11-05&to=2026-11-05&category=debt_payment');
  });
});
