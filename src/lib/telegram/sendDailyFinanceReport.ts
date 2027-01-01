import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { loadDailyFinanceReportReads } from '@/lib/usecases/telegramReport';
import { buildDailyFinanceReportInput } from '@/lib/usecases/telegramReportFigures';
import { formatDateOnly } from '../formatters';
import { serverTodayIso } from '../utils';
import {
  formatRussianDailyFinanceReportCaption,
  formatRussianDailyFinanceReport,
  formatRussianStockAdjustmentsCaption,
  monthStartIso,
  previousComparableMonthRangeIso,
  type DailyFinanceReportInput,
} from './dailyFinanceReport';
import { TELEGRAM_CAPTION_MAX_LENGTH } from './messageParts';
import { renderDailyFinanceReportPng, renderForecastReportPng, renderMonthlyFinanceReportPng, renderStockAdjustmentsReportPng } from './dailyFinanceReportImage';
import type {
  DailyCashRow,
  ExpenseRow,
  InventorySnapshotRow,
  StockCountRow,
} from '../calculations/dashboardMetrics';
import { buildMoneyChecks, LOW_INCOME_WEEKS, type MoneyCheck } from '../calculations/moneyChecks';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
/** Telegram rejects sendMessage text longer than 4096 characters. */
export const TELEGRAM_MESSAGE_MAX_LENGTH = 4_096;

export interface DailyFinanceReportBuildResult {
  clubId: string;
  chatId: string;
  businessDate: string;
  message: string;
  caption: string;
  /** The caption with one more line at its end (the review digest's), which the online payments make room for. */
  captionWith: (line: string) => string;
  imagePng: Buffer | null;
  imageFileName: string;
  /**
   * The day's bar write-offs and corrections on an image of their own, sent
   * after the report; null when there were none (or it could not be drawn).
   */
  adjustmentsImage: { png: Buffer; fileName: string; caption: string } | null;
  /**
   * The month so far (money by method, reserve, investments, forecast, flows,
   * trends) on its own image, sent right after the day image; null when it
   * could not be drawn.
   */
  monthImage: { png: Buffer; fileName: string } | null;
  /** The month-end forecast with its running-total charts, sent after the month image; null when absent. */
  forecastImage: { png: Buffer; fileName: string } | null;
}

/** Strict YYYY-MM-DD that names a real calendar date (rejects 2026-02-31). */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/** `date` (YYYY-MM-DD) moved by whole calendar days. */
export function addDaysIso(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The club's most recent fully closed business day: the day before its current
 * business date. The current business day began at the club's start hour, so
 * the previous one has always ended by the time this runs.
 */
export function previousClubBusinessDateIso(now: Date, businessDayStartHour: number): string {
  return addDaysIso(serverTodayIso(now, businessDayStartHour), -1);
}

/**
 * UTC hour a business date's scheduled report is first due (08:00 Tashkent,
 * migration 073). Since migration 206 the cron runs hourly and holds a report
 * until its day is closed, but never sends it before this hour.
 */
export const DAILY_REPORT_UTC_HOUR = 3;

/**
 * The business date the next scheduled daily report will carry. Before
 * today's report time this is judged at that time, not now: a club whose day
 * starts at 08:00 is still on yesterday's business day at 07:50, yet the 08:00
 * report covers the day that is just closing.
 */
export function nextDailyReportBusinessDateIso(now: Date, businessDayStartHour: number): string {
  const reportAt = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DAILY_REPORT_UTC_HOUR,
  ));
  return previousClubBusinessDateIso(reportAt > now ? reportAt : now, businessDayStartHour);
}

/**
 * The Tashkent calendar date of the scheduled report run that carries
 * `businessDate`: the inverse of `nextDailyReportBusinessDateIso`. A club
 * whose day starts after the report hour is reported a day later, so this is
 * the business date + 1 or + 2. The morning review run stamps its digest with
 * this date.
 */
