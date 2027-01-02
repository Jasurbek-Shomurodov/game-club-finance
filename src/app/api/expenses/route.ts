import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { expenseTookGameClubTill } from '@/lib/calculations/closedDayRecollect';
import { recollectClosedDaysAndNotify } from '@/lib/closedDayCollect';
import { validateEntryNote } from '@/lib/entryNote';
import { isExpenseCategoryAllowedForSource, isManualExpenseCategory } from '@/lib/expenseCategories';
import { expensePaymentMethods, normalizePaymentMethods } from '@/lib/paymentMethods';
import { fetchIsMonthClosed } from '@/lib/supabase/monthCloses';
import { createClient } from '@/lib/supabase/server';
import { actorName } from '@/lib/telegram/actorName';
import { buildExpenseNotification, expenseDollars, expenseFromReserve } from '@/lib/telegram/expenseNotification';
import { clubMessageToReplyTo, targetChatId } from '@/lib/telegram/clubChat';
import { editTelegramMessage } from '@/lib/telegram/editTelegramMessage';
import { buildExpenseChangedNotice, buildExpenseDeletedNotice, sendClubNotice } from '@/lib/telegram/entryChangeNotification';
import { isIsoDate, sendTelegramMessage } from '@/lib/telegram/sendDailyFinanceReport';
import { serverTodayIso } from '@/lib/utils';
import { EXPENSE_PAYMENT_METHODS, type Expense, type ExpensePaymentMethod } from '@/types';
import { expenseErrorCode, expenseErrorResponse } from './errors';
import { lookupExpense } from '@/lib/repositories/entryLookups';

const PAYMENT_SOURCES = ['game_club', 'bar'] as const;
/** A reserve purchase in sums (155) is stored in cash: the column needs a method, the reserve has none. */
const RESERVE_SUMS_METHOD = 'cash';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

type DatabaseError = { message: string; code?: string; hint?: string };

interface ExpenseRequestBody {
  /** Optional client-generated UUID; a retried submit with the same id is recorded once. */
  id?: unknown;
  clubId?: unknown;
  date?: unknown;
  amount?: unknown;
  category?: unknown;
  paymentMethod?: unknown;
  paymentSource?: unknown;
  comment?: unknown;
  /** Optional planned expense (091) this payment belongs to. */
  presetId?: unknown;
  /**
   * USD-account expenses (124) only: the dollars spent. The database counts them
   * at what the dollars cost (184), so `amount` is not needed. `usdRate` is
   * what older clients still send: it is accepted and ignored.
   */
  usdAmount?: unknown;
  usdRate?: unknown;
  /**
   * The owner reserve's sums (136, one pot since 155) pay instead of Game Club
   * or Bar money; owners only. Dollars are always the reserve's, so they never
   * set this. The reserve has no payment methods: the row is stored in cash.
   */
  fromReserve?: unknown;
  /**
   * Money a collector took out of the till pays instead of the till (169):
   * Game Club, a sums method, never with the reserve. The database checks
   * the collection feature and what collected money holds.
   */
  fromCollected?: unknown;
}

interface ValidExpenseRequestBody {
  id?: string;
  clubId: string;
  date: string;
  /** Sums; absent on a USD-account expense, which the database prices. */
  amount?: number;
  category: string;
  paymentMethod: ExpensePaymentMethod;
  paymentSource: (typeof PAYMENT_SOURCES)[number];
  comment?: string | null;
  presetId?: string | null;
  usdAmount?: number | null;
  usdRate?: number | null;
  fromReserve?: boolean;
  fromCollected?: boolean;
}

/** Positive, below the numeric(16,2) column limit, at most two decimals. */
const isCents = (value: unknown): value is number => typeof value === 'number'
  && Number.isFinite(value)
  && value > 0
  && value < 1e14
  && Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

const isPositiveAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isAbsent = (value: unknown) => value === null || value === undefined;

