import { describe, expect, it } from 'vitest';
import {
  activityAuthor,
  buildActivityNotice,
  buildActivityNotices,
  mergeActivityRows,
  type ActivityAction,
  type ActivityAuditRow,
  type ActivityLookups,
} from './activityNotification';

const OWNER = 'user-owner';
const ADMIN = 'user-admin';

const lookups: ActivityLookups = {
  people: new Map([[OWNER, 'Jasur'], [ADMIN, 'Aziz'], ['user-new', 'Dilnoza']]),
  products: new Map([['prod-1', 'Cola'], ['prod-2', 'Pepsi']]),
  employees: new Map([['emp-1', 'Izzat']]),
  debts: new Map([['debt-1', 'Bekzod']]),
  shortages: new Map([
    ['short-1', { amount: 50_000, date: '2026-11-20', created_at: '2026-11-20T10:00:00.000000+00:00' }],
  ]),
};

let nextId = 1;
function log(
  table: string,
  action: ActivityAction,
  oldRow: Record<string, unknown> | null,
  newRow: Record<string, unknown> | null,
  options: { rowId?: string | null; by?: string | null; id?: number } = {},
): ActivityAuditRow {
  return {
    id: options.id ?? nextId++,
    club_id: 'club-1',
    table_name: table,
    row_id: options.rowId === undefined ? String((newRow ?? oldRow)?.id ?? 'row-1') : options.rowId,
    action,
    old_row: oldRow,
    new_row: newRow,
    changed_by: options.by === undefined ? OWNER : options.by,
    changed_at: '2026-11-24T10:00:00Z',
    changed_on: '2026-11-24',
  };
}

const text = (...rows: ActivityAuditRow[]) => buildActivityNotices(rows, lookups).map((notice) => notice.text);
const one = (...rows: ActivityAuditRow[]) => {
  const notices = buildActivityNotices(rows, lookups);
  expect(notices).toHaveLength(1);
  return notices[0];
};

const product = {
  id: 'prod-1', name: 'Cola', category: 'Напитки', sale_price: 12000, cost_price: 8000.5,
  low_stock_threshold: null, is_active: true, is_deleted: false, current_stock: 10, sort_order: 1,
};

describe('mergeActivityRows', () => {
  it('joins later edits of one record by the same person into one before → after change', () => {
    const changes = mergeActivityRows([
      log('club_memberships', 'update', { role: 'admin', feature_access: null }, { role: 'admin', feature_access: ['reports'] }, { rowId: 'u1', id: 1 }),
      log('products', 'update', product, { ...product, name: 'Coca-Cola' }, { id: 2 }),
      log('club_memberships', 'update', { role: 'admin', feature_access: ['reports'] }, { role: 'admin', feature_access: ['reports', 'debts'] }, { rowId: 'u1', id: 3 }),
    ]);
    expect(changes.map((item) => [item.table, item.rows.map((row) => row.id)])).toEqual([
      ['club_memberships', [1, 3]],
      ['products', [2]],
    ]);
    expect(changes[0].before).toEqual({ role: 'admin', feature_access: null });
    expect(changes[0].after).toEqual({ role: 'admin', feature_access: ['reports', 'debts'] });
  });

  it('keeps a creation followed by edits as a creation with the final values', () => {
    const [created] = mergeActivityRows([
      log('products', 'insert', null, product, { id: 1 }),
      log('products', 'update', product, { ...product, sale_price: 13000 }, { id: 2 }),
    ]);
    expect(created).toMatchObject({ action: 'insert', before: null, after: { sale_price: 13000 } });
  });

  it('keeps edits by different people, and a deletion after an edit, apart', () => {
    const changes = mergeActivityRows([
      log('products', 'update', product, { ...product, name: 'A' }, { id: 1, by: OWNER }),
      log('products', 'update', { ...product, name: 'A' }, { ...product, name: 'B' }, { id: 2, by: ADMIN }),
      log('promotions', 'update', { id: 'p1', name: 'X' }, { id: 'p1', name: 'Y' }, { id: 3 }),
      log('promotions', 'delete', { id: 'p1', name: 'Y' }, null, { id: 4 }),
    ]);
    expect(changes.map((item) => item.rows.map((row) => row.id))).toEqual([[1], [2], [3], [4]]);
  });

  it('joins the methods of one removed collection, and sorts by log id', () => {
    const changes = mergeActivityRows([
      log('money_collections', 'delete', { id: 'm2', request_id: 'req-1', payment_method: 'card', amount: 200 }, null, { id: 6 }),
      log('money_collections', 'delete', { id: 'm1', request_id: 'req-1', payment_method: 'cash', amount: 100 }, null, { id: 5 }),
      log('money_collections', 'delete', { id: 'm3', request_id: 'req-2', payment_method: 'cash', amount: 300 }, null, { id: 7 }),
    ]);
    expect(changes.map((item) => item.rows.map((row) => row.id))).toEqual([[5, 6], [7]]);
  });
});

