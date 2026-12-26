import type { SupabaseClient } from '@supabase/supabase-js';
import { paymentCalendar, type DayClose, type PaymentCalendar, type PaymentDayCloses } from '../../calculations/paymentDays';
import { formatClubTime, formatCurrency } from '../../formatters';
import { isoDateParam, serverTodayIso } from '../../utils';
import { historyDays, totalOf, type GroupExport, type HistoryPayment, type HistoryReading } from './historyExport';

/**
 * `npm run payments-bot:import` (docs/runbooks/payments-bot.md): the command
 * line, what is printed about an export, and the saving. Without `--apply`
 * the script only reads files. What is printed has totals, dates, ids and
 * masked messages: no name of a person, no phone, no card.
 */

export interface HistoryImportArgs {
  files: string[];
  apply: boolean;
  /** A file with the moments the club's days were closed, for the dry run. */
  closings: string | null;
  startHour: number;
}

const USAGE = 'Usage: npm run payments-bot:import -- <result.json> [more files] [--closings <file>] [--start-hour <0-23>]   (reads only)\n'
  + '       npm run payments-bot:import -- <result.json> [more files] --apply   (saves the payments)';
/** Both clubs start their day at 06:00; `--apply` reads the club's own hour. */
const DEFAULT_START_HOUR = 6;

export function parseHistoryImportArgs(argv: readonly string[]): HistoryImportArgs {
  const args: HistoryImportArgs = { files: [], apply: false, closings: null, startHour: DEFAULT_START_HOUR };
  let forDryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const [arg, value] = [argv[index], argv[index + 1]];
    if (arg === '--apply') args.apply = true;
    else if (arg === '--closings' && value) { args.closings = value; forDryRun = true; index += 1; }
    else if (arg === '--start-hour' && /^(?:1?\d|2[0-3])$/.test(value ?? '')) { args.startHour = Number(value); forDryRun = true; index += 1; }
    else if (arg.startsWith('--')) throw new Error(USAGE);
    else args.files.push(arg);
  }
  // Saving takes both from the club itself.
  if (args.files.length === 0 || (args.apply && forDryRun)) throw new Error(USAGE);
  return args;
}

/** The git checkout a file is in, or null. An export has customers' names and must never be where it can be committed. */
export function gitCheckoutOf(path: string, exists: (path: string) => boolean): string | null {
  for (let directory = path; ;) {
    const parent = directory.slice(0, directory.lastIndexOf('/'));
    if (exists(`${parent}/.git`)) return parent || '/';
    if (!parent) return null;
    directory = parent;
  }
}

/** `{"startHour": 6, "counts": [...], "saves": [...]}`, as the runbook's query gives it. */
export function parseClosings(content: string): PaymentDayCloses & { startHour: number | null } {
  const wrong = () => new Error('The closings file is not what the query in docs/runbooks/payments-bot.md gives.');
  let file: { startHour?: unknown; counts?: unknown; saves?: unknown } | null;
  try {
    file = JSON.parse(content);
  } catch {
    throw wrong();
  }
  const rows = (value: unknown, instants: readonly string[]) => {
    if (!Array.isArray(value)) throw wrong();
    for (const row of value) if (!isoDateParam(row?.date) || instants.some((name) => Number.isNaN(Date.parse(row[name])))) throw wrong();
    return value;
  };
  const hour = file?.startHour ?? null;
  if (hour !== null && !(Number.isInteger(hour) && Number(hour) >= 0 && Number(hour) <= 23)) throw wrong();
  return { counts: rows(file?.counts, ['counted_from', 'counted_until']), saves: rows(file?.saves, ['created_at']), startHour: hour as number | null };
}

const money = (value: number) => `${formatCurrency(value)} UZS`;
const totalText = (payments: readonly HistoryPayment[]) => {
  const { count, total } = totalOf(payments);
  return `${count} payments, ${money(total)}`;
};
const moment = (at: Date) => `${serverTodayIso(at, 0)} ${formatClubTime(at)}`;
const MAX_SHAPES = 10;