interface DeleteExpenseRequestBody {
  clubId?: unknown;
  expenseId?: unknown;
}

function isValidBody(body: ExpenseRequestBody): body is ValidExpenseRequestBody {
  return (body.id === undefined || isId(body.id))
    && isId(body.clubId)
    && typeof body.date === 'string'
    && isIsoDate(body.date)
    // A USD-account expense is priced by the database; an older client's sums are ignored.
    && (body.paymentMethod === 'usd' ? isAbsent(body.amount) || isPositiveAmount(body.amount) : isPositiveAmount(body.amount))
    && typeof body.category === 'string'
    && isManualExpenseCategory(body.category.trim())
    // Bar money pays only for cleaning and food/drinks; a chosen
    // planned expense keeps the category the owner set on it (091 checks the match).
    && (isId(body.presetId)
      || isExpenseCategoryAllowedForSource(body.category.trim(), body.fromReserve === true || body.paymentMethod === 'usd' ? 'reserve' : body.paymentSource as 'game_club' | 'bar'))
    && EXPENSE_PAYMENT_METHODS.includes(body.paymentMethod as ExpensePaymentMethod)
    && PAYMENT_SOURCES.includes(body.paymentSource as (typeof PAYMENT_SOURCES)[number])
    && (body.comment === null || body.comment === undefined || (typeof body.comment === 'string' && body.comment.length <= 300))
    && (body.presetId === null || body.presetId === undefined || isId(body.presetId))
    && (body.fromReserve === undefined || typeof body.fromReserve === 'boolean')
    && !(body.fromReserve === true && body.paymentMethod === 'usd')
    && (body.fromCollected === undefined || typeof body.fromCollected === 'boolean')
    // Collected money pays a Game Club expense in sums (169) or a bar expense in cash (201).
    && !(body.fromCollected === true && (body.fromReserve === true
      || (body.paymentSource === 'bar'
        ? body.paymentMethod !== 'cash'
        : body.paymentSource !== 'game_club' || !['cash', 'terminal', 'card', 'playstation'].includes(body.paymentMethod as string))))
    // Dollars come exactly with a USD-account expense; an older client's rate is accepted and ignored.
    && (body.paymentMethod === 'usd'
      ? isCents(body.usdAmount) && (isAbsent(body.usdRate) || isCents(body.usdRate))
      : isAbsent(body.usdAmount) && isAbsent(body.usdRate));
}

/** Postgres invalid/out-of-range datetime (e.g. the future-date guard of migration 086). */
const INVALID_DATE_CODES = new Set(['22007', '22008']);

function failure(scope: string, context: Record<string, unknown>, error: DatabaseError) {
  console.error(`[expenses] ${scope} failed`, { ...context, code: error.code, error: error.message });
  if (error.code && INVALID_DATE_CODES.has(error.code)) return expenseErrorResponse('INVALID_REQUEST');
  return expenseErrorResponse(expenseErrorCode(error));
}

/**
 * Same request id must describe the same expense; anything else is a conflicting
 * reuse. A USD-account expense's sums were set by the database, so its dollars decide.
 */
function sameExpense(existing: Record<string, unknown>, row: Record<string, unknown>) {
  return (row.payment_method === 'usd' || Number(existing.amount) === Number(row.amount))
    && Number(existing.usd_amount ?? 0) === Number(row.usd_amount ?? 0)
    && Boolean(existing.paid_from_reserve) === Boolean(row.paid_from_reserve)
    && Boolean(existing.paid_from_collected) === Boolean(row.paid_from_collected)
    && ['date', 'category', 'payment_method', 'payment_source', 'comment', 'preset_id'].every((field) => (existing[field] ?? null) === (row[field] ?? null));
}

