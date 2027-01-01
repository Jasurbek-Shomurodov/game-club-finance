import type { SupabaseClient } from '@supabase/supabase-js';
import type { DayTerminal } from '@/lib/repositories/dailyCash';
import type { ApprovedReading, ReportId, ReportToMatch, TerminalReportKind } from '@/lib/calculations/terminalReports';

/**
 * Photos of card terminal reports sent to the clubs' groups, and what was read
 * from them (docs/plans/terminal-report-photos.md). From a club's start date
 * (265) the approved ones are its Terminal, which the database takes itself.
 * The caller passes the client: the service role in the bot's webhook, the
 * member's own for `fetchTerminalReportDay`. Nothing here writes: that is
 * `telegram/terminalReports/save.ts`. A failed read throws.
 */
export type TerminalReportsDb = Pick<SupabaseClient, 'from'>;

/** `read`: waits for a person; `unsure`: not read, or nothing to approve. */
export type ReportPhotoStatus = 'read' | 'unsure' | 'approved' | 'denied';

export interface ReportPhoto {
  id: string;
  clubId: string;
  senderTelegramUserId: number;
  businessDate: string;
  status: ReportPhotoStatus;
  cardAmount: number | null;
  decidedByName: string | null;
  /** The person's message with the photo. */
  messageId: number;
  decidedAt: string | null;
  /** When an approved photo was taken back: it counts no more. */
  withdrawnAt: string | null;
  withdrawnByName: string | null;
}

/** What a save of a day would take as Terminal (`get_terminal_report_day`). */
export interface TerminalReportDay {
  /** Terminal of the day comes from the reports. */
  on: boolean;
  /** Of the approved photos together; null when there is none. */
  amount: number | null;
  photos: number;
}

/** The same for a member of the club; the photos themselves are the owners' to read. */
export async function fetchTerminalReportDay(db: Pick<SupabaseClient, 'rpc'>, clubId: string, date: string): Promise<TerminalReportDay> {
  const { data, error } = await db.rpc('get_terminal_report_day', { p_club_id: clubId, p_date: date });
  if (error) throw error;
  const { on, amount: total, photos } = data as { on: boolean; amount: number | null; photos: number };
  return { on, amount: amount(total), photos };
}

/** The photo a button is about, or null when it is not one of this chat. */
export async function fetchReportPhoto(db: TerminalReportsDb, chatId: number, photoId: string): Promise<ReportPhoto | null> {
  const { data, error } = await db.from('terminal_report_photos')
    .select('id,club_id,message_id,sender_telegram_user_id,business_date,status,card_amount,decided_by_name,decided_at,withdrawn_at,withdrawn_by_name')
    .eq('id', photoId)
    .eq('chat_id', chatId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    clubId: data.club_id,
    senderTelegramUserId: Number(data.sender_telegram_user_id),
    businessDate: data.business_date,
    status: data.status,
    cardAmount: amount(data.card_amount),
    decidedByName: data.decided_by_name,
    messageId: Number(data.message_id),
    decidedAt: data.decided_at,
    withdrawnAt: data.withdrawn_at,
    withdrawnByName: data.withdrawn_by_name,
  };
}

/** What an approval or a withdrawal changed in the saved day. */
export interface TerminalChange {
  before: DayTerminal;
  after: DayTerminal;
}

/**
 * The change an approval or a withdrawal made at this moment (`decidedAt`,
 * `withdrawnAt`), from the history row of the same transaction: both have the
 * transaction's own time. Null when it changed no saved day.
 */
export async function fetchTerminalChange(db: TerminalReportsDb, clubId: string, at: string): Promise<TerminalChange | null> {
  const { data, error } = await db.from('entry_audit_logs')
    .select('old_row,new_row')
    .eq('club_id', clubId)
    .eq('table_name', 'daily_cash_entries')
    .eq('action', 'update')
    .is('changed_by', null)
    .eq('changed_at', at)
    .maybeSingle();
  if (error) throw error;
  const terminal = (row: DayTerminal & { terminal_income: number }): DayTerminal => ({ terminal_kind: row.terminal_kind, amount: Number(row.terminal_income) });
  return data && { before: terminal(data.old_row), after: terminal(data.new_row) };
}