describe('activityAuthor', () => {
  it('names the person, a removed person, or the system', () => {
    expect(activityAuthor(OWNER, lookups.people)).toBe('Jasur');
    expect(activityAuthor('user-gone', lookups.people)).toBe('Пользователь');
    expect(activityAuthor(null, lookups.people)).toBe('Система');
  });
});

describe('products', () => {
  it('announces a new product with prices that keep their fractions', () => {
    expect(text(log('products', 'insert', null, product))).toEqual([
      '🆕 Новый товар бара: Cola\nНапитки · продажа 12 000 UZS · себестоимость 8 000,5 UZS\nJasur',
    ]);
  });

  it('lists each changed field as old → new', () => {
    const notice = one(log('products', 'update', product, {
      ...product, name: 'Coca-Cola', sale_price: 13000, low_stock_threshold: 5, is_active: false,
    }, { by: ADMIN }));
    expect(notice).toMatchObject({ chat: 'club' });
    expect(notice.text).toBe([
      '✏️ Изменён товар бара: Coca-Cola',
      'Название: Cola → Coca-Cola',
      'Цена продажи: 12 000 UZS → 13 000 UZS',
      'Порог остатка: — → 5 шт.',
      'Продаётся: да → нет',
      'Aziz',
    ].join('\n'));
  });

  it('says a product was archived, even though archiving zeroes its stock', () => {
    expect(text(log('products', 'update', product, { ...product, is_deleted: true, is_active: false, current_stock: 0 }))).toEqual([
      '🗄 Товар убран в архив: Cola\nJasur',
    ]);
  });

  it('stays silent when a purchase removal moved stock and cost, or nothing visible changed', () => {
    expect(text(log('products', 'update', product, { ...product, cost_price: 7000, current_stock: 4 }))).toEqual([]);
    expect(text(log('products', 'update', product, { ...product, sort_order: 9 }))).toEqual([]);
    expect(text(log('products', 'delete', product, null))).toEqual([]);
  });

  it('keeps a person\u2019s edits when stock moved between them, telling only what they changed', () => {
    const counted = { ...product, current_stock: 6 };
    const notices = buildActivityNotices([
      log('products', 'update', product, { ...product, sale_price: 13000 }, { id: 1 }),
      // A purchase removed between the edits, by the same person.
      log('products', 'update', { ...product, sale_price: 13000 }, { ...product, sale_price: 13000, cost_price: 7500, current_stock: 6 }, { id: 2 }),
      // The closing save moved stock without a log row; the next edit starts from it.
      log('products', 'update', { ...counted, sale_price: 13000, cost_price: 7500 }, { ...counted, sale_price: 13000, cost_price: 7500, name: 'Coca-Cola' }, { id: 3 }),
    ], lookups);
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toBe([
      '✏️ Изменён товар бара: Coca-Cola',
      'Название: Cola → Coca-Cola',
      'Цена продажи: 12 000 UZS → 13 000 UZS',
      'Jasur',
    ].join('\n'));
    expect(notices[0].logIds).toEqual([1, 3]);
  });
});