/** Best-effort, after the response: Telegram never fails or delays an already saved expense. */
async function notifyExpense(supabase: SupabaseClient, user: User, expense: Expense) {
  const chatId = targetChatId(expense.club_id);
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!chatId || !botToken) return;
  try {
    const telegram = await sendTelegramMessage({
      botToken,
      chatId,
      text: buildExpenseNotification({
        addedBy: await actorName(supabase, user),
        amount: Number(expense.amount),
        category: expense.category,
        comment: expense.comment,
        date: expense.date,
        paymentMethod: expense.payment_method,
        paymentSource: expense.payment_source,
        dollars: expenseDollars(expense),
        fromReserve: expenseFromReserve(expense),
        fromCollected: expense.paid_from_collected === true,
      }),
    });
    const { error: coordinateError } = await supabase
      .from('expenses')
      .update({
        telegram_chat_id: String(telegram.result.chat.id),
        telegram_message_id: telegram.result.message_id,
      })
      .eq('club_id', expense.club_id)
      .eq('id', expense.id);

    if (coordinateError) {
      console.error('[telegram/expense] message coordinates were not saved', {
        clubId: expense.club_id,
        expenseId: expense.id,
        error: coordinateError.message,
      });
    }
  } catch (notificationError) {
    console.error('[telegram/expense] notification failed', {
      clubId: expense.club_id,
      expenseId: expense.id,
      error: notificationError instanceof Error ? notificationError.message : String(notificationError),
    });
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return expenseErrorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as ExpenseRequestBody | null;
  if (!body || !isValidBody(body)) return expenseErrorResponse('INVALID_REQUEST');
  const context = { clubId: body.clubId, expenseId: body.id ?? null };

  // Only the club's configured methods are accepted; RLS scopes the read to the caller's clubs.
  const { data: club, error: clubError } = await supabase
    .from('clubs')
    .select('enabled_payment_methods, business_day_start_hour')
    .eq('id', body.clubId)
    .maybeSingle();
  if (clubError) return failure('club lookup', context, clubError);
  if (!club) return expenseErrorResponse('FORBIDDEN');
  // An expense cannot be dated after the club's business today (also enforced by 086).
  if (body.date > serverTodayIso(new Date(), club.business_day_start_hour)) {
    return expenseErrorResponse('INVALID_REQUEST');
  }
  // The reserve's sums are not a club payment method, so the club's methods do not limit them.
  if (body.fromReserve !== true
    && !expensePaymentMethods(normalizePaymentMethods(club.enabled_payment_methods), body.paymentSource).includes(body.paymentMethod)) {
    return expenseErrorResponse('PAYMENT_METHOD_DISABLED');
  }
  // Every manual expense says what the money was for (also enforced by 108).
  if (!validateEntryNote(body.comment).valid) return expenseErrorResponse('NOTE_REQUIRED');

  // A USD-account expense carries only its dollars: the 184 trigger counts
  // them at what they cost and sets amount and usd_rate, read back below.
  const usdAmount = body.paymentMethod === 'usd' ? body.usdAmount as number : null;

  const row = {
    club_id: body.clubId,
    date: body.date,
    ...(usdAmount === null ? { amount: body.amount } : {}),
    category: body.category.trim(),
    payment_method: body.fromReserve === true ? RESERVE_SUMS_METHOD : body.paymentMethod,
    payment_source: body.paymentSource,
    comment: typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null,
    created_by: user.id,
    // Sent only when chosen, so clubs without migration 091 keep saving expenses.
    // The 091 trigger checks the preset is live and matches category and source.
    ...(body.presetId ? { preset_id: body.presetId } : {}),
    // Sent only on dollar expenses, so clubs without migration 124 keep saving the rest.
    ...(usdAmount === null ? {} : { usd_amount: usdAmount }),
    // Sent only when chosen, so clubs without migration 136 keep saving expenses.
    // The 136 trigger checks the owner and what the reserve holds.
    ...(body.fromReserve === true ? { paid_from_reserve: true } : {}),
    // Sent only when chosen, so clubs without migration 169 keep saving expenses.
    ...(body.fromCollected === true ? { paid_from_collected: true } : {}),
  };

  let expense: Expense;
  if (body.id) {
    // Insert-or-nothing: a retry of the same submit returns the saved row without a second notification.
    const { data, error } = await supabase
      .from('expenses')
      .upsert({ id: body.id, ...row }, { onConflict: 'id', ignoreDuplicates: true })
      .select('*')
      .maybeSingle();
    if (error) return failure('insert', context, error);
    if (!data) {
      const { data: existing, error: existingError } = await lookupExpense(supabase, body.clubId, body.id);
      if (existingError) return failure('retry lookup', context, existingError);
      if (!existing || !sameExpense(existing, row)) return expenseErrorResponse('REQUEST_CONFLICT');
      return Response.json({ expense: existing, created: false, notificationQueued: false }, { status: 200 });
    }
    expense = data as Expense;
  } else {
    const { data, error } = await supabase.from('expenses').insert(row).select('*').single();
    if (error) return failure('insert', context, error);
    expense = data as Expense;
  }

  after(() => notifyExpense(supabase, user, expense));
  return Response.json({ expense, created: true, notificationQueued: true }, { status: 201 });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return expenseErrorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as DeleteExpenseRequestBody | null;
  if (!body || !isId(body.clubId) || !isId(body.expenseId)) return expenseErrorResponse('INVALID_REQUEST');
  const clubId = body.clubId;
  const expenseId = body.expenseId;
  const context = { clubId, expenseId };

  const { data: membership, error: membershipError } = await supabase
    .from('club_memberships')
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (membershipError) return failure('membership lookup', context, membershipError);
  if (membership?.role !== 'owner') return expenseErrorResponse('FORBIDDEN');

  // Every column: includes the optional salary link; also works before migration 059.
  const { data: expense, error: expenseError } = await lookupExpense(supabase, clubId, expenseId);

  if (expenseError) return failure('lookup', context, expenseError);
  if (!expense) return expenseErrorResponse('NOT_FOUND');

  // Payroll-linked expenses are removed from Salaries, where a deletion reason
  // is required; the audited RPC then removes this expense atomically.
  if (expense.salary_entry_id) return expenseErrorResponse('SALARY_PAYMENT_IMMUTABLE');
  // A shortage's expense is removed with its shortage on Owner Profit (135).
  if (expense.cash_shortage_id) return expenseErrorResponse('SHORTAGE_IMMUTABLE');

  // Remove the ledger row first: a failed or refused delete sends nothing.
  const { data: deleted, error: deleteError } = await supabase
    .from('expenses')
    .delete()
    .eq('club_id', clubId)
    .eq('id', expenseId)
    .select('id');

  if (deleteError) return failure('deletion', context, deleteError);
  if (!deleted?.length) return expenseErrorResponse('NOT_FOUND');

  // The original announcement stays in the group; the deletion notice replies
  // to it, so the history shows the entry and, under it, that it was removed.
  // The coordinates are user-writable under RLS, so only a message in the
  // club's own configured group is replied to.
  const replyTo = clubMessageToReplyTo(clubId, expense);
  after(async () => sendClubNotice(clubId, buildExpenseDeletedNotice(expense, await actorName(supabase, user)), context, replyTo));
  // Its money went back to the till: a closed day it belongs to collects it right away.
  if (expenseTookGameClubTill(expense)) await recollectClosedDaysAndNotify(supabase, user, clubId, [expense.date]);
  return Response.json({ deleted: true });
}

