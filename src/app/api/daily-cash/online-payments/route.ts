import { after } from 'next/server';
import { addPaymentTotals } from '@/lib/calculations/onlinePayments';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { lookupDailyCashEntryCount } from '@/lib/repositories/entryLookups';
import { fetchHasPaymentGroups, fetchQrIncomeFrom, fetchRecordedPaymentCounts } from '@/lib/repositories/onlinePayments';
import { canSeeDailyCashMonth, canSeeDailyOnlinePayments } from '@/lib/permissions';
import { onlinePartInEntry, type CountAnswer } from '@/lib/onlinePaymentsCount';
import { fetchIsDateCollected } from '@/lib/supabase/dailyCashCollections';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { sendWaitingPaymentDayMessages } from '@/lib/telegram/paymentDayDelivery';
import { canEditEntryForRole } from '@/lib/time/editWindow';
import { countOnlinePayments, loadOnlinePaymentsDay, loadOnlinePaymentsMonth, notCounted, serviceTotals } from '@/lib/usecases/onlinePayments';
import { isoDateParam, monthRange, serverTodayIso } from '@/lib/utils';
import type { UserRole } from '@/types';

export const maxDuration = 60;
/** Every send ends well before the function may be stopped. */
const DELIVERY_BUDGET_MS = 45_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Never kept by a browser or a proxy: the figures change with every payment and every save. */
const answer = (body: object, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

interface Admitted {
  userId: string;
  clubId: string;
  date: string;
  role: UserRole;
  featureAccess: unknown;
}

/**
 * Whether the caller may see the club's online payments, or the refusal: a
 * member of the club who may write Daily Cash. The payments are read with the
 * service client, so nothing is read before this.
 */
async function admit(given: { clubId?: unknown; date?: unknown } | null): Promise<Admitted | Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return answer({ failure: 'unauthorized' }, 401);

  const clubId = given?.clubId;
  const date = typeof given?.date === 'string' ? isoDateParam(given.date) : null;
  if (typeof clubId !== 'string' || !UUID.test(clubId) || date === null) return answer({ failure: 'invalid' }, 400);

  const { data: membership, error: membershipError } = await supabase
    .from('club_memberships')
    .select('role, feature_access')
    .eq('club_id', clubId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (membershipError) {
    console.error('[daily-cash/online-payments] membership lookup failed', { clubId, error: membershipError.message });
    return answer({ failure: 'failed' }, 500);
  }
  const role = membership?.role as UserRole | undefined;
  if (!membership || !role || !canSeeDailyOnlinePayments(role, membership.feature_access)) return answer({ failure: 'forbidden' }, 403);
  return { userId: user.id, clubId, date, role, featureAccess: membership.feature_access };
}

/** The club's own today at this moment, by which a later date is refused. */
async function clubClock(clubId: string) {
  const service = createServiceClient();
  const now = new Date();
  const startHour = await fetchClubBusinessDayStartHour(service, clubId);
  return { service, now, startHour, today: serverTodayIso(now, startHour) };
}

function failed({ clubId, date }: Admitted, what: string, error: unknown): Response {
  console.error(`[daily-cash/online-payments] ${what} failed`, {
    clubId, date, error: error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message ?? String(error),
  });
  return answer({ failure: 'failed' }, 500);
}

/**
 * The day's online payments to look at (docs/plans/daily-cash-online-payments.md),
 * or with `view=month` the days of its month up to the club's current payment
 * day, for who sees the month on Daily Cash. Totals only. A closed, collected or old day is answered
 * too. It only reads: no count is kept and nobody is told.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const admitted = await admit({ clubId: params.get('clubId'), date: params.get('date') });
  if (admitted instanceof Response) return admitted;
  const { clubId, date, role, featureAccess } = admitted;
  const view = params.get('view');
  if (view !== null && view !== 'month') return answer({ failure: 'invalid' }, 400);
  if (view === 'month' && !canSeeDailyCashMonth(role, featureAccess)) return answer({ failure: 'forbidden' }, 403);

  try {
    const { service, now, startHour, today } = await clubClock(clubId);
    if (date > today) return answer({ failure: 'invalid' }, 400);
    if (view === null) return answer(await loadOnlinePaymentsDay(service, clubId, { date, startHour, now }));
    return answer(await loadOnlinePaymentsMonth(service, clubId, { range: monthRange(date.slice(0, 7)), startHour, now }));
  } catch (error) {
    return failed(admitted, 'read', error);
  }
}

/**
 * Counts a day's online payments up to now, for the Terminal field on Daily
 * Cash (docs/plans/click-payments-bot.md, slice 2). The answer has totals per
 * service and no payment. A day nobody may save any more is not counted (409): one
 * whose money was collected, and an admin's entry past its edit window. Neither
 * is one while the day before it has to be closed or counted first (409, with
 * that date): it would begin elsewhere than the day the card shows. Nor is a day
 * with the QR field (409): its payments are counted there, never into Terminal.
 *
 * The count is kept (`record_payment_day_count`, 239), and the club's group is
 * told after the answer; it ends the day only when an entry is saved with it.
 * With no linked group (also when the club had one), nothing to count or a read
 * that failed, nothing is kept.
 */
export async function POST(request: Request) {
  const admitted = await admit(await request.json().catch(() => null));
  if (admitted instanceof Response) return admitted;
  const { userId, clubId, date, role } = admitted;

  try {
    const { service, now, startHour, today } = await clubClock(clubId);
    if (date > today) return answer({ failure: 'invalid' }, 400);
    const [hasGroups, { data: entry, error: entryError }, collected, qrIncomeFrom] = await Promise.all([
      fetchHasPaymentGroups(service, clubId),
      lookupDailyCashEntryCount(service, clubId, date),
      fetchIsDateCollected(service, clubId, date),
      fetchQrIncomeFrom(service, clubId),
    ]);
    if (!hasGroups) return answer({ status: 'no_group', flags: 0, unapproved: [] } satisfies CountAnswer);
    if (entryError) throw entryError;
    if (collected || (entry && !canEditEntryForRole(role, entry.created_at as string, now))) {
      return answer({ failure: 'locked' }, 409);
    }
    if (entry ? entry.qr_kind : qrIncomeFrom && date >= qrIncomeFrom) return answer({ failure: 'qr_field' }, 409);
    const inEntry = onlinePartInEntry(
      entry && { terminal: Number(entry.terminal_income ?? 0), countId: entry.payment_count_id as string | null, savedAt: (entry.updated_at ?? entry.created_at) as string },
      entry ? await fetchRecordedPaymentCounts(service, clubId, date) : [],
    );
    const day = await countOnlinePayments(service, clubId, { date, startHour, now });
    if (!day) return answer({ failure: 'invalid' }, 400);
    if ('why' in day) return answer({ failure: day.why === 'open' ? 'day_before_open' : 'day_before_unclear', date: day.dayBefore }, 409);

    const { payments, from, until } = day;
    const services = serviceTotals(payments);
    const { total } = addPaymentTotals(services);
    const left = notCounted(payments);
    const wholeTotal = Math.round(total);
    if (wholeTotal <= 0) {
      return answer({ status: services.length === 0 ? 'no_group' : 'no_payments', ...left } satisfies CountAnswer);
    }

    const { data: id, error } = await service.rpc('record_payment_day_count', {
      p_club_id: clubId, p_date: date, p_counted_from: from.toISOString(), p_counted_until: until.toISOString(), p_services: services, p_total: total, p_counted_by: userId,
    });
    if (error) throw error;
    after(() => sendWaitingPaymentDayMessages(clubId, Date.now() + DELIVERY_BUDGET_MS));
    return answer({
      status: 'counted', id: id as string, total: wholeTotal, services, countedFrom: from.toISOString(), countedUntil: until.toISOString(),
      inEntry, ...left,
    } satisfies CountAnswer);
  } catch (error) {
    return failed(admitted, 'count', error);
  }
}
