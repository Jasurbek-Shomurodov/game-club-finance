import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { expenseTookGameClubTill } from '@/lib/calculations/closedDayRecollect';
import { KPI_BASES, salaryBalanceLimits, salaryPaymentCap, type KpiBasis } from '@/lib/calculations/salaries';
import { recollectClosedDaysAndNotify } from '@/lib/closedDayCollect';
import {
  lookupLatestSalaryRate,
  lookupSalaryEditAccess,
  lookupSalaryEmployee,
  lookupSalaryEntry,
  lookupSalaryPaymentExpense,
  lookupSalaryRate,
} from '@/lib/repositories/salaries';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { createClient } from '@/lib/supabase/server';
import { loadSalaryEmployeeFiguresToday } from '@/lib/usecases/salaries';
import { normalizeBusinessDayStartHour, serverTodayIso } from '@/lib/utils';
import { actorName } from '@/lib/telegram/actorName';
import { branchLabel } from '@/lib/telegram/branchLabel';
import { messageToReplyToIn, staffChatId, targetChatId, type TelegramMessageCoordinates } from '@/lib/telegram/clubChat';
import { buildSalaryNotification, isStaffSalaryNotice, type SalaryNotificationInput } from '@/lib/telegram/salaryNotification';
import { sendTelegramMessage } from '@/lib/telegram/sendDailyFinanceReport';
import { salaryErrorCode, salaryErrorResponse } from './errors';

