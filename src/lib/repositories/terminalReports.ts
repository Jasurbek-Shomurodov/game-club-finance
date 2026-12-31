import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovedReading, TerminalReportKind } from '@/lib/calculations/terminalReports';

/**
 * Photos of card terminal reports sent to the clubs' groups, and what was read
 * from them (docs/plans/terminal-report-photos.md). For checking only: no
 * total of the app is counted from them. The caller passes the client (the
 * service role in the bot's webhook). Nothing here writes: that is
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
}

/** The photo a button is about, or null when it is not one of this chat. */
export async function fetchReportPhoto(db: TerminalReportsDb, chatId: number, photoId: string): Promise<ReportPhoto | null> {
  const { data, error } = await db.from('terminal_report_photos')
    .select('id,club_id,sender_telegram_user_id,business_date,status,card_amount,decided_by_name')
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
  };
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
export interface PhotoReport {
  terminalNumber: string | null;
  reportNumber: number;
  counted: boolean;
}

/** The reports read from one photo of the club. */
export async function fetchPhotoReports(db: TerminalReportsDb, clubId: string, photoId: string): Promise<PhotoReport[]> {
  const { data, error } = await db.from('terminal_report_readings')
    .select('terminal_number,report_number,counted')
    .eq('club_id', clubId)
    .eq('photo_id', photoId);
  if (error) throw error;
  return (data ?? []).map((row) => ({ terminalNumber: row.terminal_number, reportNumber: row.report_number, counted: row.counted }));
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

/** The club's readings of these report numbers on approved photos, the newest first. */
export async function fetchApprovedReadings(db: TerminalReportsDb, clubId: string, reportNumbers: readonly number[]): Promise<ApprovedReading[]> {
  if (reportNumbers.length === 0) return [];
  const { data, error } = await db.from('terminal_report_readings')
    .select('terminal_number,report_number,kind,opened_at,closed_at,card_sales,card_returns,cash_sales,cash_returns,total_received,gross_cash,gross_card,counted,terminal_report_photos!inner(business_date,status)')
    .eq('club_id', clubId)
    .eq('terminal_report_photos.status', 'approved')
    .in('report_number', [...new Set(reportNumbers)])
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as ReadingRow[]).flatMap((row) => (row.terminal_number === null ? [] : [{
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
  }]));
}