/** A photo taken back, with the bot's own message under it: null when that was not noted. */
export interface WithdrawnPhoto extends Pick<ReportPhoto, 'id' | 'businessDate' | 'cardAmount'> {
  chatId: number;
  replyMessageId: number | null;
}

/** The photos of the club that were taken back at this moment: the one whose button was pressed, and those that went with it. */
export async function fetchPhotosWithdrawnAt(db: TerminalReportsDb, clubId: string, at: string): Promise<WithdrawnPhoto[]> {
  const { data, error } = await db.from('terminal_report_photos')
    .select('id,chat_id,reply_message_id,business_date,card_amount')
    .eq('club_id', clubId)
    .eq('withdrawn_at', at);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    chatId: Number(row.chat_id),
    replyMessageId: amount(row.reply_message_id),
    businessDate: row.business_date,
    cardAmount: amount(row.card_amount),
  }));
}

/** The reports that were in the amounts of the photos taken back at this moment, in their order. */
export async function fetchReportsWithdrawnAt(db: TerminalReportsDb, clubId: string, at: string): Promise<ReportId[]> {
  const { data, error } = await db.from('terminal_report_readings')
    .select('terminal_number,report_number,terminal_report_photos!inner(withdrawn_at)')
    .eq('club_id', clubId)
    .eq('counted', true)
    .eq('terminal_report_photos.withdrawn_at', at)
    .order('report_number');
  if (error) throw error;
  return (data ?? []).map((row) => ({ terminalNumber: row.terminal_number, reportNumber: row.report_number }));
}

/** How many photos the club has sent since this moment, for whatever date. */
export async function countReportPhotosSince(db: TerminalReportsDb, clubId: string, since: Date): Promise<number> {
  const { count, error } = await db.from('terminal_report_photos')
    .select('id', { count: 'exact', head: true })
    .eq('club_id', clubId)
    .gte('created_at', since.toISOString());
  if (error) throw error;
  // Without a number the limit could not be kept.
  if (count === null) throw new Error('No count');
  return count;
}

/** A report's place on a photo: which report it is and whether the photo's amount has it. */
export interface PhotoReport extends ReportToMatch {
  counted: boolean;
}

/** The reports read from one photo of the club. */
export async function fetchPhotoReports(db: TerminalReportsDb, clubId: string, photoId: string): Promise<PhotoReport[]> {
  const { data, error } = await db.from('terminal_report_readings')
    .select('terminal_number,report_number,closed_at,counted')
    .eq('club_id', clubId)
    .eq('photo_id', photoId);
  if (error) throw error;
  return (data ?? []).map((row) => ({ terminalNumber: row.terminal_number, reportNumber: row.report_number, closedAt: row.closed_at, counted: row.counted }));
}

interface ReadingRow {
  terminal_number: string | null;
  report_number: number;
  kind: TerminalReportKind | null;
  opened_at: string | null;
  closed_at: string | null;
  card_sales: number | null;
  card_returns: number | null;
  cash_sales: number | null;
  cash_returns: number | null;
  total_received: number | null;
  gross_cash: number | null;
  gross_card: number | null;
  counted: boolean;
  terminal_report_photos: { business_date: string };
}

const amount = (value: number | string | null) => (value === null ? null : Number(value));

/** The club's readings on approved photos that were not taken back. */
const approvedReadings = (db: TerminalReportsDb, clubId: string) => (
  db.from('terminal_report_readings')
    .select('terminal_number,report_number,kind,opened_at,closed_at,card_sales,card_returns,cash_sales,cash_returns,total_received,gross_cash,gross_card,counted,terminal_report_photos!inner(business_date,status)')
    .eq('club_id', clubId)
    .eq('terminal_report_photos.status', 'approved')
    .is('terminal_report_photos.withdrawn_at', null)
);