describe('closing stock', () => {
  const count = {
    id: 'count-1', product_id: 'prod-1', date: '2026-11-23', closing_stock: 10, added_today: 0,
    adjustment_quantity: 0, adjustment_reason: null,
  };

  it('keeps a plain re-count out of the groups, sold or not', () => {
    expect(text(log('daily_stock_counts', 'update', count, { ...count, closing_stock: 8 }))).toEqual([]);
    const sold = { ...count, date: '2026-12-05', closing_stock: 8, sold_quantity: 2 };
    expect(text(log('daily_stock_counts', 'update', sold, { ...sold, closing_stock: 7, sold_quantity: 3 }))).toEqual([]);
  });

  it('announces a correction set, changed or removed, with its note', () => {
    const corrected = { ...count, closing_stock: 12, adjustment_quantity: 2, adjustment_reason: 'correction: found a box' };
    expect(text(log('daily_stock_counts', 'update', count, corrected))).toEqual([[
      '✏️ Изменён остаток бара: Cola',
      'сохранённый подсчёт · 23 ноября',
      'Остаток: 10 шт. → 12 шт.',
      'Корректировка: — → +2 шт. (больше ожидаемого)',
      'Jasur: found a box',
    ].join('\n')]);
    expect(text(log('daily_stock_counts', 'update', corrected, count))[0]).toContain('Корректировка: +2 шт. (больше ожидаемого) → —');
  });

  it('leaves a write-off alone to /api/stock-write-offs, and a purchase to its own notice', () => {
    const writtenOff = { ...count, closing_stock: 9, adjustment_quantity: -1, adjustment_reason: 'shortage' };
    expect(text(log('daily_stock_counts', 'update', count, writtenOff))).toEqual([]);
    expect(text(log('daily_stock_counts', 'update', count, { ...writtenOff, closing_stock: 10 }))).toEqual([]);
    expect(text(log('daily_stock_counts', 'update', count, { ...count, closing_stock: 15, added_today: 5 }))).toEqual([]);
    expect(text(log('daily_stock_counts', 'update', count, { ...count }))).toEqual([]);
  });

  it('does not take the evening\u2019s first count over a write-off placeholder for a change', () => {
    // A write-off saved on the open day before the count leaves nothing sold yet.
    const placeholder = { ...count, date: '2026-11-24', closing_stock: 9, sold_quantity: 0, adjustment_quantity: -1, adjustment_reason: 'shortage' };
    expect(text(log('daily_stock_counts', 'update', placeholder, { ...placeholder, closing_stock: 4, sold_quantity: 5 }))).toEqual([]);
    // A correction changed with that first count is still news, without the count itself.
    const correctionPlaceholder = { ...placeholder, closing_stock: 11, adjustment_quantity: 1, adjustment_reason: 'correction' };
    expect(text(log('daily_stock_counts', 'update', correctionPlaceholder, { ...correctionPlaceholder, closing_stock: 7, sold_quantity: 5, adjustment_quantity: 2 }))).toEqual([
      '✏️ Изменён остаток бара: Cola\n24 ноября\nКорректировка: +1 шт. (больше ожидаемого) → +2 шт. (больше ожидаемого)\nJasur',
    ]);
  });

  it('keeps a re-count saved together with a write-off out (the write-off has its own notice)', () => {
    expect(text(log('daily_stock_counts', 'update', count, {
      ...count, closing_stock: 6, adjustment_quantity: -1, adjustment_reason: 'expired: old',
    }))).toEqual([]);
  });
});

describe('promotions', () => {
  const promotion = {
    id: 'promo-1', name: 'Cola for 100k', product_id: 'prod-1', free_quantity: 1, min_spend: 100000,
    starts_on: '2026-11-01', ends_on: null, is_active: true,
  };

  it('announces a creation and a deletion with the rule', () => {
    expect(text(log('promotions', 'insert', null, promotion))).toEqual([
      '🎁 Новая акция: Cola for 100k\n1 шт. Cola бесплатно · при чеке от 100 000 UZS · с 1 ноября\nJasur',
    ]);
    expect(text(log('promotions', 'delete', { ...promotion, ends_on: '2026-11-30' }, null))).toEqual([
      '🗑 Удалена акция: Cola for 100k\n1 шт. Cola бесплатно · при чеке от 100 000 UZS · 1 ноября – 30 ноября\nУдалил(а) Jasur',
    ]);
  });

  it('announces switching a promotion off or on in one line', () => {
    expect(text(log('promotions', 'update', promotion, { ...promotion, is_active: false }))[0]).toMatch(/^⏸ Акция выключена: Cola for 100k/);
    expect(text(log('promotions', 'update', { ...promotion, is_active: false }, promotion))[0]).toMatch(/^▶️ Акция включена: Cola for 100k/);
  });

  it('lists changed fields of an edit', () => {
    const [message] = text(log('promotions', 'update', promotion, {
      ...promotion, product_id: 'prod-2', min_spend: 150000, ends_on: '2026-12-31', is_active: false,
    }));
    expect(message).toBe([
      '✏️ Изменена акция: Cola for 100k',
      'Товар: Cola → Pepsi',
      'Чек от: 100 000 UZS → 150 000 UZS',
      'Окончание: — → 31 декабря',
      'Действует: да → нет',
      'Jasur',
    ].join('\n'));
    expect(text(log('promotions', 'update', promotion, { ...promotion }))).toEqual([]);
  });
});

