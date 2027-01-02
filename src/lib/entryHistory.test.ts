import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import {
  AUDITED_TABLES,
  auditEntryDate,
  auditRecordHref,
  auditRecordSubject,
  auditReferencedIds,
  auditFieldChanges,
  auditFieldKind,
  auditMoneyUnit,
  auditTableGroup,
  auditTablesOfGroup,
  filterAuditLogs,
  isPaymentCountOnlyEdit,
} from './entryHistory';

describe('auditFieldChanges', () => {
  it('lists only the visible fields an edit changed', () => {
    expect(auditFieldChanges({
      action: 'update',
      old_row: { id: 'e1', club_id: 'c', amount: 100, comment: 'rent', date: '2026-10-01', updated_at: 'a', telegram_message_id: 1 },
      new_row: { id: 'e1', club_id: 'c', amount: 150, comment: 'rent', date: '2026-10-02', updated_at: 'b', telegram_message_id: 2 },
    })).toEqual([
      { field: 'amount', before: 100, after: 150 },
      { field: 'date', before: '2026-10-01', after: '2026-10-02' },
    ]);
  });

  it('treats a missing and a null value as the same', () => {
    expect(auditFieldChanges({ action: 'update', old_row: { comment: null }, new_row: {} })).toEqual([]);
  });

  it('shows every filled visible field of a deleted row', () => {
    expect(auditFieldChanges({
      action: 'delete',
      old_row: { id: 'x', amount: 5, comment: '', category: 'rent', salary_entry_id: null, created_by: 'u' },
      new_row: null,
    })).toEqual([
      { field: 'amount', before: 5, after: undefined },
      { field: 'category', before: 'rent', after: undefined },
    ]);
  });

  it('leaves a deleted purchase\'s cost and stock snapshot (224) out', () => {
    expect(auditFieldChanges({
      table_name: 'stock_purchases',
      action: 'delete',
      old_row: { id: 'p', quantity: 10, cost_price: 2000, cost_before: 1000, stock_before: 10 },
      new_row: null,
    })).toEqual([
      { field: 'quantity', before: 10, after: undefined },
      { field: 'cost_price', before: 2000, after: undefined },
    ]);
  });

  it('leaves out whether an undone collection was its day\'s own (249)', () => {
    const row = { id: 'x', request_id: 'r', date: '2026-12-20', payment_method: 'cash', amount: 700_000, own_day: true };
    expect(auditFieldChanges({ table_name: 'money_collections', action: 'delete', old_row: row, new_row: null }).map(({ field }) => field).sort())
      .toEqual(['amount', 'date', 'payment_method']);
  });

  it('shows the QR amount and leaves out what it was counted from (243)', () => {
    expect(auditFieldChanges({
      action: 'update',
      old_row: { qr_income: null, qr_kind: 'auto', qr_counted_from: null, qr_counted_until: null, qr_services: null },
      new_row: { qr_income: 616000, qr_kind: 'auto', qr_counted_from: 'a', qr_counted_until: 'b', qr_services: [{ name: 'Click', count: 1, total: 616000 }] },
    })).toEqual([{ field: 'qr_income', before: null, after: 616000 }]);
  });

  it('leaves out which count of the online payments (239) an entry names', () => {
    expect(auditFieldChanges({
      action: 'update',
      old_row: { terminal_income: 5, payment_count_id: null },
      new_row: { terminal_income: 6, payment_count_id: 'c' },
    })).toEqual([{ field: 'terminal_income', before: 5, after: 6 }]);
  });
});