export function dailyReportRunDateIso(businessDate: string, businessDayStartHour: number): string {
  // Each later UTC day's run carries the next business date, so exactly one
  // of these runs carries `businessDate`.
  for (let offset = 0; offset <= 3; offset += 1) {
    const [year, month, day] = addDaysIso(businessDate, offset).split('-').map(Number);
    const reportAt = new Date(Date.UTC(year, month - 1, day, DAILY_REPORT_UTC_HOUR));
    if (previousClubBusinessDateIso(reportAt, businessDayStartHour) === businessDate) {
      return serverTodayIso(reportAt, 0);
    }
  }
  throw new Error(`No scheduled report run carries ${businessDate}`);
}

/**
 * The club's configured business-day start hour (0 on pre-019 databases):
 * `fetchClubBusinessDayStartHour` of the clubs repository, under the name the
 * cron routes and the owner bot import.
 */
export const getClubBusinessDayStartHour = fetchClubBusinessDayStartHour;

/**
 * Fits text into Telegram's length limit. Messages are sent without
 * parse_mode, so there are no tags or entities to keep intact; this only avoids
 * splitting a UTF-16 surrogate pair and prefers ending at a line break.
 */
export function truncateTelegramText(text: string, maxLength = TELEGRAM_MESSAGE_MAX_LENGTH): string {
  if (text.length <= maxLength) return text;
  const marker = '\n…';
  let end = maxLength - marker.length;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  const lineBreak = text.lastIndexOf('\n', end);
  if (lineBreak > end * 0.8) end = lineBreak;
  return `${text.slice(0, end)}${marker}`;
}

/**
 * The money checks for the report date ("Worth checking"), from ledgers the
 * report has already read. A low day is judged only once the day is closed
 * (before the club's current business date at send time) and has a daily-cash
 * entry, so its figures are the ones the report shows as final: a dry run or
 * forced resend for a day still in progress gets no low-day check. Anything
 * failing here only drops the block; it never fails the report.
 */
export function getReportMoneyChecks({
  businessDate,
  currentBusinessDate,
  cashRows,
  stockRows,
  expenseRows,
}: {
  businessDate: string;
  /** The club's business date when the report is built; null when unknown. */
  currentBusinessDate: string | null;
  /** Daily cash from LOW_INCOME_WEEKS before the report date through it. */
  cashRows: readonly DailyCashRow[];
  /** Bar sales per product and day over the same window. */
  stockRows: readonly Pick<StockCountRow, 'date' | 'bar_income'>[];
  /** Expenses on the report date (duplicates are same-day). */
  expenseRows: readonly ExpenseRow[];
}): MoneyCheck[] | undefined {
  if (currentBusinessDate === null) return undefined;
  try {
    const closedWithEntry = businessDate < currentBusinessDate
      && cashRows.some((row) => row.date === businessDate);
    const checks = buildMoneyChecks({
      // Only the report date: duplicates that day and that day's income.
      range: { from: businessDate, to: businessDate },
      today: currentBusinessDate,
      expenseRows,
      cashRows,
      stockRows,
      // Category spikes are not shown, so plans do not matter here.
      presets: [],
    });
    return closedWithEntry ? checks : checks.filter((check) => check.kind !== 'low_income_day');
  } catch (error) {
    console.error('[telegram/daily-finance] money checks unavailable; omitting block:', error);
    return undefined;
  }
}

function inRange<T extends { date: string }>(rows: T[], from: string, to: string): T[] {
  return rows.filter((row) => row.date >= from && row.date <= to);
}

