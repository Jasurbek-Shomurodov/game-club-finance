import type { SupabaseClient } from '@supabase/supabase-js';
import type { InstantRange, PaymentFlagRow, PaymentTotalsRow } from '@/lib/calculations/onlinePayments';
import type { PaymentDayCloses, SavedDay, SavedPaymentCount } from '@/lib/calculations/paymentDays';
import type { RecordedCount } from '@/lib/onlinePaymentsCount';
import { fetchAllRows, type PagedQuery } from '@/lib/supabase/pagination';

/**
 * The payments bot's tables (migrations 238 and 241): the groups linked to a club, the
 * payments that count for it, the held ones and the messages a person has to
 * look at. The caller passes the client (the service role in the owner bot and
 * the report). Nothing here writes: the webhook saves and links through 238's
 * functions (`telegram/paymentsBot`). Every read throws when it fails, a
 * database before 238 included.
 */
export type OnlinePaymentsDb = Pick<SupabaseClient, 'from' | 'rpc'>;

/** A service's payments that do not count yet (`get_held_online_payments`). */
export interface HeldPaymentsRow {
  service_id: number;
  /** The bot's own name. */
  name: string;
  payment_count: number;
  total: number | string;
}

async function allRows<T>(createQuery: () => PagedQuery<T>): Promise<T[]> {
  const { data, error } = await fetchAllRows(createQuery);
  if (error) throw error;
  return data ?? [];
}

/** The sources of the club's linked groups whose bot is known, in the order they were linked. */
export async function fetchPaymentSources(db: OnlinePaymentsDb, clubId: string): Promise<string[]> {
  const groups = await allRows<{ source: string; service_id: number | null }>(() => db.from('payment_groups')
    .select('source,service_id')
    .eq('club_id', clubId)
    .order('linked_at')
    .order('telegram_chat_id'));
  return groups.filter((group) => group.service_id !== null).map(({ source }) => source);
}

/** When each of the club's groups whose bot is known was linked to it. */
export async function fetchLinkTimes(db: OnlinePaymentsDb, clubId: string): Promise<Date[]> {
  const groups = await allRows<{ linked_at: string; service_id: number | null }>(() => db.from('payment_groups')
    .select('linked_at,service_id')
    .eq('club_id', clubId)
    .order('linked_at')
    .order('telegram_chat_id'));
  return groups.filter((group) => group.service_id !== null).map((group) => new Date(group.linked_at));
}

/** A range that leaves out the payments imported (241) from this moment on; without one nothing is left out. */
export type PaymentsRange = InstantRange & { importedBefore?: Date };

/**
 * The payments that count for the club in each of these ranges, summed by the
 * database in one read (`get_online_payment_totals`, 241), so a period of any
 * length is whole and its days add up to it. In the order of their first payment.
 */
export async function fetchOnlinePaymentTotals(db: OnlinePaymentsDb, clubId: string, ranges: readonly PaymentsRange[]): Promise<PaymentTotalsRow[]> {
  if (ranges.length === 0) return [];
  const { data, error } = await db.rpc('get_online_payment_totals', {
    p_club_id: clubId,
    p_from: ranges.map(({ start }) => start.toISOString()),
    p_to: ranges.map(({ end }) => end.toISOString()),
    p_imported_before: ranges.map(({ importedBefore }) => importedBefore?.toISOString() ?? null),
  });
  if (error) throw error;
  return (data ?? []) as PaymentTotalsRow[];
}

/**
 * What decides where the club's days `from` to `to` end (239): their saved
 * counts, at most one per day, and when each day's cash entry was first saved,
 * with the time its QR amount covers (243).
 * Counts nobody saved end no day.
 */
export async function fetchPaymentDayCloses(db: OnlinePaymentsDb, clubId: string, from: string, to: string): Promise<PaymentDayCloses> {
  const [counts, saves] = await Promise.all([
    allRows<SavedPaymentCount>(() => db.from('payment_day_counts')
      .select('date,counted_from,counted_until')
      .eq('club_id', clubId)
      .not('saved_at', 'is', null)
      .gte('date', from)
      .lte('date', to)
      .order('date')),
    allRows<SavedDay>(() => db.from('daily_cash_entries')
      .select('date,created_at,qr_income,qr_kind,qr_counted_from,qr_counted_until,qr_services')
      .eq('club_id', clubId)
      .gte('date', from)
      .lte('date', to)
      .order('date')),
  ]);
  return { counts, saves };
}

/** The business date from which the club's Daily Cash has the QR field (243), or null while it is off. */
export async function fetchQrIncomeFrom(db: OnlinePaymentsDb, clubId: string): Promise<string | null> {
  const { data, error } = await db.from('clubs').select('qr_income_from').eq('id', clubId).maybeSingle();
  if (error) throw error;
  return (data as { qr_income_from: string | null } | null)?.qr_income_from ?? null;
}