describe('isPaymentCountOnlyEdit', () => {
  const log = (before: object, after: object, over = {}) => ({
    table_name: 'daily_cash_entries', action: 'update', old_row: { terminal_income: 5, updated_at: '1', ...before }, new_row: { terminal_income: 5, updated_at: '2', ...after }, ...over,
  }) as Parameters<typeof isPaymentCountOnlyEdit>[0];
  it('is an edit that changed nothing but the count of the online payments', () => {
    expect(isPaymentCountOnlyEdit(log({ payment_count_id: null }, { payment_count_id: 'c' }))).toBe(true);
    expect(isPaymentCountOnlyEdit(log({}, { payment_count_id: 'c' }))).toBe(true);
    expect(isPaymentCountOnlyEdit(log({ payment_count_id: 'b' }, { payment_count_id: 'c', terminal_income: 6 }))).toBe(false);
    // Any other edit that shows nothing stays as it was.
    expect(isPaymentCountOnlyEdit(log({ payment_count_id: 'c' }, { payment_count_id: 'c' }))).toBe(false);
    expect(isPaymentCountOnlyEdit(log({}, { payment_count_id: 'c' }, { action: 'insert', old_row: null }))).toBe(false);
  });
});

describe('auditEntryDate', () => {
  it('prefers the entry date, then the withdrawal or carryover month', () => {
    expect(auditEntryDate({ date: '2026-10-03', period_month: '2026-09-01' })).toBe('2026-10-03');
    expect(auditEntryDate({ period_month: '2026-09-01' })).toBe('2026-09-01');
    expect(auditEntryDate({ from_month: '2026-08-01T00:00:00' })).toBe('2026-08-01');
    expect(auditEntryDate({})).toBeNull();
    expect(auditEntryDate(null)).toBeNull();
    expect(auditEntryDate({ entry_date: '2026-10-04', period_month: '2026-10-01' })).toBe('2026-10-04');
  });
});

describe('auditFieldKind for reserve and dollar fields', () => {
  it('knows how to show every field the reserve and dollar expenses log', () => {
    expect(auditFieldKind('kind')).toBe('entryKind');
    expect(auditFieldKind('collection_date')).toBe('date');
    expect(auditFieldKind('usd_amount')).toBe('unitMoney');
    expect(auditFieldKind('usd_rate')).toBe('unitMoney');
    expect(auditFieldKind('paid_from_reserve')).toBe('yesNo');
  });
});

describe('auditMoneyUnit', () => {
  it('shows ledger amounts and rates in sums', () => {
    expect(auditMoneyUnit('amount', { payment_method: 'cash' })).toBe('uzs');
    expect(auditMoneyUnit('cash_income', {})).toBe('uzs');
    expect(auditMoneyUnit('cost_price', {})).toBe('uzs');
    expect(auditMoneyUnit('rate', { from_method: 'cash', to_method: 'usd' })).toBe('uzs');
    expect(auditMoneyUnit('usd_rate', {})).toBe('uzs');
    // A reserve entry is always recorded in sums, whatever its method says.
    expect(auditMoneyUnit('amount', { kind: 'deposit', payment_method: 'usd' })).toBe('uzs');
  });

  it('shows the dollar side of an exchange and a dollar expense in dollars', () => {
    const bought = { from_method: 'cash', to_method: 'usd' };
    expect(auditMoneyUnit('from_amount', bought)).toBe('uzs');
    expect(auditMoneyUnit('to_amount', bought)).toBe('usd');
    const sold = { from_method: 'usd', to_method: 'card' };
    expect(auditMoneyUnit('from_amount', sold)).toBe('usd');
    expect(auditMoneyUnit('to_amount', sold)).toBe('uzs');
    expect(auditMoneyUnit('usd_amount', {})).toBe('usd');
  });

  it('has no unit for fields that are not money', () => {
    expect(auditMoneyUnit('quantity', {})).toBeNull();
    expect(auditMoneyUnit('comment', {})).toBeNull();
  });
});

describe('auditFieldKind', () => {
  it('knows money, dates, methods and falls back to text', () => {
    expect(auditFieldKind('cash_income')).toBe('money');
    expect(auditFieldKind('from_amount')).toBe('unitMoney');
    expect(auditFieldKind('to_amount')).toBe('unitMoney');
    expect(auditFieldKind('rate')).toBe('unitMoney');
    expect(auditFieldKind('period_month')).toBe('month');
    expect(auditFieldKind('to_method')).toBe('method');
    expect(auditFieldKind('product_id')).toBe('product');
    expect(auditFieldKind('person_name')).toBe('text');
  });
});