describe('team access', () => {
  it('announces access granted with the sections it opens', () => {
    expect(text(log('club_memberships', 'insert', null, {
      club_id: 'club-1', user_id: 'user-new', role: 'viewer', feature_access: ['reports', 'debts'],
    }, { rowId: 'user-new' }))).toEqual([
      '👤 Выдан доступ: Dilnoza\nРоль: Наблюдатель\nРазделы: Отчёты, Долги\nJasur',
    ]);
    expect(text(log('club_memberships', 'insert', null, { user_id: 'user-new', role: 'owner' }, { rowId: 'user-new' }))).toEqual([
      '👤 Выдан доступ: Dilnoza\nРоль: Владелец\nJasur',
    ]);
  });

  it('announces a role change and page access opened and closed, merged into one message', () => {
    const notices = buildActivityNotices([
      log('club_memberships', 'update', { user_id: 'user-new', role: 'viewer', feature_access: ['reports', 'debts'] },
        { user_id: 'user-new', role: 'viewer', feature_access: ['reports'] }, { rowId: 'user-new' }),
      log('club_memberships', 'update', { user_id: 'user-new', role: 'viewer', feature_access: ['reports'] },
        { user_id: 'user-new', role: 'admin', feature_access: ['reports', 'daily_cash'] }, { rowId: 'user-new' }),
    ], lookups);
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toBe([
      '🔑 Изменён доступ: Dilnoza',
      'Роль: Наблюдатель → Администратор',
      'Открыто: Дневная касса',
      'Закрыто: Долги',
      'Jasur',
    ].join('\n'));
    expect(notices[0].logIds).toHaveLength(2);
  });

  it('announces access removed, and stays silent when nothing effective changed', () => {
    expect(text(log('club_memberships', 'delete', { user_id: 'user-gone', role: 'admin' }, null, { rowId: 'user-gone' }))).toEqual([
      '🚫 Доступ закрыт: Пользователь\nРоль была: Администратор\nЗакрыл(а) Jasur',
    ]);
    // An owner reaches every section whatever the stored list says.
    expect(text(log('club_memberships', 'update', { user_id: OWNER, role: 'owner', feature_access: null },
      { user_id: OWNER, role: 'owner', feature_access: ['reports'] }, { rowId: OWNER }))).toEqual([]);
  });
});

describe('club settings', () => {
  const club = {
    id: 'club-1', name: 'Pixel', address: null, business_day_start_hour: 0,
    enabled_payment_methods: ['cash', 'terminal'], internet_payment_day: null,
  };

  it('lists the changed settings', () => {
    expect(text(log('clubs', 'update', club, {
      ...club, address: 'Matbuotchilar 17', business_day_start_hour: 6, enabled_payment_methods: ['cash', 'terminal', 'card'], internet_payment_day: 5,
    }))).toEqual([[
      '⚙️ Изменены настройки клуба',
      'Адрес: — → Matbuotchilar 17',
      'Начало рабочего дня: 0:00 → 6:00',
      'Способы оплаты: Наличные, Терминал → Наличные, Терминал, Карта',
      'День оплаты интернета: — → 5-е число',
      'Jasur',
    ].join('\n')]);
    expect(text(log('clubs', 'update', club, { ...club, name: 'Pixel Gaming', enabled_payment_methods: null }))[0])
      .toContain('Способы оплаты: Наличные, Терминал → все');
    expect(text(log('clubs', 'update', club, { ...club }))).toEqual([]);
    // Set by maintenance (243): in the history, and no news for the group.
    expect(text(log('clubs', 'update', club, { ...club, qr_income_from: '2027-01-01' }))).toEqual([]);
    expect(text(log('clubs', 'update', club, { ...club, terminal_reports_from: '2027-01-01' }))).toEqual([]);
  });
});

describe('planned expenses', () => {
  const preset = {
    id: 'pre-1', name: 'Rent', category: 'rent', payment_source: 'game_club', payment_method: null, monthly_amount: 5_000_000, archived_at: null,
  };

  it('announces a new, changed, archived and restored planned expense', () => {
    expect(text(log('expense_presets', 'insert', null, preset))).toEqual([
      '🗓 Новый плановый расход: Rent\nИгровой клуб · Аренда · 5 000 000 UZS в месяц\nJasur',
    ]);
    expect(text(log('expense_presets', 'update', preset, { ...preset, payment_method: 'card', monthly_amount: 6_000_000 }))).toEqual([[
      '✏️ Изменён плановый расход: Rent',
      'Оплата: любая → Карта',
      'Сумма: 5 000 000 UZS в месяц → 6 000 000 UZS в месяц',
      'Jasur',
    ].join('\n')]);
    const archived = { ...preset, archived_at: '2026-11-24T10:00:00Z' };
    expect(text(log('expense_presets', 'update', preset, archived))).toEqual(['🗄 Плановый расход в архиве: Rent\nJasur']);
    expect(text(log('expense_presets', 'update', archived, preset))).toEqual(['↩️ Плановый расход возвращён из архива: Rent\nJasur']);
    expect(text(log('expense_presets', 'update', preset, { ...preset }))).toEqual([]);
  });
});