export async function buildDailyFinanceTelegramReport(
  supabase: SupabaseClient,
  {
    businessDate,
    chatId,
    clubId,
    now = new Date(),
  }: {
    businessDate: string;
    chatId: string;
    clubId: string;
    /** When the report is sent; its calendar date drives the internet reminder. */
    now?: Date;
  },
): Promise<DailyFinanceReportBuildResult> {
  const monthStart = monthStartIso(businessDate);
  const previousMonthRange = previousComparableMonthRangeIso(businessDate);
  // Every ledger is read once over the widest window the report needs (the
  // start of the comparable previous month through the report date) and
  // sliced in memory for the day, the month to date and the previous month.
  const windowFrom = previousMonthRange.from;
  // Daily cash and bar sales reach back far enough for the money checks' usual
  // weekday level too; the rest of the report still slices from windowFrom.
  const lowDayHistoryFrom = addDaysIso(businessDate, -LOW_INCOME_WEEKS * 7);
  const incomeFrom = lowDayHistoryFrom < windowFrom ? lowDayHistoryFrom : windowFrom;
  // Every read, through the repositories (src/lib/usecases/telegramReport.ts).
  const reads = await loadDailyFinanceReportReads(
    supabase,
    clubId,
    { businessDate, monthStart, windowFrom, incomeFrom, previousMonthTo: previousMonthRange.to },
    now,
  );

  const incomeCashRows = reads.incomeCashRows;
  const incomeStockRows = reads.incomeStockRows;
  // Everything but the money checks keeps the comparison window it always had.
  const cashRows = inRange(incomeCashRows, windowFrom, businessDate);
  const stockRows = inRange(incomeStockRows, windowFrom, businessDate);
  const purchaseRows = reads.purchaseRows;
  const expenseRows = reads.expenseRows;
  const debtPaymentRows = reads.debtPaymentRows;
  const debtRows = reads.debtRows;
  const inventoryHistory: InventorySnapshotRow[] = [...reads.earlierInventoryRows, ...incomeStockRows];
  const day = <T extends { date: string }>(rows: T[]) => inRange(rows, businessDate, businessDate);
  const month = <T extends { date: string }>(rows: T[]) => inRange(rows, monthStart, businessDate);
  const previous = <T extends { date: string }>(rows: T[]) => inRange(rows, previousMonthRange.from, previousMonthRange.to);
  const moneyChecks = getReportMoneyChecks({
    businessDate,
    currentBusinessDate: reads.currentBusinessDate,
    cashRows: incomeCashRows,
    stockRows: incomeStockRows,
    expenseRows: day(expenseRows),
  });

  // Unreadable: midnight, as before the start hour existed.
  const businessDayStartHour = reads.businessDayStartHour ?? 0;
  const input: DailyFinanceReportInput = buildDailyFinanceReportInput({
    clubName: reads.clubName,
    businessDate,
    businessDateLabel: formatDateOnly(businessDate, 'ru'),
    businessDayStartHour,
    cashRows: day(cashRows),
    stockRows: day(stockRows),
    stockPurchaseRows: day(purchaseRows),
    expenseRows: day(expenseRows),
    monthCashRows: month(cashRows),
    monthStockRows: month(stockRows),
    monthStockPurchaseRows: month(purchaseRows),
    monthExpenseRows: month(expenseRows),
    previousMonthCashRows: previous(cashRows),
    previousMonthStockRows: previous(stockRows),
    previousMonthStockPurchaseRows: previous(purchaseRows),
    previousMonthExpenseRows: previous(expenseRows),
    previousMonthDebtPaymentRows: previous(debtPaymentRows),
    previousMonthInventoryRows: inventoryHistory.filter((row) => row.date <= previousMonthRange.to),
    inventoryRows: inventoryHistory,
    debtRows,
    debtPaymentRows: month(debtPaymentRows),
    laterDebtPaymentRows: reads.laterDebtPaymentRows,
    lowStockProductRows: reads.lowStockProductRows,
    giveawayRows: reads.giveawayRows,
    writeOffRows: reads.writeOffRows,
    shortageCharges: reads.shortageCharges,
    internetPaymentDay: reads.internetPaymentDay,
    reserveMoves: reads.reserveMoves,
    shortageSalaryRows: reads.shortageSalaryRows,
    monthExchangeRows: reads.monthExchangeRows,
    withdrawalRows: reads.withdrawalRows,
    // The window already spans all of last month, so its full totals are known.
    forecastLedgers: {
      cashRows,
      stockRows,
      purchaseRows,
      expenseRows,
      debtRows,
      debtPaymentRows,
      reserveMoves: reads.reserveMoves,
      shortageSalaryRows: reads.shortageSalaryRows,
    },
    // Calendar date in the club's time zone, independent of its business-day start.
    sendDate: serverTodayIso(now, 0),
    moneyChecks,
    enabledPaymentMethods: reads.enabledPaymentMethods,
    collectedMoves: reads.whereaboutsRows?.collectedMoves,
    reserveHoldings: reads.whereaboutsRows?.reserveHoldings,
    collectedDayDates: reads.collectedDayDates,
    lateTerminalDates: reads.lateTerminalDates,
    salaryMonth: reads.salaryMonth,
    currentBusinessDate: reads.currentBusinessDate,
    liveStockProducts: reads.liveStockProducts,
  });
  // Shown beside the figures, never part of them.
  if (reads.onlinePayments) input.onlinePayments = reads.onlinePayments;
  let imagePng: Buffer | null = null;
  try {
    imagePng = await renderDailyFinanceReportPng(input);
  } catch (error) {
    console.error('[telegram/daily-finance] report image unavailable; using text fallback:', error);
  }
  let monthPng: Buffer | null = null;
  try {
    monthPng = await renderMonthlyFinanceReportPng(input);
  } catch (error) {
    console.error('[telegram/daily-finance] month image unavailable; omitting it:', error);
  }
  let forecastPng: Buffer | null = null;
  try {
    forecastPng = await renderForecastReportPng(input);
  } catch (error) {
    console.error('[telegram/daily-finance] forecast image unavailable; omitting it:', error);
  }
  let adjustmentsPng: Buffer | null = null;
  try {
    adjustmentsPng = await renderStockAdjustmentsReportPng(input);
  } catch (error) {
    console.error('[telegram/daily-finance] write-offs image unavailable; omitting it:', error);
  }

  return {
    clubId,
    chatId,
    businessDate,
    message: formatRussianDailyFinanceReport(input),
    caption: formatRussianDailyFinanceReportCaption(input),
    captionWith: (line) => formatRussianDailyFinanceReportCaption(input, [line]),
    imagePng,
    imageFileName: `daily-finance-${clubId}-${businessDate}.png`,
    monthImage: monthPng
      ? { png: monthPng, fileName: `month-finance-${clubId}-${businessDate}.png` }
      : null,
    forecastImage: forecastPng
      ? { png: forecastPng, fileName: `forecast-finance-${clubId}-${businessDate}.png` }
      : null,
    adjustmentsImage: adjustmentsPng
      ? {
          png: adjustmentsPng,
          fileName: `daily-write-offs-${clubId}-${businessDate}.png`,
          caption: formatRussianStockAdjustmentsCaption(input),
        }
      : null,
  };
}