describe('filterAuditLogs', () => {
  const logs = [
    { table_name: 'expenses', action: 'delete' },
    { table_name: 'expenses', action: 'update' },
    { table_name: 'daily_cash_entries', action: 'update' },
  ] as const;

  it('narrows by ledger and by action', () => {
    expect(filterAuditLogs(logs, { group: 'all', table: 'all', action: 'all' })).toHaveLength(3);
    expect(filterAuditLogs(logs, { group: 'all', table: 'expenses', action: 'all' })).toHaveLength(2);
    expect(filterAuditLogs(logs, { group: 'all', table: 'all', action: 'update' })).toHaveLength(2);
    expect(filterAuditLogs(logs, { group: 'all', table: 'expenses', action: 'delete' })).toEqual([logs[0]]);
  });

  it('narrows by area', () => {
    const mixed = [
      { table_name: 'expenses', action: 'update' },
      { table_name: 'products', action: 'insert' },
      { table_name: 'stock_purchases', action: 'delete' },
      { table_name: 'club_memberships', action: 'update' },
      { table_name: 'clubs', action: 'update' },
    ] as const;
    expect(filterAuditLogs(mixed, { group: 'bar', table: 'all', action: 'all' })).toEqual([mixed[1], mixed[2]]);
    expect(filterAuditLogs(mixed, { group: 'people', table: 'all', action: 'all' })).toEqual([mixed[3]]);
    expect(filterAuditLogs(mixed, { group: 'club', table: 'all', action: 'all' })).toEqual([mixed[4]]);
    expect(filterAuditLogs(mixed, { group: 'money', table: 'all', action: 'all' })).toEqual([mixed[0]]);
    expect(filterAuditLogs(mixed, { group: 'all', table: 'all', action: 'insert' })).toEqual([mixed[1]]);
  });
});

describe('audit groups', () => {
  it('puts every record type in exactly one area', () => {
    expect(new Set(AUDITED_TABLES).size).toBe(AUDITED_TABLES.length);
    for (const table of AUDITED_TABLES) expect(auditTableGroup(table)).not.toBeNull();
    expect(auditTableGroup('money_collections')).toBe('money');
    expect(auditTableGroup('daily_stock_counts')).toBe('bar');
    expect(auditTableGroup('salary_employees')).toBe('people');
    expect(auditTableGroup('expense_presets')).toBe('club');
    expect(auditTableGroup('mystery')).toBeNull();
    expect(auditTablesOfGroup('all')).toBe(AUDITED_TABLES);
    expect(auditTablesOfGroup('people')).toEqual(['club_memberships', 'salary_employees']);
  });
});

