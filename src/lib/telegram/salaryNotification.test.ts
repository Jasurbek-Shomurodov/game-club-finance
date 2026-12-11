import { describe, expect, it } from 'vitest';
import { buildSalaryNotification, isStaffSalaryNotice } from './salaryNotification';

const base = { addedBy: 'Owner', employee: 'Izzat' };
const TODAY = '2026-11-15';

describe('buildSalaryNotification', () => {
  it('describes a salary payment with its source, method, date and comment', () => {
    expect(buildSalaryNotification({ ...base, event: 'payment', amount: 150000, date: '2026-10-01', comment: 'аванс', paymentMethod: 'cash', paymentSource: 'bar' }).split('\n')).toEqual([
      '💵 Зарплата Izzat: 150 000 сум',
      'Бар · Наличные · 1 октября',
      'Owner: аванс',
    ]);
  });

  it('describes an advance like a payment, under its own title', () => {
    expect(buildSalaryNotification({ ...base, event: 'advance', amount: 500000, date: '2026-10-03', comment: null, paymentMethod: 'terminal', paymentSource: 'game_club' }).split('\n')).toEqual([
      '💸 Аванс Izzat: 500 000 сум',
      'Игровой клуб · Терминал · 3 октября',
      'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'advance', amount: 500000, date: '2026-10-03', reason: 'ошибка' }).split('\n')[0])
      .toBe('🗑 Удалён аванс Izzat: 500 000 сум');
  });

  it('names the reserve and collected money the way an expense notice does (212)', () => {
    expect(buildSalaryNotification({ ...base, event: 'payment', amount: 150000, date: '2026-10-01', comment: null, paymentMethod: 'cash', paymentSource: 'game_club', paidFrom: 'reserve' }).split('\n')).toEqual([
      '💵 Зарплата Izzat: 150 000 сум',
      'Резерв · Сумы · 1 октября',
      'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'advance', amount: 500000, date: '2026-10-03', comment: null, paymentMethod: 'terminal', paymentSource: 'game_club', paidFrom: 'collected' }).split('\n')[1])
      .toBe('Игровой клуб · из собранных денег · Терминал · 3 октября');
    expect(buildSalaryNotification({ ...base, event: 'loan', amount: 9000, date: '2026-12-03', comment: null, paymentMethod: 'cash', paymentSource: 'bar', paidFrom: 'collected' }).split('\n')[1])
      .toBe('Бар · из собранных денег · Наличные · 3 декабря');
  });

  it('describes a loan like a payment under its own title, and a repayment by how it came back', () => {
    expect(buildSalaryNotification({ ...base, event: 'loan', amount: 9000000, date: '2026-12-03', comment: 'до января', paymentMethod: 'cash', paymentSource: 'bar' }).split('\n')).toEqual([
      '🤝 Заём сотруднику Izzat: 9 000 000 сум',
      'Бар · Наличные · 3 декабря',
      'Owner: до января',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'loan_repayment', amount: 1000000, date: '2026-12-10', comment: null, repaidFrom: 'salary' }).split('\n')).toEqual([
      '↩️ Возврат долга Izzat: 1 000 000 сум',
      'удержано из зарплаты · 10 декабря',
      'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'loan_repayment', amount: 500000, date: '2026-12-10', comment: null, repaidFrom: 'owner' })).toContain('передано владельцу');
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'loan', amount: 9000000, date: '2026-12-03', reason: 'ошибка' }).split('\n')[0])
      .toBe('🗑 Удалён заём Izzat: 9 000 000 сум');
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'loan_repayment', amount: 500000, date: '2026-12-10', reason: 'ошибка' }).split('\n')[0])
      .toBe('🗑 Удалён возврат долга Izzat: 500 000 сум');
    // A bar shortage charged to the employee (migration 215) names itself when deleted.
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'shortage_charge', amount: 1250000, date: '2026-12-08', reason: 'ошибка' }).split('\n')[0])
      .toBe('🗑 Удалена недостача на сотрудника Izzat: 1 250 000 сум');
    expect(buildSalaryNotification({ ...base, branch: 'Амир Темур', event: 'entry_deleted', kind: 'shortage_charge', amount: 1250000, date: '2026-12-08', reason: 'нашлось' }).split('\n')[0])
      .toBe('🗑 Удалена недостача на сотрудника · Амир Темур · Izzat: 1 250 000 сум');
    expect(isStaffSalaryNotice({ event: 'loan' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'loan_repayment' })).toBe(false);
  });

  it('announces a "did not come" day without an amount', () => {
    expect(buildSalaryNotification({ ...base, event: 'absence', amount: 0, date: '2026-10-01', comment: null }).split('\n')[0]).toContain('Не пришёл(а) на работу');
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'absence', amount: 0, date: '2026-10-01', reason: 'ошибка' }).split('\n')[0]).not.toContain(':');
  });
  it('gives bonuses and fines only their date', () => {
    expect(buildSalaryNotification({ ...base, event: 'bonus', amount: 1000, date: '2026-10-01', comment: null }).split('\n')).toEqual([
      '🎁 Премия Izzat: 1 000 сум', '1 октября', 'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'fine', amount: 1000, date: '2026-10-01', comment: 'опоздание' })).toContain('⚠️ Штраф Izzat: 1 000 сум');
  });

  it('reports KPI, salary and activation changes with a date', () => {
    expect(buildSalaryNotification({ ...base, event: 'kpi_changed', kpi: 5, kpiSettings: { basis: 'owner_profit', gameClub: false, bar: true } }, TODAY).split('\n')).toEqual([
      '📈 Новый KPI: Izzat',
      'KPI 5% от прибыли владельца (выведенные деньги) · Бар · с 15 ноября',
      'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'salary_changed', salaryType: 'monthly', amount: 3000000, date: '2026-10-01' }).split('\n')).toEqual([
      '💼 Новая зарплата: Izzat', '3 000 000 сум в месяц · с 1 октября', 'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'deactivated' }, TODAY)).toBe('⏸ Сотрудник деактивирован: Izzat\nС 15 ноября\nOwner');
    expect(buildSalaryNotification({ ...base, event: 'activated', date: '2026-09-15' })).toContain('С 15 сентября');
  });

  it('announces a new job title, with the old one when there was one', () => {
    expect(buildSalaryNotification({ ...base, event: 'role_changed', role: 'Admin', previousRole: 'Cleaner' }, TODAY))
      .toBe('🏷 Новая должность: Izzat\nУборщик → Админ · 15 ноября\nOwner');
    expect(buildSalaryNotification({ ...base, event: 'role_changed', role: 'Кассир', previousRole: null }, TODAY))
      .toBe('🏷 Новая должность: Izzat\nКассир · 15 ноября\nOwner');
  });

  it('announces a new employee with terms', () => {
    expect(buildSalaryNotification({ ...base, event: 'employee_added', role: 'Manager', salaryType: 'daily', amount: 100000, kpi: 3, kpiSettings: { basis: 'overall_profit', gameClub: true, bar: true }, date: '2026-10-01' }).split('\n')).toEqual([
      '👤 Новый сотрудник: Izzat',
      'Менеджер · 100 000 сум в день · с 1 октября',
      'KPI 3% от общей прибыли (ежедневно) · Игровой клуб + Бар',
      'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'employee_updated', role: '', salaryType: 'daily', amount: 1, kpi: 0, kpiSettings: { basis: 'game_club_income', gameClub: true, bar: false }, date: '2026-10-01' })).toContain('Без KPI');
  });

  it('describes deleted payroll records with the date and reason', () => {
    expect(buildSalaryNotification({ ...base, event: 'entry_deleted', kind: 'payment', amount: 500000, date: '2026-10-02', reason: 'Paid twice' }).split('\n')).toEqual([
      '🗑 Удалена зарплата Izzat: 500 000 сум', '2 октября · причина: Paid twice', 'Удалил(а) Owner',
    ]);
    expect(buildSalaryNotification({ ...base, event: 'rate_deleted', effectiveDate: '2026-10-01', reason: 'Wrong rate' })).toContain('Действовало с 1 октября · причина: Wrong rate');
    expect(buildSalaryNotification({ ...base, event: 'employee_deleted', reason: 'Left the club' }, TODAY)).toContain('15 ноября · причина: Left the club');
  });

  it('names the branch after the title of a bonus, a fine and their deletions in a shared staff group', () => {
    const branch = 'Амир Темур';
    expect(buildSalaryNotification({ ...base, branch, event: 'bonus', amount: 1000, date: '2026-10-01', comment: null }).split('\n')).toEqual([
      '🎁 Премия · Амир Темур · Izzat: 1 000 сум', '1 октября', 'Owner',
    ]);
    expect(buildSalaryNotification({ ...base, branch, event: 'fine', amount: 1000, date: '2026-10-01', comment: null }).split('\n')[0])
      .toBe('⚠️ Штраф · Амир Темур · Izzat: 1 000 сум');
    expect(buildSalaryNotification({ ...base, branch, event: 'entry_deleted', kind: 'fine', amount: 1000, date: '2026-10-01', reason: 'ошибка' }).split('\n')[0])
      .toBe('🗑 Удалён штраф · Амир Темур · Izzat: 1 000 сум');
    expect(buildSalaryNotification({ ...base, branch: null, event: 'bonus', amount: 1000, date: '2026-10-01', comment: null }).split('\n')[0])
      .toBe('🎁 Премия Izzat: 1 000 сум');
  });
});

describe('isStaffSalaryNotice', () => {
  it('picks bonuses, fines and their deletions, and deleted shortage charges, only', () => {
    expect(isStaffSalaryNotice({ event: 'bonus' })).toBe(true);
    // The charge notice went to the staff group (215), so its deletion follows it there.
    expect(isStaffSalaryNotice({ event: 'entry_deleted', kind: 'shortage_charge' })).toBe(true);
    expect(isStaffSalaryNotice({ event: 'entry_deleted', kind: 'loan' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'fine' })).toBe(true);
    expect(isStaffSalaryNotice({ event: 'entry_deleted', kind: 'bonus' })).toBe(true);
    expect(isStaffSalaryNotice({ event: 'entry_deleted', kind: 'payment' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'payment' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'advance' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'entry_deleted', kind: 'advance' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'absence' })).toBe(false);
    expect(isStaffSalaryNotice({ event: 'rate_deleted' })).toBe(false);
  });
});
