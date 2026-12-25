import { after } from 'next/server';
import { addPaymentTotals } from '@/lib/calculations/onlinePayments';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { lookupDailyCashEntryCount } from '@/lib/repositories/entryLookups';
import { fetchRecordedPaymentCounts } from '@/lib/repositories/onlinePayments';
import { canAccessFeature } from '@/lib/permissions';
import { onlinePartInEntry, type CountAnswer, type NotCounted } from '@/lib/onlinePaymentsCount';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { sendWaitingPaymentDayMessages } from '@/lib/telegram/paymentDayDelivery';
import { canEditEntryForRole } from '@/lib/time/editWindow';
import { countOnlinePayments, serviceTotals } from '@/lib/usecases/onlinePayments';
import { isoDateParam, serverTodayIso } from '@/lib/utils';
import type { UserRole } from '@/types';

export const maxDuration = 60;
/** Every send ends well before the function may be stopped. */
const DELIVERY_BUDGET_MS = 45_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Counts a day's online payments up to now, for the Terminal field on Daily
 * Cash (docs/plans/click-payments-bot.md, slice 2). The payments are read with
 * the service client, so only after the caller proved to be a member of the
 * club who may write Daily Cash; the answer has totals per service and no
 * payment. A day nobody may save any more is not counted either (409): one
 * whose money was collected, and an admin's entry past its edit window.
 *
 * The count is kept (`record_payment_day_count`, 239), and the club's group is
 * told after the answer; it ends the day only when an entry is saved with it.
 * With no linked group, nothing to count or a read that failed, nothing is kept.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ failure: 'unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null) as { clubId?: unknown; date?: unknown } | null;
  const date = typeof body?.date === 'string' ? isoDateParam(body.date) : null;
  if (!body || typeof body.clubId !== 'string' || !UUID.test(body.clubId) || date === null) {
    return Response.json({ failure: 'invalid' }, { status: 400 });
  }
  const { clubId } = body as { clubId: string };

  const { data: membership, error: membershipError } = await supabase
    .from('club_memberships')
    .select('role, feature_access')
    .eq('club_id', clubId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (membershipError) {
    console.error('[daily-cash/online-payments] membership lookup failed', { clubId, error: membershipError.message });
    return Response.json({ failure: 'failed' }, { status: 500 });
  }
  const role = membership?.role as UserRole | undefined;
  // Only owners and admins write an entry (014), whatever pages a viewer was given.
  if (!membership || (role !== 'owner' && role !== 'admin') || !canAccessFeature(role, membership.feature_access, 'daily_cash')) {
    return Response.json({ failure: 'forbidden' }, { status: 403 });
  }

  try {
    const service = createServiceClient();
    const now = new Date();
    const startHour = await fetchClubBusinessDayStartHour(service, clubId);
    if (date > serverTodayIso(now, startHour)) return Response.json({ failure: 'invalid' }, { status: 400 });
    const [{ data: entry, error: entryError }, collected] = await Promise.all([
      lookupDailyCashEntryCount(service, clubId, date),
      fetchIsDateCollected(service, clubId, date),
    ]);
    if (entryError) throw entryError;
    if (collected || (entry && !canEditEntryForRole(role, entry.created_at as string, now))) {
      return Response.json({ failure: 'locked' }, { status: 409 });
    }
    const inEntry = onlinePartInEntry(
      entry && { terminal: Number(entry.terminal_income ?? 0), countId: entry.payment_count_id as string | null, savedAt: (entry.updated_at ?? entry.created_at) as string },
      entry ? await fetchRecordedPaymentCounts(service, clubId, date) : [],
    );
    const day = await countOnlinePayments(service, clubId, { date, startHour, now });
    if (!day) return Response.json({ failure: 'invalid' }, { status: 400 });

    const { payments, from, until } = day;
    const services = serviceTotals(payments);
    const { total } = addPaymentTotals(services);
    const notCounted: NotCounted = {
      flags: payments.flags[0],
      unapproved: payments.unapproved.map(({ name, totals: [{ count, total: held }] }) => ({ name, count, total: held })).filter(({ count }) => count > 0),
    };
    const wholeTotal = Math.round(total);
    if (wholeTotal <= 0) {
      return Response.json({ status: services.length === 0 ? 'no_group' : 'no_payments', ...notCounted } satisfies CountAnswer);
    }

    const { data: id, error } = await service.rpc('record_payment_day_count', {
      p_club_id: clubId, p_date: date, p_counted_from: from.toISOString(), p_counted_until: until.toISOString(), p_services: services, p_total: total, p_counted_by: user.id,
    });
    if (error) throw error;
    after(() => sendWaitingPaymentDayMessages(clubId, Date.now() + DELIVERY_BUDGET_MS));
    return Response.json({
      status: 'counted', id: id as string, total: wholeTotal, services, countedFrom: from.toISOString(), countedUntil: until.toISOString(),
      inEntry, ...notCounted,
    } satisfies CountAnswer);
  } catch (error) {
    console.error('[daily-cash/online-payments] count failed', {
      clubId, date, error: error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message ?? String(error),
    });
    return Response.json({ failure: 'failed' }, { status: 500 });
  }
}
