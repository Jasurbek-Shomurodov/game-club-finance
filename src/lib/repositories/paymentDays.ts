import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentTotals } from '@/lib/calculations/onlinePayments';
import type { QrKind } from '@/lib/calculations/qrMoney';
import { fetchAllRows, type PagedQuery } from '@/lib/supabase/pagination';

/**
 * The club group's messages about a day's online payments (migration 240):
 * waiting, being sent, and what became of the sent ones. Only the service role
 * reads the table. Nothing here writes: rows are added by the database and
 * settled by `telegram/paymentDayDelivery.ts`. A failed read throws.
 */
export type PaymentDaysDb = Pick<SupabaseClient, 'from'>;

/** One service's payments of a day, as the counts and the messages store them. */
export interface ServiceTotals extends PaymentTotals {
  name: string;
}

export interface PaymentDayMessageRow {
  id: number;
  club_id: string;
  /** The business date. */
  date: string;
  kind: 'count' | 'save' | 'edit' | 'late';
  /** The count's totals; null for a row whose totals are read when it is sent. */
  services: ServiceTotals[] | null;
  /** The time `services` cover. */
  counted_from: string | null;
  counted_until: string | null;
  /** The saved Terminal amount (save, edit). */
  terminal: number | string | null;
  /** The day's QR amount at this save, null while it is not counted; and `auto` where the app counts it (243). Absent before that. */
  qr_income?: number | string | null;
  qr_kind?: QrKind | null;
  created_at: string;
  settled_at: string | null;
  outcome: 'sent' | 'failed' | 'silent' | 'expired' | null;
  /** From this row on, `services` is what the group is taken to know of the day. */
  baseline: boolean;
}

/** Every row of the club's days `from` to `to`, oldest first. */
export async function fetchPaymentDayMessages(db: PaymentDaysDb, clubId: string, from: string, to: string): Promise<PaymentDayMessageRow[]> {
  const { data, error } = await fetchAllRows<PaymentDayMessageRow>(() => db.from('payment_day_messages')
    .select('id,club_id,date,kind,services,counted_from,counted_until,terminal,qr_income,qr_kind,created_at,settled_at,outcome,baseline')
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .order('id') as unknown as PagedQuery<PaymentDayMessageRow>);
  if (error) throw error;
  return data ?? [];
}