describe('auditFieldChanges for the records 183 logs', () => {
  it('lists the watched fields of a new product, leaving stock and an unset archive flag out', () => {
    expect(auditFieldChanges({
      table_name: 'products',
      action: 'insert',
      old_row: null,
      new_row: { id: 'p', club_id: 'c', name: 'Cola', category: 'drinks', sale_price: 8000, cost_price: 4500.5, low_stock_threshold: null, is_active: true, is_deleted: false, current_stock: 50, sort_order: 3, updated_at: 'x' },
    })).toEqual([
      { field: 'name', before: undefined, after: 'Cola' },
      { field: 'category', before: undefined, after: 'drinks' },
      { field: 'sale_price', before: undefined, after: 8000 },
      { field: 'cost_price', before: undefined, after: 4500.5 },
      { field: 'is_active', before: undefined, after: true },
    ]);
  });

  it('shows only watched columns of an edit, not the stock it moved', () => {
    expect(auditFieldChanges({
      table_name: 'products',
      action: 'update',
      old_row: { name: 'Cola', sale_price: 8000, current_stock: 50, updated_at: 'a' },
      new_row: { name: 'Cola', sale_price: 9000, current_stock: 40, updated_at: 'b' },
    })).toEqual([{ field: 'sale_price', before: 8000, after: 9000 }]);
  });

  it('reads a stock count as its closing stock and one adjustment', () => {
    expect(auditFieldChanges({
      table_name: 'daily_stock_counts',
      action: 'update',
      old_row: { closing_stock: 62, adjustment_quantity: 0, adjustment_reason: null, sold_quantity: 12, bar_income: 1 },
      new_row: { closing_stock: 59, adjustment_quantity: -3, adjustment_reason: 'expired: sour', sold_quantity: 12, bar_income: 1 },
    })).toEqual([
      { field: 'closing_stock', before: 62, after: 59 },
      { field: 'adjustment', before: null, after: { quantity: 3, sign: -1, kind: 'expired', note: 'sour' } },
    ]);
  });

  it('tells a member\'s new role and the pages it opened and closed', () => {
    expect(auditFieldChanges({
      table_name: 'club_memberships',
      action: 'update',
      old_row: { user_id: 'u', role: 'admin', feature_access: ['dashboard', 'reports', 'debts'] },
      new_row: { user_id: 'u', role: 'admin', feature_access: ['dashboard', 'reports', 'salaries'] },
    })).toEqual([
      { field: 'pages_opened', before: undefined, after: ['salaries'] },
      { field: 'pages_closed', before: undefined, after: ['debts'] },
    ]);
    // A viewer made an admin with no list of their own gets the admin's default pages.
    const promoted = auditFieldChanges({
      table_name: 'club_memberships',
      action: 'update',
      old_row: { role: 'viewer', feature_access: null },
      new_row: { role: 'admin', feature_access: null },
    });
    expect(promoted[0]).toEqual({ field: 'role', before: 'viewer', after: 'admin' });
    expect(promoted[1]).toMatchObject({ field: 'pages_opened', after: expect.arrayContaining(['daily_cash', 'expenses']) });
    expect(promoted).toHaveLength(2);
  });

  it('lists the pages of granted access as the role and list open them', () => {
    const [role, pages] = auditFieldChanges({ table_name: 'club_memberships', action: 'insert', old_row: null, new_row: { role: 'viewer', feature_access: ['reports'] } });
    expect(role).toEqual({ field: 'role', before: undefined, after: 'viewer' });
    expect(pages).toEqual({ field: 'pages', before: undefined, after: ['reports'] });
  });

  it('keeps a club\'s cleared payment method list as a change', () => {
    expect(auditFieldChanges({
      table_name: 'clubs',
      action: 'update',
      old_row: { name: 'Pixel', enabled_payment_methods: null, business_day_start_hour: 0, updated_at: 'a' },
      new_row: { name: 'Pixel', enabled_payment_methods: ['cash', 'card'], business_day_start_hour: 6, updated_at: 'b' },
    })).toEqual([
      { field: 'business_day_start_hour', before: 0, after: 6 },
      { field: 'enabled_payment_methods', before: null, after: ['cash', 'card'] },
    ]);
  });
});

describe('the first day of the QR field', () => {
  it('is a change of the club like any other setting (243)', () => {
    expect(auditFieldChanges({ table_name: 'clubs', action: 'update', old_row: { name: 'Pixel', qr_income_from: null }, new_row: { name: 'Pixel', qr_income_from: '2027-01-01' } }))
      .toEqual([{ field: 'qr_income_from', before: null, after: '2027-01-01' }]);
  });
});