type Body = Record<string, unknown>;
type Notification = SalaryNotificationInput extends infer T ? T extends unknown ? Omit<T, 'addedBy' | 'employee' | 'branch'> : never : never;
type DatabaseError = { message: string; code?: string };
/** The payroll record a notification announces; deleting the record replies to that message. */
type RateVersion = { id: string; created_at: string };
/** A rate change carries the employee's newest rate before it, so a call that wrote nothing links nothing. */
type AnnouncedRecord = { kind: 'entry'; id: string } | { kind: 'rate'; before: RateVersion | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && DATE.test(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isSalaryType = (value: unknown): value is 'daily' | 'monthly' => value === 'daily' || value === 'monthly';
const text = (value: unknown, max: number) => (typeof value === 'string' && value.length <= max ? value.trim() : null);

class BadRequest extends Error {}

/** A failed read as `fail` logs and maps it: a database error as it is, anything else a server fault. */
function databaseError(error: unknown): DatabaseError {
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    const { message, code } = error as { message: string; code?: unknown };
    return { message, code: typeof code === 'string' && code ? code : 'XX000' };
  }
  return { message: String(error), code: 'XX000' };
}

/** The reserve has no payment methods: its sums are stored as Game Club cash (155), as /api/expenses stores them. */
const RESERVE_SUMS_METHOD = 'cash';
/** Collected Game Club money is held per sums method (169). */
const COLLECTED_GAME_CLUB_METHODS: readonly unknown[] = ['cash', 'terminal', 'card', 'playstation'];

/**
 * Where a payment, advance or loan is paid from when the till does not pay it
 * (migration 212), validated as /api/expenses validates `fromReserve` and
 * `fromCollected`: the reserve never in dollars; collected money in sums for
 * the Game Club, in cash for the bar. Owners only for the reserve and the
 * collection feature for collected money are the database's checks.
 */
function paidFromOf(body: Body, paid: boolean): 'reserve' | 'collected' | null {
  const value = body.paidFrom ?? null;
  if (value === null) return null;
  if (!paid || (value !== 'reserve' && value !== 'collected')) throw new BadRequest();
  if (value === 'reserve' && body.paymentMethod === 'usd') throw new BadRequest();
  if (value === 'collected' && (body.paymentSource === 'bar'
    ? body.paymentMethod !== 'cash'
    : body.paymentSource !== 'game_club' || !COLLECTED_GAME_CLUB_METHODS.includes(body.paymentMethod))) throw new BadRequest();
  return value;
}

/**
 * The day a salary payment's expense took its money out of the Game Club till,
 * or null when it has none or was paid otherwise (bar, reserve, collected).
 * Read before the payment is deleted; best-effort, so an unreadable expense
 * never stops the delete.
 */
async function tillPaymentDate(supabase: SupabaseClient, clubId: string, entryId: string): Promise<string | null> {
  const { data, error } = await lookupSalaryPaymentExpense(supabase, clubId, entryId);
  if (error || !data || typeof data.date !== 'string') return null;
  return expenseTookGameClubTill(data) ? data.date : null;
}

/**
 * Whether the payroll expense saved under this entry id was paid from the
 * reserve or collected money (212), not the till. Best-effort: an unreadable
 * expense reads as the till, as before 212.
 */
async function paidOutsideTill(supabase: SupabaseClient, clubId: string, entryId: string): Promise<boolean> {
  const { data, error } = await lookupSalaryPaymentExpense(supabase, clubId, entryId);
  if (error || !data) return false;
  return data.paid_from_reserve === true || data.paid_from_collected === true;
}

/** Whether a `*_with_status` payroll RPC inserted its row (false for a retried request id). */
function createdFlag(data: unknown): boolean {
  const row = (Array.isArray(data) ? data[0] : data) as { created?: boolean } | null;
  return row?.created === true;
}

/** Optional KPI basis/pools; null means "keep what the employee has today". */
function kpiSettings(body: Body): { basis: string | null; gameClub: boolean | null; bar: boolean | null } {
  const basis = body.kpiBasis ?? null;
  const gameClub = body.kpiGameClub ?? null;
  const bar = body.kpiBar ?? null;
  if ((basis !== null && !(KPI_BASES as readonly string[]).includes(basis as string))
    || (gameClub !== null && typeof gameClub !== 'boolean') || (bar !== null && typeof bar !== 'boolean')
    || (gameClub === false && bar === false)) throw new BadRequest();
  // Game Club income KPI always draws from the Game Club alone (migration 134).
  if (basis === 'game_club_income') return { basis: 'game_club_income', gameClub: true, bar: false };
  return { basis: basis as string | null, gameClub, bar };
}
const withDefaults = (settings: ReturnType<typeof kpiSettings>) => ({
  basis: (settings.basis ?? 'overall_profit') as KpiBasis,
  gameClub: settings.gameClub ?? true,
  bar: settings.bar ?? true,
});

/**
 * Where a notice goes: bonuses and fines (and their deletions), and deleted
 * shortage charges (215), to the staff group when the club has one, everything else, and those without one, to the
 * club group.
 */
function noticeChat(clubId: string, notification: Notification): { chatId: string | null; toStaff: boolean } {
  const staff = isStaffSalaryNotice(notification) ? staffChatId(clubId) : null;
  return staff ? { chatId: staff, toStaff: true } : { chatId: targetChatId(clubId), toStaff: false };
}

/** Best-effort and run after the response: a Telegram problem never fails an already committed payroll change. */
async function notify(
  supabase: SupabaseClient, user: User, clubId: string, employeeId: string, notification: Notification, record: AnnouncedRecord | null,
  replyToMessageId: number | null = null,
) {
  const { chatId, toStaff } = noticeChat(clubId, notification);
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!chatId || !botToken) return false;
  try {
    const [{ data: employee }, addedBy, branch, { data: club }] = await Promise.all([
      lookupSalaryEmployee<{ name: string | null }>(supabase, clubId, employeeId, 'name'),
      actorName(supabase, user),
      // notify() only runs after the payroll RPC succeeded for this club.
      toStaff ? branchLabel(clubId) : null,
      // "Today" in an undated notice is the club's business date, not the calendar day.
      supabase.from('clubs').select('business_day_start_hour').eq('id', clubId).maybeSingle(),
    ]);
    const today = serverTodayIso(new Date(), normalizeBusinessDayStartHour((club as { business_day_start_hour?: unknown } | null)?.business_day_start_hour));
    const telegram = await sendTelegramMessage({
      botToken,
      chatId,
      text: buildSalaryNotification({ ...notification, employee: employee?.name ?? '—', addedBy, branch } as SalaryNotificationInput, today),
      ...(replyToMessageId ? { replyToMessageId } : {}),
    });
    if (record) await rememberMessage(supabase, clubId, employeeId, record, telegram.result);
    return true;
  } catch (error) {
    console.error('[telegram/salary] notification failed', {
      clubId, employeeId, error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** The employee's most recently saved live rate; the payroll RPCs return the employee id, not the rate. */
async function latestRate(supabase: SupabaseClient, clubId: string, employeeId: string): Promise<RateVersion | null> {
  const { data } = await lookupLatestSalaryRate(supabase, clubId, employeeId);
  return (data as RateVersion | null) ?? null;
}

/** Whether two reads of the newest rate are the same row, unrewritten (both missing counts as the same). */
function sameRateVersion(after: RateVersion | null, before: RateVersion | null): boolean {
  if (!after || !before) return after === before;
  return after.id === before.id && after.created_at === before.created_at;
}

/** Saves where the announcement went (migration 090); without it a deletion notice is posted on its own. */
async function rememberMessage(
  supabase: SupabaseClient, clubId: string, employeeId: string, record: AnnouncedRecord,
  message: { message_id: number; chat: { id: number } },
) {
  let recordId: string | null = record.kind === 'entry' ? record.id : null;
  if (record.kind === 'rate') {
    // Written rows get a fresh created_at (also on a same-day upsert); an
    // unchanged newest rate means this call (a retry, or deactivating an
    // inactive employee) wrote nothing, and an older rate keeps its own message.
    const after = await latestRate(supabase, clubId, employeeId);
    const unchanged = after && record.before && after.id === record.before.id && after.created_at === record.before.created_at;
    recordId = after && !unchanged ? after.id : null;
  }
  if (!recordId) return;
  const { error } = await supabase.rpc('set_salary_record_telegram_message', {
    p_club_id: clubId, p_kind: record.kind, p_id: recordId, p_chat_id: String(message.chat.id), p_message_id: message.message_id,
  });
  if (error) console.error('[telegram/salary] message coordinates were not saved', { clubId, recordId, error: error.message });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return salaryErrorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as Body | null;
  if (!body || !isId(body.clubId) || !isId(body.employeeId)) return salaryErrorResponse('INVALID_REQUEST');
  const clubId = body.clubId;
  const employeeId = body.employeeId;
  const fail = (step: string, error: DatabaseError) => {
    console.error('[salaries] write failed', { action: body.action, step, clubId, code: error.code, error: error.message });
    return salaryErrorResponse(salaryErrorCode(error));
  };

  try {
    let notification: Notification | null = null;
    let announced: AnnouncedRecord | null = null;
    // A deleted record's announcement, which the deletion notice replies to.
    let replyToMessageId: number | null = null;
    // Days whose Game Club till gets money back from this change.
    const tillDates: string[] = [];
    let rpcResult: { error: DatabaseError | null };

    switch (body.action) {
      case 'save_employee': {
        const name = text(body.name, 120);
        const jobTitle = text(body.jobTitle, 120);
        if (!name || jobTitle === null || !isDate(body.date) || !isSalaryType(body.salaryType)
          || !isNumber(body.amount) || !isNumber(body.kpi) || typeof body.active !== 'boolean') throw new BadRequest();
        const kpiOptions = kpiSettings(body);
        // Only picks the notification title; the RPC itself decides insert vs update.
        const [{ data: existing, error: lookupError }, before] = await Promise.all([
          lookupSalaryEmployee(supabase, clubId, employeeId, 'id'),
          latestRate(supabase, clubId, employeeId),
        ]);
        if (lookupError) return fail('employee_lookup', lookupError);
        rpcResult = await supabase.rpc('save_salary_employee', {
          p_kpi_basis: kpiOptions.basis, p_kpi_game_club: kpiOptions.gameClub, p_kpi_bar: kpiOptions.bar,
          p_club_id: clubId, p_employee_id: employeeId, p_name: name, p_job_title: jobTitle,
          p_effective_date: body.date, p_salary_type: body.salaryType, p_amount: body.amount, p_kpi_percent: body.kpi, p_active: body.active,
        });
        announced = { kind: 'rate', before };
        notification = { event: existing ? 'employee_updated' : 'employee_added', role: jobTitle, salaryType: body.salaryType, amount: body.amount, kpi: body.kpi, kpiSettings: withDefaults(kpiOptions), date: body.date };
        break;
      }
      case 'change_term': {
        if ((body.kind !== 'salary' && body.kind !== 'kpi') || !isNumber(body.amount)) throw new BadRequest();
        const salaryType = body.kind === 'salary' ? body.salaryType : null;
        if (body.kind === 'salary' && !isSalaryType(salaryType)) throw new BadRequest();
        if (body.date !== undefined && !isDate(body.date)) throw new BadRequest();
        // Only a backdated change sends its date, so databases before migration 123 still save today's changes.
        const date = isDate(body.date) ? body.date : undefined;
        const kpiOptions = kpiSettings(body);
        const before = await latestRate(supabase, clubId, employeeId);
        rpcResult = await supabase.rpc('change_salary_term', {
          p_club_id: clubId, p_employee_id: employeeId, p_kind: body.kind, p_amount: body.amount, p_salary_type: salaryType,
          p_kpi_basis: kpiOptions.basis, p_kpi_game_club: kpiOptions.gameClub, p_kpi_bar: kpiOptions.bar,
          ...(date ? { p_effective_date: date } : {}),
        });
        announced = { kind: 'rate', before };
        notification = body.kind === 'kpi'
          ? { event: 'kpi_changed', kpi: body.amount, kpiSettings: withDefaults(kpiOptions), date }
          : { event: 'salary_changed', salaryType: salaryType as 'daily' | 'monthly', amount: body.amount, date };
        break;
      }
      case 'change_role': {
        const role = text(body.jobTitle, 120);
        if (!role) throw new BadRequest();
        // Read only to describe the change in the group notification.
        const { data: existing, error: lookupError } = await lookupSalaryEmployee<{ job_title: string | null }>(supabase, clubId, employeeId, 'job_title');
        if (lookupError) return fail('employee_lookup', lookupError);
        rpcResult = await supabase.rpc('change_salary_employee_role', { p_club_id: clubId, p_employee_id: employeeId, p_job_title: role });
        const previousRole = typeof existing?.job_title === 'string' ? existing.job_title.trim() : '';
        if (previousRole !== role) notification = { event: 'role_changed', role, previousRole: previousRole || null };
        break;
      }
      case 'set_active': {
        if (typeof body.active !== 'boolean' || (body.date !== undefined && !isDate(body.date))) throw new BadRequest();
        const date = isDate(body.date) ? body.date : undefined;
        // Activating and deactivating write a rate row; deleting it removes this announcement.
        const before = await latestRate(supabase, clubId, employeeId);
        rpcResult = await (body.active
          ? supabase.rpc('activate_salary_employee', { p_club_id: clubId, p_employee_id: employeeId, ...(date ? { p_date: date } : {}) })
          : supabase.rpc('deactivate_salary_employee', { p_club_id: clubId, p_employee_id: employeeId, p_date: date }));
        announced = { kind: 'rate', before };
        notification = body.active ? { event: 'activated', date } : { event: 'deactivated', date };
        break;
      }
      case 'record_entry': {
        if (!isId(body.requestId) || !isDate(body.date) || !isNumber(body.amount)
          || (body.kind !== 'payment' && body.kind !== 'advance' && body.kind !== 'loan' && body.kind !== 'loan_repayment'
            && body.kind !== 'bonus' && body.kind !== 'fine' && body.kind !== 'absence')
          // A loan repayment (migration 209) says how it was paid back; nothing else does.
          || ((body.kind === 'loan_repayment') !== (body.repaidFrom === 'salary' || body.repaidFrom === 'owner'))
          // A "did not come" day carries no amount (migration 153).
          || ((body.kind === 'absence') !== (body.amount === 0))) throw new BadRequest();
        const comment = text(body.comment, 1000);
        if (comment === null) throw new BadRequest();
        // An advance (migration 197) is a payment allowed above the balance: it carries a method and source too.
        // A loan (migration 209) is paid out of the till the same way, but is not salary.
        const paid = body.kind === 'payment' || body.kind === 'advance' || body.kind === 'loan';
        // Paid from the reserve or from collected money instead of the till (migration 212); absent for the till.
        const paidFrom = paidFromOf(body, paid);
        // The reserve has no methods (155): its sums are stored as Game Club cash, as /api/expenses stores them.
        const paymentMethod = paidFrom === 'reserve' ? RESERVE_SUMS_METHOD : paid && typeof body.paymentMethod === 'string' ? body.paymentMethod : null;
        const paymentSource = paidFrom === 'reserve' ? 'game_club' : paid && typeof body.paymentSource === 'string' ? body.paymentSource : null;
        // A payment, and a debt repayment taken from salary, never go above the balance (SAL-R39): the
        // balance as the page shows it today, read with the caller's own client before anything is written.
        // A retried request id that was already recorded is answered by the RPC as before, not refused
        // here (the balance it paid is already gone from what is read now).
        if (salaryBalanceLimits(body.kind, body.repaidFrom as 'salary' | 'owner' | null | undefined)) {
          // The payroll RPC's own permission check first: a non-member or a member without salary editing
          // is refused as the RPC would refuse them (FORBIDDEN), and nothing of the payroll is read for them.
          const access = await lookupSalaryEditAccess(supabase, clubId);
          if (access.error) return fail('access_check', access.error);
          if (access.data !== true) return salaryErrorResponse('FORBIDDEN');
          const { data: existing, error: lookupError } = await lookupSalaryEntry(supabase, clubId, body.requestId, 'id');
          if (lookupError) return fail('entry_lookup', lookupError);
          if (!existing) {
            let figures: Awaited<ReturnType<typeof loadSalaryEmployeeFiguresToday>>;
            try {
              figures = await loadSalaryEmployeeFiguresToday(supabase, clubId, employeeId);
            } catch (error) {
              return fail('balance_lookup', databaseError(error));
            }
            // An employee the club does not have: the RPC refuses it (NOT_FOUND).
            const cap = figures && salaryPaymentCap({
              kind: body.kind, repaidFrom: body.repaidFrom as 'salary' | 'owner',
              // Where the money comes from and what is owed are the database's own checks.
              maxPayment: figures.maxPayment, loansOutstanding: null, sourceHeld: null,
            });
            if (cap?.max != null && body.amount > cap.max) return salaryErrorResponse('PAYMENT_ABOVE_BALANCE', { max: cap.max });
          }
        }
        const params = {
          p_club_id: clubId, p_employee_id: employeeId, p_request_id: body.requestId, p_date: body.date,
          p_amount: body.amount, p_comment: comment, p_payment_method: paymentMethod, p_payment_source: paymentSource,
        };
        let created: boolean;
        if (paidFrom) {
          // No fallback before 212: money the till did not pay is never recorded as a till payment.
          const recorded = await supabase.rpc('record_salary_payment_paid_from_with_status', { ...params, p_kind: body.kind, p_paid_from: paidFrom });
          if (recorded.error && isMissingDatabaseFunction(recorded.error, 'record_salary_payment_paid_from_with_status')) {
            console.error('[salaries] paid-from RPC missing', { clubId, code: recorded.error.code });
            return salaryErrorResponse('PAID_FROM_UNAVAILABLE');
          }
          rpcResult = recorded;
          created = createdFlag(recorded.data);
        } else if (body.kind === 'advance') {
          // No fallback to a plain payment: before 197 an advance is refused, never recorded unmarked.
          const recorded = await supabase.rpc('record_salary_advance_with_status', params);
          if (recorded.error && isMissingDatabaseFunction(recorded.error, 'record_salary_advance_with_status')) {
            console.error('[salaries] advance RPC missing', { clubId, code: recorded.error.code });
            return salaryErrorResponse('ADVANCE_UNAVAILABLE');
          }
          rpcResult = recorded;
          created = createdFlag(recorded.data);
        } else if (body.kind === 'loan' || body.kind === 'loan_repayment') {
          // No fallback before 209: a loan is never recorded as a plain payment.
          const rpc = body.kind === 'loan' ? 'record_employee_loan_with_status' : 'record_employee_loan_repayment_with_status';
          const recorded = body.kind === 'loan'
            ? await supabase.rpc(rpc, params)
            : await supabase.rpc(rpc, {
              p_club_id: clubId, p_employee_id: employeeId, p_request_id: body.requestId, p_date: body.date,
              p_amount: body.amount, p_comment: comment, p_repaid_from: body.repaidFrom,
            });
          if (recorded.error && isMissingDatabaseFunction(recorded.error, rpc)) {
            console.error('[salaries] loan RPC missing', { clubId, code: recorded.error.code });
            return salaryErrorResponse('LOAN_UNAVAILABLE');
          }
          rpcResult = recorded;
          created = createdFlag(recorded.data);
        } else {
          const entryParams = { ...params, p_kind: body.kind };
          // A retried request id is idempotent in the database, so it must not notify twice.
          // Migration 077 reports that atomically; older databases need a read first.
          const recorded = await supabase.rpc('record_salary_entry_with_status', entryParams);
          if (recorded.error && isMissingDatabaseFunction(recorded.error, 'record_salary_entry_with_status')) {
            const { data: existing, error: lookupError } = await lookupSalaryEntry(supabase, clubId, body.requestId, 'id');
            if (lookupError) return fail('entry_lookup', lookupError);
            rpcResult = await supabase.rpc('record_salary_entry', entryParams);
            created = !existing;
          } else {
            rpcResult = recorded;
            created = createdFlag(recorded.data);
          }
        }
        // A till RPC answers a retry by its request id alone, so an id first used for a payment from
        // the reserve or collected money (212) would read as this till payment already saved.
        if (paid && !paidFrom && !created && !rpcResult.error && await paidOutsideTill(supabase, clubId, body.requestId)) {
          return salaryErrorResponse('REQUEST_CONFLICT');
        }
        announced = { kind: 'entry', id: body.requestId };
        if (created) {
          notification = body.kind === 'loan_repayment'
            ? { event: 'loan_repayment', amount: body.amount, date: body.date, comment: comment || null, repaidFrom: body.repaidFrom as 'salary' | 'owner' }
            : { event: body.kind, amount: body.amount, date: body.date, comment: comment || null, paymentMethod, paymentSource, paidFrom };
        }
        break;
      }
      case 'delete_record': {
        const reason = text(body.reason, 500);
        if (!isId(body.recordId) || (body.kind !== 'entry' && body.kind !== 'rate') || !reason) throw new BadRequest();
        // Read what is being deleted first, only to describe it in the group notification.
        const recordId = body.recordId;
        const entryLookup = (columns: string) => lookupSalaryEntry(supabase, clubId, recordId, columns);
        let lookup = body.kind === 'entry'
          ? await entryLookup('kind, amount, date, deleted_at, is_advance, is_loan')
          : await lookupSalaryRate(supabase, clubId, recordId, 'effective_date, deleted_at');
        // Before migration 197 there is no is_advance column, and no advance to name.
        // Before migration 209 there is no is_loan column, and no loan to name.
        if (body.kind === 'entry' && isMissingDatabaseColumn(lookup.error, 'is_loan')) lookup = await entryLookup('kind, amount, date, deleted_at, is_advance');
        if (body.kind === 'entry' && isMissingDatabaseColumn(lookup.error, 'is_advance')) lookup = await entryLookup('kind, amount, date, deleted_at');
        if (lookup.error) return fail('record_lookup', lookup.error);
        const record = lookup.data as { kind?: 'payment' | 'bonus' | 'fine' | 'absence' | 'loan_repayment' | 'shortage_charge'; is_advance?: boolean; is_loan?: boolean; amount?: number | string; date?: string; effective_date?: string; deleted_at?: string | null } | null;
        // A record already deleted (a retry, a second tab) is deleted again as a no-op by the RPC
        // and announced nothing: its deletion was announced the first time (SAL-R49).
        const alreadyDeleted = Boolean(record?.deleted_at);
        if (!alreadyDeleted && record?.kind && record.date) {
          const kind = record.kind === 'payment' && record.is_loan === true ? 'loan'
            : record.kind === 'payment' && record.is_advance === true ? 'advance' : record.kind;
          notification = { event: 'entry_deleted', kind, amount: Number(record.amount), date: record.date, reason };
        } else if (!alreadyDeleted && record?.effective_date) {
          notification = { event: 'rate_deleted', effectiveDate: record.effective_date, reason };
        }
        // Where the record was announced; read separately so databases before migration 090 still delete.
        // The stored chat id is not trusted: only a message in the chat this notice goes to is replied to.
        const coordinates = await (body.kind === 'entry' ? lookupSalaryEntry : lookupSalaryRate)(
          supabase, clubId, recordId, 'telegram_chat_id, telegram_message_id',
        );
        if (notification) {
          replyToMessageId = messageToReplyToIn(
            noticeChat(clubId, notification).chatId, coordinates.error ? null : coordinates.data as TelegramMessageCoordinates | null,
          );
        }
        // A deleted payment's expense goes with it (113), and its money back to the till. A retry of
        // a delete whose answer was lost re-collects too: the first try may have stopped before it,
        // and re-collecting a day is idempotent.
        if (body.kind === 'entry' && record?.kind === 'payment') {
          const tillDate = await tillPaymentDate(supabase, clubId, body.recordId);
          if (tillDate) tillDates.push(tillDate);
        }
        // Same audited RPC as before; it checks the record belongs to the club and the caller's access.
        const deleteParams = { p_club_id: clubId, p_id: body.recordId, p_kind: body.kind };
        rpcResult = await supabase.rpc('delete_salary_record', { ...deleteParams, p_reason: reason });
        // Before migration 089 the RPC takes no reason; the reason then only reaches the notification.
        if (rpcResult.error && isMissingDatabaseFunction(rpcResult.error, 'delete_salary_record')) {
          rpcResult = await supabase.rpc('delete_salary_record', deleteParams);
        }
        break;
      }
      case 'delete_employee': {
        const reason = text(body.reason, 500);
        if (!reason) throw new BadRequest();
        rpcResult = await supabase.rpc('delete_salary_employee', { p_club_id: clubId, p_employee_id: employeeId, p_reason: reason });
        notification = { event: 'employee_deleted', reason };
        break;
      }
      default:
        throw new BadRequest();
    }

    if (rpcResult.error) return fail('rpc', rpcResult.error);
    // Activating an active employee or deactivating an inactive one writes no rate row:
    // nothing changed, so nothing is announced (SAL-R49).
    if (body.action === 'set_active' && announced?.kind === 'rate'
      && sameRateVersion(await latestRate(supabase, clubId, employeeId), announced.before)) {
      notification = null;
    }
    // A closed day the returned money belongs to collects it right away.
    if (tillDates.length > 0) await recollectClosedDaysAndNotify(supabase, user, clubId, tillDates);

    if (notification) {
      const pending = notification;
      const record = announced;
      const replyTo = replyToMessageId;
      after(() => notify(supabase, user, clubId, employeeId, pending, record, replyTo));
    }
    return Response.json({ ok: true, notificationQueued: notification !== null });
  } catch (error) {
    if (error instanceof BadRequest) return salaryErrorResponse('INVALID_REQUEST');
    throw error;
  }
}