export interface TelegramSuccess {
  ok: true;
  result: {
    message_id: number;
    chat: {
      id: number;
      title?: string;
      type: string;
    };
    date: number;
  };
}

export type TelegramAttemptOutcome =
  | 'sent'
  | 'chat_migrated'
  | 'rate_limited'
  | 'server_error'
  | 'invalid_response'
  | 'client_error'
  | 'network_error'
  | 'timeout';

export interface TelegramSendAttempt extends Record<string, unknown> {
  attempt: number;
  startedAt: string;
  finishedAt: string;
  outcome: TelegramAttemptOutcome;
  httpStatus: number | null;
  telegramErrorCode: number | null;
  description: string | null;
  retryAfterSeconds: number | null;
  retryDelayMs: number | null;
}

export interface TelegramSendResult extends TelegramSuccess {
  attempts: TelegramSendAttempt[];
}

interface TelegramErrorPayload {
  ok?: false;
  error_code?: number;
  description?: string;
  parameters?: {
    migrate_to_chat_id?: number | string;
    retry_after?: number;
  };
}

function isTelegramErrorPayload(value: unknown): value is TelegramErrorPayload & {
  ok: false;
  error_code: number;
} {
  if (!value || typeof value !== 'object') return false;
  const payload = value as TelegramErrorPayload;
  return payload.ok === false && typeof payload.error_code === 'number';
}