/** Every count of the club's date, saved with an entry or not. */
export async function fetchRecordedPaymentCounts(db: OnlinePaymentsDb, clubId: string, date: string): Promise<RecordedCount[]> {
  const rows = await allRows<{ id: string; total: number | string; counted_at: string; saved_at: string | null }>(() => db.from('payment_day_counts')
    .select('id,total,counted_at,saved_at')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('id'));
  return rows.map((row) => ({ id: row.id, total: Number(row.total), countedAt: row.counted_at, saved: row.saved_at !== null }));
}

/** The group's club and the one bot whose payments count in it, or null while it has none (not linked, or waiting for its bot). */
export async function fetchPaymentGroupSource(db: OnlinePaymentsDb, chatId: number): Promise<{ clubId: string; source: string; serviceId: number } | null> {
  const { data, error } = await db.from('payment_groups').select('club_id,source,service_id').eq('telegram_chat_id', chatId).maybeSingle();
  if (error) throw error;
  const group = data as { club_id: string; source: string; service_id: number | null } | null;
  return group?.service_id ? { clubId: group.club_id, source: group.source, serviceId: Number(group.service_id) } : null;
}

/** The club and source a payment group is linked to, its bot known or still awaited, or null when it is not linked. */
export async function fetchLinkedPaymentGroup(db: OnlinePaymentsDb, chatId: number): Promise<{ clubId: string; source: string } | null> {
  const { data, error } = await db.from('payment_groups').select('club_id,source').eq('telegram_chat_id', chatId).maybeSingle();
  if (error) throw error;
  const group = data as { club_id: string; source: string } | null;
  return group && { clubId: group.club_id, source: group.source };
}

/** Whether any payment group is linked to the club, its bot known or still awaited. */
export async function fetchHasPaymentGroups(db: OnlinePaymentsDb, clubId: string): Promise<boolean> {
  const { data, error } = await db.from('payment_groups').select('telegram_chat_id').eq('club_id', clubId).order('telegram_chat_id').range(0, 0);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Whether the club has anything of the online payments: a linked group, only the payments of one it had (`history`), or neither. */
export type OnlinePaymentsUse = 'linked' | 'history' | 'none';

export async function fetchOnlinePaymentsUse(db: OnlinePaymentsDb, clubId: string): Promise<OnlinePaymentsUse> {
  if (await fetchHasPaymentGroups(db, clubId)) return 'linked';
  const { data, error } = await db.from('monitored_payments').select('id').eq('club_id', clubId).range(0, 0);
  if (error) throw error;
  return (data ?? []).length > 0 ? 'history' : 'none';
}

/** When the first payment ever counted for the club under this label was made, or null. */
export async function fetchFirstPaymentAt(db: OnlinePaymentsDb, clubId: string, source: string): Promise<string | null> {
  const { data, error } = await db.from('monitored_payments')
    .select('paid_at')
    .eq('club_id', clubId)
    .eq('source', source)
    .order('paid_at')
    .range(0, 0);
  if (error) throw error;
  return (data as Array<{ paid_at: string }> | null)?.[0]?.paid_at ?? null;
}

/** One payment that counts for the club, for showing only. */
export interface CountedPayment {
  paid_at: string;
  source: string;
  amount: number;
  payment_id: string;
}

/**
 * The payments `fetchOnlinePaymentTotals` adds up in this range, newest first.
 * With a signed-in user's client, row security gives them to the club's owners
 * only (`monitored_payments_owner_read`, 238).
 */
export async function fetchCountedPayments(db: OnlinePaymentsDb, clubId: string, range: InstantRange): Promise<CountedPayment[]> {
  const rows = await allRows<Omit<CountedPayment, 'amount'> & { amount: number | string }>(() => db.from('monitored_payments')
    .select('paid_at,source,amount,payment_id')
    .eq('club_id', clubId)
    .gte('paid_at', range.start.toISOString())
    .lt('paid_at', range.end.toISOString())
    .order('paid_at', { ascending: false })
    .order('id'));
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** The range's held payments of the groups linked to the club, or, with `clubId` null, of groups linked to none. */
export async function fetchHeldPayments(db: OnlinePaymentsDb, clubId: string | null, range: InstantRange): Promise<HeldPaymentsRow[]> {
  const { data, error } = await db.rpc('get_held_online_payments', {
    p_club_id: clubId, p_from: range.start.toISOString(), p_to: range.end.toISOString(),
  });
  if (error) throw error;
  return (data ?? []) as HeldPaymentsRow[];
}

/** The flagged messages of the club's groups (of groups without a club when `clubId` is null) in the range: by the message's own time, or by its arrival when it had none. */
export async function fetchPaymentFlags(db: OnlinePaymentsDb, clubId: string | null, range: InstantRange): Promise<PaymentFlagRow[]> {
  const flags = (column: 'paid_at' | 'received_at') => allRows<PaymentFlagRow>(() => {
    const query = db.from('payment_message_flags').select('paid_at,received_at');
    const ranged = (clubId === null ? query.is('club_id', null) : query.eq('club_id', clubId))
      .gte(column, range.start.toISOString())
      .lt(column, range.end.toISOString());
    return (column === 'paid_at' ? ranged : ranged.is('paid_at', null)).order(column).order('id');
  });
  const [timed, untimed] = await Promise.all([flags('paid_at'), flags('received_at')]);
  return [...timed, ...untimed];
}