/** Methods a salary entry can record (the salary_entries check constraint). */
const SALARY_PAYMENT_METHODS: readonly string[] = ['cash', 'terminal', 'card'];

interface UpdateExpenseRequestBody {
  clubId?: unknown;
  expenseId?: unknown;
  paymentMethod?: unknown;
  date?: unknown;
  category?: unknown;
}

/** Owner correction of an expense's payment method, date and/or category; the group message is edited to match. */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return expenseErrorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as UpdateExpenseRequestBody | null;
  const hasMethod = body?.paymentMethod !== undefined;
  const hasDate = body?.date !== undefined;
  const hasCategory = body?.category !== undefined;
  if (!body || !isId(body.clubId) || !isId(body.expenseId) || (!hasMethod && !hasDate && !hasCategory)
    || (hasCategory && (typeof body.category !== 'string' || !isManualExpenseCategory(body.category)))
    || (hasMethod && !EXPENSE_PAYMENT_METHODS.includes(body.paymentMethod as ExpensePaymentMethod))
    || (hasDate && (typeof body.date !== 'string' || !isIsoDate(body.date)))) {
    return expenseErrorResponse('INVALID_REQUEST');
  }
  const clubId = body.clubId;
  const expenseId = body.expenseId;
  const paymentMethod = hasMethod ? body.paymentMethod as ExpensePaymentMethod : null;
  const date = hasDate ? body.date as string : null;
  const category = hasCategory ? body.category as string : null;
  const context = { clubId, expenseId };

  const { data: club, error: clubError } = await supabase
    .from('clubs')
    .select('enabled_payment_methods, business_day_start_hour')
    .eq('id', clubId)
    .maybeSingle();
  if (clubError) return failure('club lookup', context, clubError);
  if (!club) return expenseErrorResponse('FORBIDDEN');
  // Not after the club's business today (also enforced by the 095 RPC).
  if (date && date > serverTodayIso(new Date(), club.business_day_start_hour)) {
    return expenseErrorResponse('INVALID_REQUEST');
  }

  const { data: expense, error: expenseError } = await lookupExpense(supabase, clubId, expenseId);
  if (expenseError) return failure('lookup', context, expenseError);
  if (!expense) return expenseErrorResponse('NOT_FOUND');
  // A shortage's expense mirrors its shortage and is never corrected on its own (135).
  if (expense.cash_shortage_id) return expenseErrorResponse('SHORTAGE_IMMUTABLE');
  const salaryPayment = Boolean(expense.salary_entry_id);
  // A payroll payment keeps its salary entry's date and category; only its method can be corrected.
  if (salaryPayment && ((date !== null && expense.date !== date) || (category !== null && expense.category !== category))) {
    return expenseErrorResponse('SALARY_PAYMENT_IMMUTABLE');
  }
  if (salaryPayment && paymentMethod && !SALARY_PAYMENT_METHODS.includes(paymentMethod)) {
    return expenseErrorResponse('INVALID_REQUEST');
  }
  // A bar expense is paid in cash (276); a salary from bar money keeps every method of the club.
  const clubMethods = normalizePaymentMethods(club.enabled_payment_methods);
  const allowedMethods: ExpensePaymentMethod[] = salaryPayment ? clubMethods : expensePaymentMethods(clubMethods, expense.payment_source);
  if (paymentMethod && !allowedMethods.includes(paymentMethod)) {
    return expenseErrorResponse('PAYMENT_METHOD_DISABLED');
  }
  const changeMethod = paymentMethod !== null && expense.payment_method !== paymentMethod;
  // Dollars were converted at the expense's own rate: no move into or out of them (also enforced by 124).
  if (changeMethod && (paymentMethod === 'usd' || expense.payment_method === 'usd')) {
    return expenseErrorResponse('INVALID_REQUEST');
  }
  const changeDate = date !== null && expense.date !== date;
  const changeCategory = category !== null && expense.category !== category;
  // Bar money pays only for cleaning and food/drinks.
  if (changeCategory && !isExpenseCategoryAllowedForSource(category, expenseFromReserve(expense) ? 'reserve' : expense.payment_source)) {
    return expenseErrorResponse('INVALID_REQUEST');
  }
  if (!changeMethod && !changeDate && !changeCategory) return Response.json({ expense });

  // Each change is its own RPC: one refused for a closed month (278) must not leave an earlier one saved.
  if ([changeMethod, changeDate, changeCategory].filter(Boolean).length > 1) {
    let isMonthClosed: boolean;
    try {
      isMonthClosed = await fetchIsMonthClosed(supabase, clubId, [expense.date, ...(date === null ? [] : [date])]);
    } catch (error) {
      return failure('closed month lookup', context, error as DatabaseError);
    }
    if (isMonthClosed) return expenseErrorResponse('MONTH_CLOSED');
  }

  // Days whose till got money back from a step that succeeded: a new method or
  // day gives the old one's money back, and a closed day it belongs to collects
  // it right away, also when a later step is refused.
  const tookTill = expenseTookGameClubTill(expense);
  const returnedDates: string[] = [];
  const recollectReturned = async () => {
    if (tookTill && returnedDates.length > 0) await recollectClosedDaysAndNotify(supabase, user, clubId, returnedDates);
  };

  // Owner check, the method/date/category rules and each write happen atomically in their RPC.
  if (changeMethod) {
    // A salary payment's entry and expense change together (migration 127).
    const { error } = await supabase.rpc(salaryPayment ? 'update_salary_payment_method' : 'update_expense_payment_method', {
      p_club_id: clubId,
      p_expense_id: expenseId,
      p_payment_method: paymentMethod,
    });
    if (error) return failure('payment method change', context, error);
    returnedDates.push(expense.date);
  }
  if (changeDate) {
    const { error } = await supabase.rpc('update_expense_date', {
      p_club_id: clubId,
      p_expense_id: expenseId,
      p_date: date,
    });
    if (error) {
      await recollectReturned();
      return failure('date change', context, error);
    }
    returnedDates.push(expense.date, date as string);
  }
  if (changeCategory) {
    // The RPC also takes the expense out of a preset of another category.
    const { error } = await supabase.rpc('update_expense_category', {
      p_club_id: clubId,
      p_expense_id: expenseId,
      p_category: category,
    });
    if (error) {
      await recollectReturned();
      return failure('category change', context, error);
    }
  }
  const updated = {
    ...expense,
    ...(changeMethod ? { payment_method: paymentMethod } : {}),
    ...(changeDate ? { date } : {}),
    ...(changeCategory ? { category, preset_id: null } : {}),
  } as Expense;

  // Editing the original message is silent in Telegram, so the change is also announced.
  after(async () => sendClubNotice(clubId, buildExpenseChangedNotice(expense, updated, await actorName(supabase, user)), context));
  await recollectReturned();

  // Best-effort: only the club's own group, and an edit
  // Telegram refuses (old message, lost access) never undoes the change.
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const clubChatId = targetChatId(clubId);
  if (
    botToken
    && clubChatId
    && updated.telegram_message_id
    && String(updated.telegram_chat_id) === clubChatId
  ) {
    after(async () => {
      try {
        const { data: creator } = updated.created_by
          ? await supabase.from('profiles').select('full_name').eq('id', updated.created_by).maybeSingle()
          : { data: null };
        const creatorName = typeof creator?.full_name === 'string' ? creator.full_name.trim() : '';
        await editTelegramMessage({
          botToken,
          chatId: clubChatId,
          messageId: Number(updated.telegram_message_id),
          text: buildExpenseNotification({
            addedBy: creatorName || '—',
            amount: Number(updated.amount),
            category: updated.category,
            comment: updated.comment,
            date: updated.date,
            paymentMethod: updated.payment_method,
            paymentSource: updated.payment_source,
            dollars: expenseDollars(updated),
            fromReserve: expenseFromReserve(updated),
            fromCollected: updated.paid_from_collected === true,
          }),
        });
      } catch (telegramError) {
        console.error('[telegram/expense] message edit failed', {
          ...context,
          error: telegramError instanceof Error ? telegramError.message : String(telegramError),
        });
      }
    });
  }
  return Response.json({ expense: updated });
}