function isTelegramSuccess(value: unknown): value is TelegramSuccess {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Partial<TelegramSuccess>;
  const result = payload.result;

  return payload.ok === true
    && Boolean(result)
    && typeof result?.message_id === 'number'
    && typeof result.chat?.id === 'number'
    && typeof result.chat.type === 'string'
    && typeof result.date === 'number';
}

export class TelegramSendError extends Error {
  readonly attempts: TelegramSendAttempt[];
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly requiresManualReview: boolean;

  constructor(
    message: string,
    attempts: TelegramSendAttempt[],
    retryable: boolean,
    requiresManualReview = false,
  ) {
    super(message);
    this.name = 'TelegramSendError';
    this.attempts = attempts;
    this.retryable = retryable;
    this.retryAfterSeconds = attempts.at(-1)?.retryAfterSeconds ?? null;
    this.requiresManualReview = requiresManualReview;
  }
}

/**
 * Telegram refused to process the uploaded image (`IMAGE_PROCESS_FAILED`,
 * 400). The rejection is definite: no message was created, so sending the
 * same report again, or as text, cannot duplicate it.
 */
export function isTelegramImageRejection(error: unknown): error is TelegramSendError {
  if (!(error instanceof TelegramSendError) || error.requiresManualReview) return false;
  const last = error.attempts.at(-1);
  return last?.outcome === 'client_error'
    && /IMAGE_PROCESS_FAILED|PHOTO_INVALID_DIMENSIONS/i.test(last.description ?? '');
}

/**
 * A scheduled report whose upload Telegram never answered (a timeout or a
 * dropped connection, no response at all) is retried once by the next hourly
 * run instead of waiting for a person (the owner's call, 24 Dec 2026: a rare
 * duplicate beats a missing report). Telegram did not answer either club's
 * 08:00 album on 8 mornings from 30 Nov to 23 Dec; on 19 Dec Square's arrived
 * anyway, so a retry can post the report twice.
 *
 * Only the delivery's first claim earns the retry, so a day is sent at most
 * twice this way; a second unanswered upload, a forced resend, or any other
 * unknown outcome (a garbled success reply) still goes to manual_review.
 * Rows already in manual_review are never claimed again, so this never
 * reposts an older unanswered send.
 */
export function shouldRetryUnansweredUpload(
  error: unknown,
  { deliveryKey, claimCount }: { deliveryKey: string; claimCount: number },
): boolean {
  if (deliveryKey !== 'scheduled' || claimCount !== 1) return false;
  if (!(error instanceof TelegramSendError) || !error.requiresManualReview) return false;
  const last = error.attempts.at(-1);
  return last?.outcome === 'timeout' || last?.outcome === 'network_error';
}

function boundedDescription(value: unknown, botToken: string): string {
  const raw = value instanceof Error ? value.message : String(value ?? 'Unknown Telegram error');
  return raw.replaceAll(botToken, '[REDACTED]').slice(0, 500);
}

function retryDelayMs(attempt: number, retryAfterSeconds: number | null, baseDelayMs: number) {
  const backoff = baseDelayMs * (2 ** Math.max(0, attempt - 1));
  return Math.max(backoff, retryAfterSeconds === null ? 0 : retryAfterSeconds * 1_000);
}

export const TELEGRAM_UPLOAD_TIMEOUT_MS = 15_000;

