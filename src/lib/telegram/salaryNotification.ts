import { serverTodayIso } from '../utils';
import { expenseSourceAndMethod } from './expenseNotification';
import { authorLine, details, lines, method, noticeDate, source, sum } from './messageParts';

export type KpiSettings = { basis: 'owner_profit' | 'overall_profit' | 'game_club_income'; gameClub: boolean; bar: boolean };

export type SalaryNotificationInput = {
  addedBy: string;
  employee: string;
  /** The branch a bonus or fine is about, set when it goes to a staff group several branches share. */
  branch?: string | null;
} & (
  | { event: 'employee_added'; role: string; salaryType: 'daily' | 'monthly'; amount: number; kpi: number; kpiSettings: KpiSettings; date: string }
  | { event: 'employee_updated'; role: string; salaryType: 'daily' | 'monthly'; amount: number; kpi: number; kpiSettings: KpiSettings; date: string }
  | { event: 'salary_changed'; salaryType: 'daily' | 'monthly'; amount: number; date?: string }
  | { event: 'kpi_changed'; kpi: number; kpiSettings: KpiSettings; date?: string }
  | { event: 'role_changed'; role: string; previousRole: string | null }
  | { event: 'deactivated'; date?: string }
  | { event: 'activated'; date?: string }
  /** `paidFrom` (migration 212): the reserve or collected money paid it instead of the till. */
  | { event: 'payment' | 'advance' | 'loan' | 'bonus' | 'fine' | 'absence'; amount: number; date: string; comment: string | null; paymentMethod?: string | null; paymentSource?: string | null; paidFrom?: 'reserve' | 'collected' | null }
  /** What an employee paid back on a loan (migration 209): taken from salary or handed to the owner. */
  | { event: 'loan_repayment'; amount: number; date: string; comment: string | null; repaidFrom: 'salary' | 'owner' }
  | { event: 'entry_deleted'; kind: 'payment' | 'advance' | 'loan' | 'loan_repayment' | 'shortage_charge' | 'bonus' | 'fine' | 'absence'; amount: number; date: string; reason: string }
  | { event: 'rate_deleted'; effectiveDate: string; reason: string }
  | { event: 'employee_deleted'; reason: string }
);

const ROLES: Record<string, string> = { Manager: 'Менеджер', Admin: 'Админ', Cleaner: 'Уборщик' };
const PER = { daily: 'в день', monthly: 'в месяц' } as const;
const BASES = {
  owner_profit: 'от прибыли владельца (выведенные деньги)',
  overall_profit: 'от общей прибыли (ежедневно)',
  game_club_income: 'от дохода игрового клуба (ежедневно)',
} as const;
// An advance (migration 197) is a salary payment made before it is earned.
// A loan (migration 209) is money lent from the till; it is not salary.
const ENTRY_TITLES = { payment: 'Зарплата', advance: 'Аванс', loan: 'Заём сотруднику', bonus: 'Премия', fine: 'Штраф' } as const;
const ENTRY_ICONS = { payment: '💵', advance: '💸', loan: '🤝', bonus: '🎁', fine: '⚠️' } as const;
const REPAID_FROM = { salary: 'удержано из зарплаты', owner: 'передано владельцу' } as const;
const DELETED_TITLES = { payment: 'Удалена зарплата', advance: 'Удалён аванс', loan: 'Удалён заём', loan_repayment: 'Удалён возврат долга', shortage_charge: 'Удалена недостача на сотрудника', bonus: 'Удалена премия', fine: 'Удалён штраф', absence: 'Удалён невыход' } as const;

type StaffKind = 'bonus' | 'fine';
const isStaffKind = (kind: string): kind is StaffKind => kind === 'bonus' || kind === 'fine';
/** Kinds announced in the staff group: bonuses, fines and bar shortages charged to staff (215). */
const isStaffDeletionKind = (kind: string): kind is StaffKind | 'shortage_charge' => isStaffKind(kind) || kind === 'shortage_charge';

/**
 * Bonuses, fines and their deletions go to the staff group when the club has
 * one; so does deleting a shortage charge, whose charge notice went there.
 */
export function isStaffSalaryNotice(input: Pick<SalaryNotificationInput, 'event'> & { kind?: string }): boolean {
  return isStaffKind(input.event) || (input.event === 'entry_deleted' && typeof input.kind === 'string' && isStaffDeletionKind(input.kind));
}

/**
 * "Игровой клуб · Наличные · date" for the till; as the expense notice names
 * the reserve ("Резерв · Сумы") and collected money ("из собранных денег").
 */
function paidDetails(paymentSource: string | null | undefined, paymentMethod: string | null | undefined, paidFrom: 'reserve' | 'collected' | null | undefined, date: string) {
  if (paidFrom === 'reserve') {
    const [paidFromLabel, paidWith] = expenseSourceAndMethod(paymentSource, paymentMethod, undefined, true);
    return details(paidFromLabel, paidWith, noticeDate(date));
  }
  return details(
    paymentSource && source(paymentSource),
    paidFrom === 'collected' && 'из собранных денег',
    paymentMethod && method(paymentMethod),
    noticeDate(date),
  );
}