describe('salaries', () => {
  it('leaves employee details to /api/salaries', () => {
    expect(text(log('salary_employees', 'update', { id: 'emp-1', name: 'Izzat', job_title: '' }, { id: 'emp-1', name: 'Izzatbek', job_title: 'Admin' }))).toEqual([]);
  });

  it('leaves a corrected payment method to the expense change notice', () => {
    expect(text(log('salary_entries', 'update', { id: 's1', payment_method: 'cash' }, { id: 's1', payment_method: 'card' }))).toEqual([]);
  });

  it('tells the owners’ group about a shortage recovered later, not one saved with its shortage', () => {
    const fine = { id: 'fine-1', employee_id: 'emp-1', amount: 20_000, kind: 'fine', cash_shortage_id: 'short-1', created_at: '2026-11-22T08:00:00+00:00' };
    expect(one(log('salary_entries', 'insert', null, fine))).toEqual({
      chat: 'owners',
      text: '↩️ Недостача: удержано из зарплаты 20 000 UZS\nIzzat · недостача 50 000 UZS от 20 ноября\nJasur',
      logIds: [expect.any(Number)],
    });
    expect(text(log('salary_entries', 'insert', null, { ...fine, created_at: '2026-11-20T10:00:00+00:00' }))).toEqual([]);
    expect(text(log('salary_entries', 'insert', null, { ...fine, cash_shortage_id: 'short-unknown' }))).toEqual([]);
  });
});

describe('owner money', () => {
  const withdrawal = {
    id: 'w1', period_month: '2026-11-01', source: 'game_club', payment_method: 'cash', amount: 3_000_000, comment: 'для ремонта дома',
  };

  it('announces a withdrawal, its edit and its deletion', () => {
    expect(text(log('owner_withdrawals', 'insert', null, withdrawal))).toEqual([
      '💰 Владелец забрал прибыль: 3 000 000 UZS\nИгровой клуб · Наличные · за ноябрь 2026\nJasur: для ремонта дома',
    ]);
    expect(text(log('owner_withdrawals', 'update', withdrawal, { ...withdrawal, amount: 2_500_000 }))).toEqual([[
      '✏️ Изменено снятие прибыли: 2 500 000 UZS',
      'Игровой клуб · Наличные · за ноябрь 2026',
      'Сумма: 3 000 000 UZS → 2 500 000 UZS',
      'Изменил(а) Jasur',
    ].join('\n')]);
    expect(text(log('owner_withdrawals', 'delete', withdrawal, null, { by: ADMIN }))).toEqual([
      '🗑 Удалено снятие прибыли: 3 000 000 UZS\nИгровой клуб · Наличные · за ноябрь 2026\n💬 для ремонта дома\nУдалил(а) Aziz',
    ]);
    expect(text(log('owner_withdrawals', 'update', withdrawal, { ...withdrawal }))).toEqual([]);
  });

  it('names collected money or the reserve as where a withdrawal came from (218)', () => {
    const collected = { ...withdrawal, id: 'w5', paid_from_collected: true, taken_on: '2026-11-20' };
    expect(text(log('owner_withdrawals', 'insert', null, collected))).toEqual([
      '💰 Владелец забрал из собранных денег: 3 000 000 UZS\nИгровой клуб · Наличные · за ноябрь 2026 · 20 ноября\nJasur: для ремонта дома',
    ]);
    const reserve = {
      id: 'w6', period_month: '2026-11-01', source: 'reserve', payment_method: null, paid_from_collected: false,
      taken_on: '2026-11-21', amount: 1_200_000, comment: 'забрал домой из резерва',
    };
    expect(text(log('owner_withdrawals', 'insert', null, reserve))).toEqual([
      '💰 Владелец забрал из резерва: 1 200 000 UZS\nРезерв · 21 ноября\nJasur: забрал домой из резерва',
    ]);
    expect(text(log('owner_withdrawals', 'delete', reserve, null, { by: ADMIN }))[0]).toMatch(/^🗑 Удалено снятие из резерва: 1 200 000 UZS\nРезерв · 21 ноября\n/);
  });

  it('tells one "withdraw all" of several methods and the bar as one message', () => {
    const at = '2026-11-24T10:00:00.123456+00:00';
    const part = (id: string, source: string, paymentMethod: string | null, amount: number) => log('owner_withdrawals', 'insert', null, {
      id, period_month: '2026-11-01', source, payment_method: paymentMethod, amount, comment: 'всё за ноябрь владельцу сегодня', created_at: at,
    });
    const notices = buildActivityNotices([
      part('w1', 'game_club', 'cash', 2_000_000),
      part('w2', 'game_club', 'terminal', 500_000),
      part('w3', 'bar', null, 300_000),
      // Another withdrawal saved later is its own message.
      log('owner_withdrawals', 'insert', null, { ...withdrawal, id: 'w4', created_at: '2026-11-24T11:00:00+00:00' }),
    ], lookups);
    expect(notices.map((notice) => notice.text)).toEqual([
      '💰 Владелец забрал прибыль: 2 800 000 UZS\nНаличные 2 000 000 · Терминал 500 000 · Бар 300 000 · за ноябрь 2026\nJasur: всё за ноябрь владельцу сегодня',
      '💰 Владелец забрал прибыль: 3 000 000 UZS\nИгровой клуб · Наличные · за ноябрь 2026\nJasur: для ремонта дома',
    ]);
    expect(notices[0].logIds).toHaveLength(3);
  });

  it('announces a profit carryover and its deletion', () => {
    const carry = { id: 'c1', from_month: '2026-10-01', to_month: '2026-11-01', source: 'bar', payment_method: null, amount: 400_000, comment: null };
    expect(text(log('owner_profit_carryovers', 'insert', null, carry))).toEqual([
      '➡️ Прибыль перенесена на следующий месяц: 400 000 UZS\nБар · октябрь 2026 → ноябрь 2026\nJasur',
    ]);
    expect(text(log('owner_profit_carryovers', 'delete', carry, null))[0]).toMatch(/^🗑 Удалён перенос прибыли: 400 000 UZS/);
    expect(text(log('owner_profit_carryovers', 'update', carry, { ...carry, amount: 300_000 }))[0]).toContain('Сумма: 400 000 UZS → 300 000 UZS');
  });
});