interface TelegramRequestOptions {
  botToken: string;
  chatId: string;
  endpoint: 'sendMessage' | 'sendPhoto' | 'sendMediaGroup';
  buildRequest: (destinationChatId: string) => Omit<RequestInit, 'signal'>;
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  maxInProcessRetryDelayMs?: number;
  /**
   * Epoch milliseconds after which no further attempt may still be running.
   * An attempt (plus any retry wait) that would not finish by then is not
   * started; the failure is reported as retryable so a later run can resume.
   */
  deadlineAt?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

async function sendTelegramRequest({
  botToken,
  chatId,
  endpoint,
  buildRequest,
  maxAttempts = 3,
  timeoutMs: requestedTimeoutMs,
  baseDelayMs = 500,
  maxInProcessRetryDelayMs = 3_000,
  deadlineAt,
  now = Date.now,
  fetchImpl = fetch,
  sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}: TelegramRequestOptions): Promise<TelegramSendResult> {
  // Uploading a report photo or album takes Telegram 4-5 s on a normal day,
  // but at 08:00 on 18 and 19 Dec 2026 both clubs' albums ran past 8 s and
  // then 15 s. Giving up leaves the outcome unknown (manual_review, never
  // resent): Square's album still arrived, Algoritm's did not. So an upload
  // starts with at least 15 s and, when the run has a deadline, keeps waiting
  // until that deadline instead of cutting its own request off. Text stays
  // quick at 8 s. An explicit timeoutMs is used as given.
  const timeoutMs = requestedTimeoutMs
    ?? (endpoint === 'sendMessage' ? 8_000 : TELEGRAM_UPLOAD_TIMEOUT_MS);
  const waitsUntilDeadline = requestedTimeoutMs === undefined
    && endpoint !== 'sendMessage'
    && deadlineAt !== undefined;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
    throw new Error('Telegram maxAttempts must be between 1 and 5');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new Error('Telegram timeoutMs must be positive');
  }
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0) {
    throw new Error('Telegram baseDelayMs cannot be negative');
  }
  if (!Number.isFinite(maxInProcessRetryDelayMs) || maxInProcessRetryDelayMs < 0) {
    throw new Error('Telegram maxInProcessRetryDelayMs cannot be negative');
  }

  const attempts: TelegramSendAttempt[] = [];
  let destinationChatId = chatId;

  const fitsDeadline = (waitMs: number) =>
    deadlineAt === undefined || now() + waitMs + timeoutMs <= deadlineAt;

  if (!fitsDeadline(0)) {
    throw new TelegramSendError(
      'Telegram send skipped: not enough time left in this invocation',
      attempts,
      true,
    );
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    const attemptTimeoutMs = waitsUntilDeadline && deadlineAt !== undefined
      ? Math.max(timeoutMs, deadlineAt - now())
      : timeoutMs;
    const timeout = setTimeout(() => controller.abort(), attemptTimeoutMs);

    try {
      const request = buildRequest(destinationChatId);
      const response = await fetchImpl(`${TELEGRAM_API_BASE}/bot${botToken}/${endpoint}`, {
        ...request,
        method: 'POST',
        signal: controller.signal,
      });
      const rawPayload = await response.json().catch(() => null) as TelegramSuccess | TelegramErrorPayload | { ok: true; result: unknown[] } | null;
      // sendMediaGroup answers with every message of the album; the first one
      // (the one carrying the caption) identifies the delivery.
      const payload = (rawPayload && 'result' in rawPayload && Array.isArray(rawPayload.result)
        ? { ...rawPayload, result: rawPayload.result[0] }
        : rawPayload) as TelegramSuccess | TelegramErrorPayload | null;
      const finishedAt = new Date().toISOString();

      if (response.ok && isTelegramSuccess(payload)) {
        attempts.push({
          attempt,
          startedAt,
          finishedAt,
          outcome: 'sent',
          httpStatus: response.status,
          telegramErrorCode: null,
          description: null,
          retryAfterSeconds: null,
          retryDelayMs: null,
        });
        return { ...payload, attempts };
      }

      const structuredTelegramError = isTelegramErrorPayload(payload);
      const errorPayload = structuredTelegramError ? payload : null;
      const telegramErrorCode = errorPayload?.error_code ?? null;
      const description = errorPayload?.description
        ? boundedDescription(errorPayload.description, botToken)
        : `Telegram returned HTTP ${response.status}`;
      const migratedChatId = errorPayload?.parameters?.migrate_to_chat_id;

      if (typeof migratedChatId === 'number' || typeof migratedChatId === 'string') {
        attempts.push({
          attempt,
          startedAt,
          finishedAt,
          outcome: 'chat_migrated',
          httpStatus: response.status,
          telegramErrorCode,
          description,
          retryAfterSeconds: null,
          retryDelayMs: 0,
        });

        if (attempt === maxAttempts) {
          throw new TelegramSendError(
            `Telegram changed the destination chat but the retry limit was reached: ${description}`,
            attempts,
            true,
          );
        }

        destinationChatId = String(migratedChatId);
        continue;
      }

      const retryAfter = typeof errorPayload?.parameters?.retry_after === 'number'
        && errorPayload.parameters.retry_after >= 0
        ? errorPayload.parameters.retry_after
        : null;
      const rateLimited = telegramErrorCode !== null
        && (response.status === 429 || telegramErrorCode === 429);
      const serverError = telegramErrorCode !== null
        && (response.status >= 500 || telegramErrorCode >= 500);
      // A 2xx response without Telegram's documented `{ ok: true, result }`
      // shape is ambiguous: Telegram may have accepted the message while a
      // proxy corrupted its response. Quarantine it instead of retrying.
      const invalidSuccessResponse = response.ok;
      const ambiguousErrorResponse = !structuredTelegramError
        && (response.status === 429 || response.status >= 500);
      const retryable = rateLimited || serverError;
      const requestedDelay = retryable && attempt < maxAttempts
        ? retryDelayMs(attempt, retryAfter, baseDelayMs)
        : null;
      // Never retry sooner than retry_after. When Telegram asks us to wait
      // longer than this invocation can safely remain open (or the retry would
      // overrun its deadline), persist a retryable failure so a later
      // invocation can reclaim it instead.
      const delay = requestedDelay !== null
        && requestedDelay <= maxInProcessRetryDelayMs
        && fitsDeadline(requestedDelay)
        ? requestedDelay
        : null;

      attempts.push({
        attempt,
        startedAt,
        finishedAt,
        outcome: invalidSuccessResponse || ambiguousErrorResponse
          ? 'invalid_response'
          : rateLimited
            ? 'rate_limited'
            : serverError
              ? 'server_error'
              : 'client_error',
        httpStatus: response.status,
        telegramErrorCode,
        description,
        retryAfterSeconds: retryAfter,
        retryDelayMs: delay,
      });

      if (invalidSuccessResponse || ambiguousErrorResponse) {
        throw new TelegramSendError(
          `Telegram returned an ambiguous response: ${description}`,
          attempts,
          false,
          true,
        );
      }

      if (!retryable || attempt === maxAttempts || requestedDelay !== delay) {
        const deferredRetry = requestedDelay !== null && requestedDelay !== delay
          ? `; a retry after ${requestedDelay}ms does not fit this invocation`
          : '';
        throw new TelegramSendError(
          `Telegram send failed after ${attempt} attempt${attempt === 1 ? '' : 's'}: ${description}${deferredRetry}`,
          attempts,
          retryable,
        );
      }

      await sleep(delay!);
    } catch (error) {
      if (error instanceof TelegramSendError) throw error;

      const finishedAt = new Date().toISOString();
      const timedOut = controller.signal.aborted;
      const description = timedOut
        ? `Telegram request timed out after ${attemptTimeoutMs}ms`
        : boundedDescription(error, botToken);

      attempts.push({
        attempt,
        startedAt,
        finishedAt,
        outcome: timedOut ? 'timeout' : 'network_error',
        httpStatus: null,
        telegramErrorCode: null,
        description,
        retryAfterSeconds: null,
        retryDelayMs: null,
      });

      // A connection failure cannot distinguish "Telegram never received the
      // request" from "Telegram accepted it but the response was lost". Never
      // retry that ambiguity automatically; the delivery ledger quarantines it.
      throw new TelegramSendError(
        `Telegram delivery outcome is unknown after ${attempt} attempt: ${description}`,
        attempts,
        false,
        true,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new TelegramSendError('Telegram send failed without an attempt', attempts, true);
}

interface TelegramCommonSendOptions {
  botToken: string;
  chatId: string;
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  maxInProcessRetryDelayMs?: number;
  deadlineAt?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * `replyToMessageId` threads the message under an earlier one in the same
 * chat. A missing original (too old, removed, or a migrated chat) still gets
 * the message, as a plain one. `replyMarkup` attaches an inline keyboard
 * (the owner bot's buttons). `parseMode: 'HTML'` sends Telegram HTML: the
 * caller escapes user text and keeps the message under the length limit, as
 * the plain-text cut could split a tag.
 */
export function sendTelegramMessage({
  text,
  replyToMessageId,
  replyMarkup,
  parseMode,
  ...options
}: TelegramCommonSendOptions & {
  text: string;
  replyToMessageId?: number | null;
  replyMarkup?: Record<string, unknown> | null;
  parseMode?: 'HTML' | null;
}): Promise<TelegramSendResult> {
  return sendTelegramRequest({
    ...options,
    endpoint: 'sendMessage',
    buildRequest: (destinationChatId) => ({
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: destinationChatId,
        text: truncateTelegramText(text),
        disable_notification: false,
        ...(parseMode ? { parse_mode: parseMode } : {}),
        ...(replyToMessageId
          ? { reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true } }
          : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    }),
  });
}

export function sendTelegramPhoto({
  imagePng,
  imageFileName,
  caption,
  ...options
}: TelegramCommonSendOptions & {
  imagePng: Buffer;
  imageFileName: string;
  caption: string;
}): Promise<TelegramSendResult> {
  return sendTelegramRequest({
    ...options,
    endpoint: 'sendPhoto',
    buildRequest: (destinationChatId) => {
      const form = new FormData();
      form.set('chat_id', destinationChatId);
      form.set('photo', new Blob([new Uint8Array(imagePng)], { type: 'image/png' }), imageFileName);
      form.set('caption', truncateTelegramText(caption, TELEGRAM_CAPTION_MAX_LENGTH));
      form.set('disable_notification', 'false');
      return { body: form };
    },
  });
}

/**
 * Several PNGs as one Telegram album. The caption sits on the first photo,
 * which is the message the result identifies.
 */
export function sendTelegramPhotoAlbum({
  photos,
  caption,
  ...options
}: TelegramCommonSendOptions & {
  photos: Array<{ png: Buffer; fileName: string }>;
  caption: string;
}): Promise<TelegramSendResult> {
  if (photos.length < 2 || photos.length > 10) {
    throw new Error('A Telegram album holds 2 to 10 photos');
  }
  return sendTelegramRequest({
    ...options,
    endpoint: 'sendMediaGroup',
    buildRequest: (destinationChatId) => {
      const form = new FormData();
      form.set('chat_id', destinationChatId);
      form.set('media', JSON.stringify(photos.map((_, index) => ({
        type: 'photo',
        media: `attach://photo${index}`,
        ...(index === 0 ? { caption: truncateTelegramText(caption, TELEGRAM_CAPTION_MAX_LENGTH) } : {}),
      }))));
      photos.forEach((photo, index) => {
        form.set(`photo${index}`, new Blob([new Uint8Array(photo.png)], { type: 'image/png' }), photo.fileName);
      });
      form.set('disable_notification', 'false');
      return { body: form };
    },
  });
}