const salary = (amount: number, type: 'daily' | 'monthly') => `${sum(amount)} ${PER[type]}`;
const roleLabel = (role: string) => ROLES[role] ?? role;

/** "KPI 5% от прибыли владельца (выведенные деньги) · Игровой клуб + Бар", or "Без KPI". */
function kpiText(kpi: number, settings: KpiSettings) {
  if (!Number(kpi)) return 'Без KPI';
  // Game Club income KPI always draws from the Game Club alone, so its pools are implied.
  const pools = settings.basis === 'game_club_income'
    ? null
    : [settings.gameClub && 'Игровой клуб', settings.bar && 'Бар'].filter(Boolean).join(' + ');
  return details(`KPI ${Number(kpi)}% ${BASES[settings.basis]}`, pools);
}

/**
 * Line 1 names what happened, to whom and how much; line 2 holds the details
 * and always a date (the club's business date when the change gave none);
 * the last line is who did it, with their comment or reason. `today` is that
 * business date: the caller passes it from the club's business-day start hour
 * (`/api/salaries` reads it); the default only knows midnight.
 */
export function buildSalaryNotification(input: SalaryNotificationInput, today = serverTodayIso()): string {
  const by = input.addedBy;
  // "🎁 Премия · Амир Темур · Izzat": the branch follows the title in a shared staff group.
  const inBranch = (title: string) => (input.branch ? `${title} · ${input.branch} ·` : title);
  const from = (date: string | undefined) => `с ${noticeDate(date ?? today)}`;

  switch (input.event) {
    case 'employee_added':
    case 'employee_updated':
      return lines(
        `${input.event === 'employee_added' ? '👤 Новый сотрудник' : '✏️ Обновлён сотрудник'}: ${input.employee}`,
        details(input.role && (ROLES[input.role] ?? input.role), salary(input.amount, input.salaryType), from(input.date)),
        kpiText(input.kpi, input.kpiSettings),
        by,
      );
    case 'salary_changed':
      return lines(`💼 Новая зарплата: ${input.employee}`, details(salary(input.amount, input.salaryType), from(input.date)), by);
    case 'kpi_changed':
      return lines(`📈 Новый KPI: ${input.employee}`, details(kpiText(input.kpi, input.kpiSettings), from(input.date)), by);
    case 'role_changed':
      return lines(
        `🏷 Новая должность: ${input.employee}`,
        details(input.previousRole ? `${roleLabel(input.previousRole)} → ${roleLabel(input.role)}` : roleLabel(input.role), noticeDate(today)),
        by,
      );
    case 'deactivated':
      return lines(`⏸ Сотрудник деактивирован: ${input.employee}`, `С ${noticeDate(input.date ?? today)}`, by);
    case 'activated':
      return lines(`▶️ Сотрудник активирован: ${input.employee}`, `С ${noticeDate(input.date ?? today)}`, by);
    case 'absence':
      return lines(`🚫 Не пришёл(а) на работу: ${input.employee}`, `${noticeDate(input.date)} · без оплаты за день`, authorLine(by, input.comment));
    case 'loan_repayment':
      return lines(`↩️ Возврат долга ${input.employee}: ${sum(input.amount)}`, details(REPAID_FROM[input.repaidFrom], noticeDate(input.date)), authorLine(by, input.comment));
    case 'entry_deleted':
      return lines(
        `🗑 ${isStaffDeletionKind(input.kind) ? inBranch(DELETED_TITLES[input.kind]) : DELETED_TITLES[input.kind]} ${input.employee}${input.kind === 'absence' ? '' : `: ${sum(input.amount)}`}`,
        details(noticeDate(input.date), `причина: ${input.reason}`),
        `Удалил(а) ${by}`,
      );
    case 'rate_deleted':
      return lines(
        `🗑 Удалено изменение зарплаты: ${input.employee}`,
        details(`Действовало с ${noticeDate(input.effectiveDate)}`, `причина: ${input.reason}`),
        `Удалил(а) ${by}`,
      );
    case 'employee_deleted':
      return lines(
        `🗑 Сотрудник удалён: ${input.employee}`,
        details(noticeDate(today), `причина: ${input.reason}`),
        `Удалил(а) ${by}`,
      );
    default:
      return lines(
        `${ENTRY_ICONS[input.event]} ${isStaffKind(input.event) ? inBranch(ENTRY_TITLES[input.event]) : ENTRY_TITLES[input.event]} ${input.employee}: ${sum(input.amount)}`,
        input.event === 'payment' || input.event === 'advance' || input.event === 'loan'
          ? paidDetails(input.paymentSource, input.paymentMethod, input.paidFrom, input.date)
          : noticeDate(input.date),
        authorLine(by, input.comment),
      );
  }
}