describe('a bar delivery saved as one (258)', () => {
  const at = '2026-12-29T10:00:00.123456+00:00';
  const bought = (id: string, productId: string, quantity: number, cost: number, more: Record<string, unknown> = {}) => ({
    id, product_id: productId, quantity, cost_price: cost, payment_method: 'cash', date: '2026-12-29', comment: 'Поставка', created_at: at, paid_from_collected: false, ...more,
  });
  const insert = (row: Record<string, unknown>, options: Parameters<typeof log>[4] = {}) => log('stock_purchases', 'insert', null, row, options);

  it('tells its purchases as one image with a caption, and a text that lists every product', () => {
    const rows = [insert(bought('b1', 'prod-2', 12, 7000)), insert(bought('b2', 'prod-1', 24, 8500.5)), insert(bought('b3', 'prod-1', 1, 8000))];
    const notice = one(...rows);
    expect(notice.logIds).toEqual(rows.map((row) => row.id));
    expect(notice.chat).toBe('club');
    const facts = '🧾 2 товара · 37 шт.\n💵 Наличные · Касса бара\n📅 29 декабря\n👤 Jasur: Поставка';
    expect(notice.text).toBe(`📦 Закупка бара: 296 012 UZS\n${facts}`);
    expect(notice.image?.text).toBe([
      '📦 Закупка бара: 296 012 UZS',
      '🔹 Cola: 24 шт. × 8 500,5 UZS = 204 012 UZS',
      '🔹 Cola: 1 шт. × 8 000 UZS = 8 000 UZS',
      '🔹 Pepsi: 12 шт. × 7 000 UZS = 84 000 UZS',
      facts,
    ].join('\n'));
    expect(notice.image?.delivery).toMatchObject({ date: '2026-12-29', paymentMethod: 'cash', fromCollected: false });
    expect(notice.image?.delivery.lines.map((line) => line.name)).toEqual(['Cola', 'Cola', 'Pepsi']);
  });

  it('names collected bar money, and lists 40 long names within one Telegram message', () => {
    const long = 'Очень длинное название товара бара, которое не помещается '.repeat(2);
    const many = buildActivityNotices(
      Array.from({ length: 40 }, (_, n) => insert(bought(`m${n}`, 'prod-long', 1000 + n, 123_456, { paid_from_collected: true, comment: 'Я'.repeat(250) }))),
      { ...lookups, products: new Map([['prod-long', long]]) },
    );
    expect(many).toHaveLength(1);
    expect(many[0].text).toContain('💵 Наличные · Собранные деньги бара');
    expect(many[0].text.length).toBeLessThan(1024);
    expect(many[0].image!.text.match(/🔹/g)).toHaveLength(40);
    expect(many[0].image!.text.length).toBeLessThan(4096);
  });

  it('keeps one purchase as it was, and purchases of another moment, person, day or source apart', () => {
    expect(one(insert(bought('b1', 'prod-1', 2, 8000)))).toMatchObject({ text: '📦 Закупка бара: 16 000 UZS\nCola · 2 шт. × 8 000 UZS · Наличные · 29 декабря\nJasur: Поставка' });
    expect(one(insert(bought('b1', 'prod-1', 2, 8000))).image).toBeUndefined();
    const other = [
      insert(bought('b2', 'prod-2', 1, 1, { created_at: '2026-12-29T10:00:01+00:00' })),
      insert(bought('b3', 'prod-2', 1, 1), { by: ADMIN }),
      insert(bought('b4', 'prod-2', 1, 1, { date: '2026-12-28' })),
      insert(bought('b5', 'prod-2', 1, 1, { paid_from_collected: true })),
    ];
    const notices = buildActivityNotices([insert(bought('b1', 'prod-1', 2, 8000)), ...other], lookups);
    expect(notices).toHaveLength(5);
    expect(notices.every((notice) => notice.image === undefined)).toBe(true);
  });

  it('tells a later correction or removal of one of its products by itself, and joins a correction to a purchase alone as before', () => {
    const [first, second] = [bought('b1', 'prod-1', 2, 8000), bought('b2', 'prod-2', 3, 7000)];
    const notices = buildActivityNotices([
      insert(first), insert(second),
      log('stock_purchases', 'update', first, { ...first, quantity: 1 }),
      log('stock_purchases', 'delete', second, null),
    ], lookups);
    expect(notices.map((notice) => notice.text.split('\n')[0])).toEqual(['📦 Закупка бара: 37 000 UZS', '✏️ Изменена закупка бара: 8 000 UZS', '🗑 Удалена закупка бара: 21 000 UZS']);
    expect(text(insert(first), log('stock_purchases', 'update', first, { ...first, quantity: 1 }))).toEqual([expect.stringMatching(/^📦 Закупка бара: 8 000 UZS/)]);
  });
});