describe('Terminal from the approved reports (265)', () => {
  const update = (before: Record<string, unknown>, after: Record<string, unknown>) => auditFieldChanges({ table_name: 'daily_cash_entries', action: 'update', old_row: before, new_row: after });

  it('is said beside the amount, so a missing one is not only a 0, and a report of 0 is not an entry without a change', () => {
    expect(update({ terminal_income: 0, terminal_kind: 'missing' }, { terminal_income: 900, terminal_kind: 'report' })).toEqual([
      { field: 'terminal_income', before: 0, after: 900 }, { field: 'terminal_kind', before: 'missing', after: 'report' },
    ]);
    expect(update({ terminal_income: 0, terminal_kind: 'missing' }, { terminal_income: 0, terminal_kind: 'report' })).toEqual([{ field: 'terminal_kind', before: 'missing', after: 'report' }]);
    // A typed day says nothing of it.
    expect(update({ terminal_income: 1, terminal_kind: null }, { terminal_income: 2, terminal_kind: null })).toEqual([{ field: 'terminal_income', before: 1, after: 2 }]);
    expect(auditFieldChanges({ table_name: 'daily_cash_entries', action: 'delete', old_row: { terminal_income: 1, terminal_kind: null }, new_row: null })).toEqual([{ field: 'terminal_income', before: 1, after: undefined }]);
    expect(auditFieldKind('terminal_kind')).toBe('terminalKind');
  });

  it('has its first day in the club\'s history, as a date', () => {
    expect(auditFieldChanges({ table_name: 'clubs', action: 'update', old_row: { terminal_reports_from: null }, new_row: { terminal_reports_from: '2027-01-02' } }))
      .toEqual([{ field: 'terminal_reports_from', before: null, after: '2027-01-02' }]);
    expect(auditFieldKind('terminal_reports_from')).toBe('date');
  });

  it('is named in every language, the field, its values and the setting', () => {
    for (const { history } of [en, ru, uz]) {
      expect([history.fields.terminal_kind, history.fields.terminal_reports_from]).toEqual([expect.stringMatching(/./), expect.stringMatching(/./)]);
      expect(Object.keys(history.terminalKinds)).toEqual(['report', 'missing', 'maintenance']);
    }
  });
});

describe('auditFieldKind by table', () => {
  it('reads the new settings, people and bar fields', () => {
    expect(auditFieldKind('sale_price')).toBe('unitMoney');
    expect(auditFieldKind('monthly_amount')).toBe('money');
    expect(auditFieldKind('role')).toBe('role');
    expect(auditFieldKind('pages_opened')).toBe('pages');
    expect(auditFieldKind('business_day_start_hour')).toBe('hour');
    expect(auditFieldKind('enabled_payment_methods')).toBe('methods');
    expect(auditFieldKind('internet_payment_day')).toBe('dayOfMonth');
    expect(auditFieldKind('qr_income_from')).toBe('date');
    expect(auditFieldKind('adjustment')).toBe('stockAdjustment');
    expect(auditFieldKind('archived_at')).toBe('dateTime');
    // A product's category is the club's own text, a planned expense's is an expense category.
    expect(auditFieldKind('category', 'products')).toBe('text');
    expect(auditFieldKind('category', 'expense_presets')).toBe('category');
    expect(auditFieldKind('reason', 'cash_shortages')).toBe('shortageReason');
  });
});