const CLOSE_WORDS: Partial<Record<DayClose['kind'], string>> = { closed: 'closed', waiting: 'not closed yet' };

/** One line per day: "2026-12-02  12 payments, 546 000 UZS  (until 2026-12-03 02:10, closed)". */
export function describeDays(payments: readonly HistoryPayment[], calendar: PaymentCalendar): string[] {
  return historyDays(payments, calendar).map(({ date, count, total }) => {
    const { at, kind } = calendar.close(date);
    return `    ${date}  ${count} payments, ${money(total)}  (until ${moment(at)}, ${CLOSE_WORDS[kind] ?? 'no closing known: normal business day'})`;
  });
}

/** What a dry run prints about one file. */
export function describeHistory({ chatId, title, messages }: GroupExport, { senders, unread }: HistoryReading, closes: PaymentDayCloses, startHour: number, now = new Date()): string[] {
  const calendar = paymentCalendar(startHour, closes, now);
  const sent = messages.flatMap(({ sentAt }) => (sentAt === null ? [] : [sentAt])).sort((a, b) => a - b);
  const lines = [
    `Group "${title}" (${chatId}): ${messages.length} messages${sent.length > 0 ? `, ${moment(new Date(sent[0] * 1000))} to ${moment(new Date(sent.at(-1)! * 1000))}` : ''}`,
  ];
  if (senders.length === 0) lines.push('  No payments found.');
  for (const { senderId, service, payments, repeated, conflicting } of senders) {
    lines.push(`  ${service ? service[0].toUpperCase() + service.slice(1) : 'Unknown sender'} (sender ${senderId}): ${totalText(payments)}`);
    if (repeated > 0) lines.push(`    ${repeated} messages repeat a payment and are left out`);
    if (conflicting > 0) lines.push(`    ${conflicting} messages repeat a payment id with another amount or time: the first one is taken`);
    lines.push(...describeDays(payments, calendar));
  }
  const count = unread.reduce((sum, item) => sum + item.count, 0);
  lines.push(`  Not read as payments: ${count} messages${count > 0 ? ', by masked shape:' : ''}`);
  for (const { shape, count: times } of unread.slice(0, MAX_SHAPES)) lines.push(`    ${times} x ${shape.replaceAll('\n', ' | ')}`);
  if (unread.length > MAX_SHAPES) lines.push(`    and ${unread.length - MAX_SHAPES} more shapes`);
  return lines;
}

export interface ImportResult {
  saved: number;
  alreadySaved: number;
  conflicting: number;
}

/** One call saves this many, in one transaction. */
const BATCH = 500;

/**
 * Saves the payments of the group's own service through `payments_bot_import`
 * (241): the club and source of the group's link, each payment once, nothing
 * already saved is touched, and nobody is told. Run again it saves nothing more.
 */
export async function importHistory(db: SupabaseClient, chatId: number, serviceId: number, payments: readonly HistoryPayment[]): Promise<ImportResult> {
  const result: ImportResult = { saved: 0, alreadySaved: 0, conflicting: 0 };
  for (let start = 0; start < payments.length; start += BATCH) {
    const { data, error } = await db.rpc('payments_bot_import', { p_chat_id: chatId, p_service_id: serviceId, p_payments: payments.slice(start, start + BATCH) });
    // Its details could quote a row.
    if (error) throw new Error(`payments_bot_import failed: ${error.message}`);
    const row = (data as Array<{ status: string; saved: number; already_saved: number; conflicting: number }> | null)?.[0];
    if (row?.status !== 'imported') throw new Error('The group is not linked to this service any more: nothing more was saved.');
    result.saved += row.saved;
    result.alreadySaved += row.already_saved;
    result.conflicting += row.conflicting;
  }
  return result;
}
