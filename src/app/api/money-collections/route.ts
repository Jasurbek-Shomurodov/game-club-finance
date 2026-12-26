import { after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { actorName } from '@/lib/telegram/actorName';
import { buildMoneyCollectedNotice, sendClubNotice } from '@/lib/telegram/entryChangeNotification';
import { lookupStoredCollection } from '@/lib/repositories/entryLookups';
import {
  COLLECTED_METHODS,
  isCollectedLine,
  isCollectedMethod,
  type CollectedLine,
  type CollectedMethod,
} from '@/lib/calculations/collectedMoney';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const ERRORS = {
  UNAUTHORIZED: 401,
  INVALID_REQUEST: 400,
  FORBIDDEN: 403,
  INSUFFICIENT_BALANCE: 409,
  SERVER_ERROR: 500,
} as const;

function errorResponse(code: keyof typeof ERRORS) {
  return Response.json({ code }, { status: ERRORS[code] });
}

/** Whole positive sums per line (a Game Club method, or `bar` for the bar's cash, 201); null when the body is malformed or takes nothing. */
function readAmounts(value: unknown): Partial<Record<CollectedLine, number>> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const amounts: Partial<Record<CollectedLine, number>> = {};
  for (const [method, amount] of Object.entries(value)) {
    if (!isCollectedLine(method) || typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) return null;
    if (amount > 0) amounts[method] = amount;
  }
  return Object.keys(amounts).length > 0 ? amounts : null;
}

/** One method of a one-tap collect: its own request id, so a repeat of that method is stored once. */
interface CollectPart {
  requestId: string;
  method: CollectedMethod;
  amount: number;
}

/** At most one part per method; null when the list is malformed or empty. */
function readParts(value: unknown): CollectPart[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > COLLECTED_METHODS.length) return null;
  const parts: CollectPart[] = [];
  for (const item of value) {
    const part = item as { requestId?: unknown; method?: unknown; amount?: unknown } | null;
    if (!part || typeof part !== 'object'
      || typeof part.requestId !== 'string' || !UUID.test(part.requestId)
      || !isCollectedMethod(part.method)
      || typeof part.amount !== 'number' || !Number.isInteger(part.amount) || part.amount <= 0) return null;
    parts.push({ requestId: part.requestId, method: part.method, amount: part.amount });
  }
  const distinct = (values: string[]) => new Set(values).size === values.length;
  if (!distinct(parts.map((part) => part.method)) || !distinct(parts.map((part) => part.requestId.toLowerCase()))) return null;
  return parts;
}

type CollectRpcError = { code?: string; hint?: string; message?: string };

/** Postgres unique_violation: `money_collections_request_method` when two taps save one request at once. */
const UNIQUE_VIOLATION = '23505';

/** What a stored request id collected for a method; null when it cannot be read. */
async function storedAmount(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clubId: string,
  part: CollectPart,
): Promise<number | null> {
  try {
    const { data, error } = await lookupStoredCollection(supabase, clubId, part.requestId, part.method);
    const amount = Number((data as { amount?: unknown } | null)?.amount);
    return !error && data && Number.isFinite(amount) ? amount : null;
  } catch {
    return null;
  }
}

/** The refusal code of a failed collect call. */
function refusalOf(error: CollectRpcError, context: { clubId: string; date: string }): Exclude<keyof typeof ERRORS, 'UNAUTHORIZED'> {
  if (error.code === '42501') return 'FORBIDDEN';
  if (error.hint === 'INSUFFICIENT_BALANCE') return 'INSUFFICIENT_BALANCE';
  if (error.code === '22007' || error.code === '23514') return 'INVALID_REQUEST';
  console.error('[money-collections] rpc failed', { ...context, code: error.code, error: error.message });
  return 'SERVER_ERROR';
}