const toApprovedReadings = (data: unknown): ApprovedReading[] => (
  ((data ?? []) as ReadingRow[]).flatMap((row) => (row.terminal_number === null ? [] : [{
    terminalNumber: row.terminal_number,
    reportNumber: row.report_number,
    kind: row.kind,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    cardSales: amount(row.card_sales),
    cardReturns: amount(row.card_returns),
    cashSales: amount(row.cash_sales),
    cashReturns: amount(row.cash_returns),
    totalReceived: amount(row.total_received),
    grossCash: amount(row.gross_cash),
    grossCard: amount(row.gross_card),
    counted: row.counted,
    businessDate: row.terminal_report_photos.business_date,
  }]))
);

/** The approved readings of these report numbers, the newest first. */
export async function fetchApprovedReadings(db: TerminalReportsDb, clubId: string, reportNumbers: readonly number[]): Promise<ApprovedReading[]> {
  if (reportNumbers.length === 0) return [];
  const { data, error } = await approvedReadings(db, clubId)
    .in('report_number', [...new Set(reportNumbers)])
    .order('created_at', { ascending: false });
  if (error) throw error;
  return toApprovedReadings(data);
}

/** The approved readings that are in an amount and closed at one of these moments, whatever their numbers; only of closings read with their date. */
export async function fetchCountedReadingsClosedAt(db: TerminalReportsDb, clubId: string, closings: ReadonlyArray<string | null>): Promise<ApprovedReading[]> {
  const dated = closings.filter((closing) => closing?.includes('T'));
  if (dated.length === 0) return [];
  const { data, error } = await approvedReadings(db, clubId)
    .eq('counted', true)
    .in('closed_at', [...new Set(dated)]);
  if (error) throw error;
  return toApprovedReadings(data);
}

/** The highest number of the terminal's counted reports on approved photos for the club's first day of reports or a later one; null when there is none. */
export async function fetchLatestCountedNumber(db: TerminalReportsDb, clubId: string, terminalNumber: string, startsOn: string): Promise<number | null> {
  const { data, error } = await approvedReadings(db, clubId)
    .eq('counted', true)
    .eq('terminal_number', terminalNumber)
    .gte('terminal_report_photos.business_date', startsOn)
    .order('report_number', { ascending: false })
    .limit(1);
  if (error) throw error;
  return toApprovedReadings(data)[0]?.reportNumber ?? null;
}

/** A photo's row whose reading has not ended. */
export interface UnfinishedPhoto {
  id: string;
  createdAt: Date;
}

/** The row of this message while its reading has not ended; null once it has. */
export async function fetchUnfinishedPhoto(db: TerminalReportsDb, clubId: string, { chatId, messageId }: { chatId: number; messageId: number }): Promise<UnfinishedPhoto | null> {
  const { data, error } = await db.from('terminal_report_photos')
    .select('id,created_at')
    .eq('club_id', clubId)
    .eq('chat_id', chatId)
    .eq('message_id', messageId)
    .eq('unsure_reason', 'not_finished')
    .maybeSingle();
  if (error) throw error;
  return data && { id: data.id, createdAt: new Date(data.created_at) };
}

/**
 * The terminal's last counted report before this number whose closing date was
 * read, as an array of one or none. Reports are closed in the order of their
 * numbers, so when this one was closed before some moment, so were all before it.
 */
export async function fetchLastDatedReading(db: TerminalReportsDb, clubId: string, { terminalNumber, reportNumber }: ReportId): Promise<ApprovedReading[]> {
  const { data, error } = await approvedReadings(db, clubId)
    .eq('counted', true)
    .eq('terminal_number', terminalNumber)
    .lt('report_number', reportNumber)
    // With a date: 2026-01-05T14:03:09, not 14:03:09.
    .like('closed_at', '%T%')
    .order('report_number', { ascending: false })
    .limit(1);
  if (error) throw error;
  return toApprovedReadings(data);
}