describe('auditRecordSubject and auditReferencedIds', () => {
  const base = { changed_by: 'owner', row_id: null, old_row: null, new_row: null };
  it('names what an entry is about', () => {
    expect(auditRecordSubject({ ...base, table_name: 'products', action: 'insert', new_row: { name: ' Cola ' } } as never)).toEqual({ kind: 'text', value: 'Cola' });
    expect(auditRecordSubject({ ...base, table_name: 'daily_stock_counts', old_row: { product_id: 'p1' }, new_row: { product_id: 'p1' } } as never)).toEqual({ kind: 'product', id: 'p1' });
    expect(auditRecordSubject({ ...base, table_name: 'club_memberships', row_id: 'u2', old_row: { role: 'admin' } } as never)).toEqual({ kind: 'person', id: 'u2' });
    expect(auditRecordSubject({ ...base, table_name: 'salary_entries', new_row: { employee_id: 'e1' } } as never)).toEqual({ kind: 'employee', id: 'e1' });
    expect(auditRecordSubject({ ...base, table_name: 'expenses', new_row: { name: 'x' } } as never)).toBeNull();
  });

  it('collects the ids to resolve, once each', () => {
    expect(auditReferencedIds([
      { ...base, table_name: 'promotions', old_row: { product_id: 'p1', created_by: 'admin' }, new_row: { product_id: 'p2', created_by: 'admin' } },
      { ...base, table_name: 'club_memberships', row_id: 'u2', old_row: { role: 'admin' } },
      { ...base, table_name: 'salary_entries', new_row: { employee_id: 'e1' } },
    ] as never)).toEqual({ users: ['owner', 'admin', 'u2'], products: ['p1', 'p2'], employees: ['e1'] });
  });
});

describe('auditRecordHref', () => {
  it('opens a day-based record on its day', () => {
    expect(auditRecordHref('expenses', '2026-11-05')).toBe('/reports?from=2026-11-05&to=2026-11-05&category=expense');
    expect(auditRecordHref('daily_cash_entries', '2026-11-05')).toBe('/reports?from=2026-11-05&to=2026-11-05');
    expect(auditRecordHref('debt_payments', null)).toBe('/reports?category=debt_payment');
    expect(auditRecordHref('stock_purchases', '2026-11-05')).toBe('/closing-stock?date=2026-11-05');
    expect(auditRecordHref('stock_purchases', null)).toBe('/stock-purchase');
  });

  it('opens owner money, debts and the reserve on their pages', () => {
    expect(auditRecordHref('owner_withdrawals', '2026-11-01')).toBe('/money-taken/history');
    expect(auditRecordHref('new_debts', '2026-11-01')).toBe('/debts');
    expect(auditRecordHref('owner_reserve_entries', null)).toBe('/reserve?view=history');
  });

  it('opens bar, team and settings records on the page that owns them', () => {
    expect(auditRecordHref('products', null)).toBe('/products');
    expect(auditRecordHref('daily_stock_counts', '2026-11-05')).toBe('/closing-stock?date=2026-11-05');
    expect(auditRecordHref('promotions', null)).toBe('/promotions');
    expect(auditRecordHref('club_memberships', null)).toBe('/team');
    expect(auditRecordHref('clubs', null)).toBe('/settings');
    expect(auditRecordHref('expense_presets', null)).toBe('/settings');
    expect(auditRecordHref('salary_employees', null, { id: 'e1' })).toBe('/salaries/employees/e1');
    expect(auditRecordHref('salary_entries', '2026-11-05', { employee_id: 'e1' })).toBe('/salaries/employees/e1');
    expect(auditRecordHref('money_collections', '2026-11-05')).toBe('/collected?from=2026-11-05&to=2026-11-05');
  });

  it('has nowhere to go for an unknown table', () => {
    expect(auditRecordHref('mystery', '2026-11-01')).toBeNull();
  });
});

describe('a closed month (278)', () => {
  const row = { club_id: 'c', month: '2026-12-01', closed_by: 'u', closed_at: '2027-01-02T09:00:00Z' };

  it('shows its month when it was closed and when it was reopened, and opens Owner Profit', () => {
    expect(auditFieldChanges({ table_name: 'month_closes', action: 'insert', old_row: null, new_row: row })).toEqual([{ field: 'month', before: undefined, after: '2026-12-01' }]);
    expect(auditFieldChanges({ table_name: 'month_closes', action: 'delete', old_row: row, new_row: null })).toEqual([{ field: 'month', before: '2026-12-01', after: undefined }]);
    expect(auditFieldKind('month', 'month_closes')).toBe('month');
    expect(auditEntryDate(row)).toBeNull();
    expect(auditRecordHref('month_closes', null)).toBe('/money-taken');
  });
});