/**
 * A collector takes money out of the admin's till (migration 169) and the
 * club group is told. The RPC runs as the signed-in user and decides access;
 * a retry of a saved request succeeds without a second notice.
 *
 * Two bodies:
 * - `{ clubId, requestId, date, amounts, comment? }`: one collect of several
 *   methods (the Collect money form), saved together or not at all: by hand, so it
 *   counts as the oldest days' money (`uncollectedByDay`). `bar`
 *   takes the bar's cash (201); the notice keeps it out of the Game Club sum.
 * - `{ clubId, date, parts: [{ requestId, method, amount }], comment? }`: the
 *   one-tap collect of an income entry, that day's own money, one
 *   `collect_day_money` call (249) per method in order, stopping at the first refusal. The reply names the methods
 *   stored (`saved`), those of them stored before (`alreadyStored`), what
 *   each saved method's request id holds (`stored`: the part for a new one,
 *   the earlier amount for a repeat) and the refusal (`failure`); one notice
 *   covers the methods newly stored.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return errorResponse('UNAUTHORIZED');

  const body = await request.json().catch(() => null) as {
    clubId?: unknown; requestId?: unknown; date?: unknown; amounts?: unknown; parts?: unknown; comment?: unknown;
  } | null;
  if (!body || typeof body.clubId !== 'string' || !UUID.test(body.clubId)
    || typeof body.date !== 'string' || !ISO_DATE.test(body.date)
    || (body.comment !== undefined && body.comment !== null && typeof body.comment !== 'string')) {
    return errorResponse('INVALID_REQUEST');
  }
  const { clubId, date } = body;
  const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;
  const notify = (amounts: Partial<Record<CollectedLine, number>>) => after(async () => sendClubNotice(
    clubId,
    buildMoneyCollectedNotice(date, amounts, await actorName(supabase, user), comment),
    { date, action: 'money_collected' },
  ));

  if (body.parts !== undefined) {
    const parts = readParts(body.parts);
    if (!parts || body.amounts !== undefined || body.requestId !== undefined) return errorResponse('INVALID_REQUEST');
    const saved: CollectedMethod[] = [];
    const alreadyStored: CollectedMethod[] = [];
    const stored: Partial<Record<CollectedMethod, number>> = {};
    let failure: { method: CollectedMethod; code: Exclude<keyof typeof ERRORS, 'UNAUTHORIZED'> } | null = null;
    for (const part of parts) {
      const { data, error } = await supabase.rpc('collect_day_money', {
        p_club_id: clubId,
        p_request_id: part.requestId,
        p_date: date,
        p_amounts: { [part.method]: part.amount },
        p_comment: comment,
      });
      // A unique violation is the same request saved by a concurrent tap: already stored.
      if (error && error.code !== UNIQUE_VIOLATION) {
        failure = { method: part.method, code: refusalOf(error, { clubId, date }) };
        break;
      }
      saved.push(part.method);
      if (data && !error) {
        stored[part.method] = part.amount;
      } else {
        // An id already stored: no new money moved and the group already heard of it. Say what it holds.
        alreadyStored.push(part.method);
        stored[part.method] = await storedAmount(supabase, clubId, part) ?? part.amount;
      }
    }
    const added = parts.filter((part) => saved.includes(part.method) && !alreadyStored.includes(part.method));
    if (added.length > 0) notify(Object.fromEntries(added.map((part) => [part.method, part.amount])));
    const status = failure && saved.length === 0 ? ERRORS[failure.code] : added.length > 0 ? 201 : 200;
    return Response.json({ saved, alreadyStored, stored, failure, ...(failure ? { code: failure.code } : {}) }, { status });
  }

  const amounts = readAmounts(body.amounts);
  if (typeof body.requestId !== 'string' || !UUID.test(body.requestId) || !amounts) return errorResponse('INVALID_REQUEST');

  const { data: saved, error } = await supabase.rpc('collect_money', {
    p_club_id: clubId,
    p_request_id: body.requestId,
    p_date: date,
    p_amounts: amounts,
    p_comment: comment,
  });
  if (error) return errorResponse(refusalOf(error, { clubId, date }));

  if (saved) notify(amounts);
  return Response.json({ saved: Boolean(saved) }, { status: saved ? 201 : 200 });
}