describe('purchases, debts, collected money', () => {
  const purchase = { id: 'pu1', product_id: 'prod-1', quantity: 24, cost_price: 8500.5, payment_method: 'cash', date: '2026-11-24', comment: null };

  it('announces a purchase, its correction and its deletion', () => {
    expect(text(log('stock_purchases', 'insert', null, purchase))).toEqual([
      '📦 Закупка бара: 204 012 UZS\nCola · 24 шт. × 8 500,5 UZS · Наличные · 24 ноября\nJasur',
    ]);
    expect(text(log('stock_purchases', 'insert', null, { ...purchase, sale_price: 14000 }))[0]).toBe(
      '📦 Закупка бара: 204 012 UZS\nCola · 24 шт. × 8 500,5 UZS · Наличные · 24 ноября\nНовая цена продажи: 14 000 UZS\nJasur',
    );
    expect(text(log('stock_purchases', 'update', purchase, { ...purchase, quantity: 12 }))[0]).toContain('Количество: 24 шт. → 12 шт.');
    expect(text(log('stock_purchases', 'delete', purchase, null))[0]).toMatch(/^🗑 Удалена закупка бара: 204 012 UZS\n.*\nУдалил\(а\) Jasur$/);
  });

  it('announces a new debt and a debt payment, nothing else of them', () => {
    expect(text(log('new_debts', 'insert', null, { amount: 150_000, person_name: 'Bekzod', category: null, date: '2026-11-24', comment: 'взял в долг до пятницы точно' }))).toEqual([
      '📝 Новый долг: 150 000 UZS\nBekzod · 24 ноября\nJasur: взял в долг до пятницы точно',
    ]);
    expect(text(log('debt_payments', 'insert', null, { debt_id: 'debt-1', amount: 50_000, payment_method: 'card', date: '2026-11-24', comment: null }))).toEqual([
      '✅ Оплата долга: 50 000 UZS\n💳 Получено: картой\nBekzod · 24 ноября\nJasur',
    ]);
    expect(text(log('debt_payments', 'insert', null, { debt_id: 'debt-1', amount: 70_000, payment_method: 'cash', date: '2026-11-24', comment: 'Bekzod qolganini kechqurun olib keldi' }))).toEqual([
      '✅ Оплата долга: 70 000 UZS\n💵 Получено: наличными\nBekzod · 24 ноября\nJasur: Bekzod qolganini kechqurun olib keldi',
    ]);
    expect(text(log('debt_payments', 'insert', null, { debt_id: 'debt-1', amount: 30_000, payment_method: 'terminal', date: '2026-11-24', comment: null }))[0]).toContain('\n💳 Получено: через терминал\n');
    expect(text(log('new_debts', 'delete', { amount: 1 }, null), log('debt_payments', 'update', { amount: 1 }, { amount: 2 }))).toEqual([]);
  });

  it('announces a removed collection as one message for all its methods', () => {
    expect(text(
      log('money_collections', 'delete', { id: 'm1', request_id: 'req-1', date: '2026-11-23', payment_method: 'cash', amount: 300_000, comment: null }, null),
      log('money_collections', 'delete', { id: 'm2', request_id: 'req-1', date: '2026-11-23', payment_method: 'terminal', amount: 200_000, comment: null }, null),
    )).toEqual([
      '↩️ Сбор денег отменён: 500 000 UZS\nНаличные 300 000 · Терминал 200 000 · 23 ноября\nДеньги вернулись в кассу\nОтменил(а) Jasur',
    ]);
    expect(text(log('money_collections', 'update', { amount: 1 }, { amount: 2 }))).toEqual([]);
  });

  it('keeps a removed collection\'s bar cash out of the Game Club sum (201)', () => {
    expect(text(
      log('money_collections', 'delete', { id: 'm1', request_id: 'req-2', date: '2026-11-23', payment_method: 'cash', amount: 300_000, comment: null }, null),
      log('money_collections', 'delete', { id: 'm2', request_id: 'req-2', date: '2026-11-23', payment_method: 'bar', amount: 900_000, comment: null }, null),
    )).toEqual([
      '↩️ Сбор денег отменён: 300 000 UZS\n🍺 Бар: 900 000 UZS\nНаличные 300 000 · 23 ноября\nДеньги вернулись в кассу\nОтменил(а) Jasur',
    ]);
    expect(text(
      log('money_collections', 'delete', { id: 'm3', request_id: 'req-3', date: '2026-11-23', payment_method: 'bar', amount: 400_000, comment: null }, null),
    )).toEqual([
      '↩️ Сбор денег отменён\n🍺 Бар: 400 000 UZS\n23 ноября\nДеньги вернулись в кассу\nОтменил(а) Jasur',
    ]);
  });

  it('announces collected money moved into the reserve, not other reserve moves', () => {
    const move = { id: 'r1', kind: 'deposit', from_collected: true, payment_method: 'cash', amount: 100_000, entry_date: '2026-11-24', period_month: '2026-11-01', comment: null };
    expect(text(log('owner_reserve_entries', 'insert', null, move))).toEqual([
      '🏦 Собранные деньги в резерв: 100 000 UZS\nНаличные · 24 ноября\nJasur',
    ]);
    expect(text(log('owner_reserve_entries', 'insert', null, { ...move, from_collected: false }))).toEqual([]);
    // Collected bar money (201) is a bar deposit with no method.
    expect(text(log('owner_reserve_entries', 'insert', null, { ...move, source: 'bar', payment_method: null }))).toEqual([
      '🏦 Собранные деньги в резерв: 100 000 UZS\nБар · 24 ноября\nJasur',
    ]);
  });
});

describe('cash shortages', () => {
  it('tells only the owners’ group about a deleted shortage', () => {
    const shortage = { id: 'short-1', date: '2026-11-20', payment_source: 'game_club', payment_method: 'cash', amount: 50_000, comment: 'не хватило денег при сдаче смены' };
    expect(one(log('cash_shortages', 'delete', shortage, null))).toMatchObject({
      chat: 'owners',
      text: '🗑 Удалена недостача: 50 000 UZS\nИгровой клуб · Наличные · 20 ноября\n💬 не хватило денег при сдаче смены\nУдалил(а) Jasur',
    });
    expect(text(log('cash_shortages', 'update', shortage, { ...shortage, amount: 1 }))).toEqual([]);
  });
});

describe('buildActivityNotice', () => {
  it('ignores a table it has no message for', () => {
    expect(buildActivityNotice({ table: 'expenses', action: 'update', before: {}, after: {}, changedBy: null, rows: [] }, lookups)).toBeNull();
  });

  it('names the system for a change no user made', () => {
    expect(text(log('new_debts', 'insert', null, { amount: 1000, person_name: 'X', date: '2026-11-24' }, { by: null }))[0]).toMatch(/\nСистема$/);
  });
});

describe('an ingredient in grams (263)', () => {
  const measured: ActivityLookups = { ...lookups, products: new Map([['sugar', 'Сахар']]), units: new Map([['sugar', 'g']]) };
  const told = (...rows: ActivityAuditRow[]) => buildActivityNotices(rows, measured).map((notice) => notice.text.replace(/\u00a0/g, ' '))[0];
  const bought = { id: 'pu9', product_id: 'sugar', quantity: 1000, cost_price: 12.5, payment_method: 'cash', date: '2026-11-24', comment: null };
  const count = { id: 'c9', product_id: 'sugar', date: '2026-11-23', closing_stock: 760, sold_quantity: 0, added_today: 0, adjustment_quantity: 0, adjustment_reason: null };

  it('is bought, corrected and counted in grams', () => {
    expect(told(log('stock_purchases', 'insert', null, bought))).toContain('📦 Закупка бара: 12 500 UZS\nСахар · 1 000 г × 12,5 UZS');
    expect(told(log('stock_purchases', 'update', bought, { ...bought, quantity: 900, cost_price: 13 }))).toMatch(/Количество: 1 000 г → 900 г\nЦена за г: 12,5 UZS → 13 UZS/);
    const corrected = told(log('daily_stock_counts', 'update', count, { ...count, closing_stock: 790, adjustment_quantity: 30, adjustment_reason: 'correction' }));
    expect(corrected).toContain('Остаток: 760 г → 790 г');
    expect(corrected).toContain('Корректировка: — → +30 г (больше ожидаемого)');
    expect(corrected).not.toContain('Продано');
  });

  it('is added as an ingredient, with no sale price told', () => {
    const added = told(log('products', 'insert', null, { ...product, name: 'Сахар', sale_price: 0, cost_price: 0, is_ingredient: true, unit: 'g' }));
    expect(added).toContain('ингредиент');
    expect(added).not.toContain('продажа');
  });
});
