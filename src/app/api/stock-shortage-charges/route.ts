import { after } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { SalaryEntry } from '@/lib/calculations/salaries';
import {
  SHORTAGE_CHARGE_MAX_COMMENT as MAX_COMMENT,
  SHORTAGE_CHARGE_MAX_LINES as MAX_LINES,
  SHORTAGE_CHARGE_MAX_PEOPLE as MAX_SHARES,
  outstandingDebtSplit,
} from '@/lib/calculations/shortageCharges';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { DEBT_ENTRY_COLUMNS, DEBT_ENTRY_FILTER, shortageChargeErrorCode, type ShortageChargeErrorCode } from '@/lib/supabase/shortageCharges';
import { createClient } from '@/lib/supabase/server';
import { actorName } from '@/lib/telegram/actorName';
import { branchLabel } from '@/lib/telegram/branchLabel';
import { staffChatId, targetChatId } from '@/lib/telegram/clubChat';
import { isIsoDate, sendTelegramMessage } from '@/lib/telegram/sendDailyFinanceReport';
import { buildShortageChargeNotice } from '@/lib/telegram/shortageChargeNotification';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

type Line = { date: string; product_id: string; units: number };
type Share = { employee_id: string; amount: number };
type ChargeRow = { charge_id: string; employee_id: string; salary_entry_id: string; amount: number | string; created: boolean };

const STATUS: Record<ShortageChargeErrorCode, number> = {
  forbidden: 403,
  invalid: 400,
  migration_required: 503,
  request_conflict: 409,
  employee_not_found: 404,
  not_a_shortage: 422,
  overcharged: 422,
  shares_too_large: 422,
  share_too_small: 422,
  employee_not_active: 422,
  failed: 500,
};

/** Validates the body into the RPC's arguments, or null. */
function parseBody(body: Record<string, unknown> | null) {
  if (!body || !isId(body.clubId) || !isId(body.requestId)) return null;
  if (body.basis !== 'sale' && body.basis !== 'cost') return null;
  const comment = body.comment ?? '';
  if (typeof comment !== 'string' || comment.trim().length > MAX_COMMENT) return null;
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > MAX_LINES) return null;
  if (!Array.isArray(body.shares) || body.shares.length < 1 || body.shares.length > MAX_SHARES) return null;
  const lines: Line[] = [];
  const rows = new Set<string>();
  for (const item of body.lines as Array<Record<string, unknown> | null>) {
    const units = Number(item?.units);
    if (!item || typeof item.date !== 'string' || !isIsoDate(item.date) || !isId(item.productId)
      || !Number.isFinite(units) || units <= 0) return null;
    const key = `${item.date}:${item.productId}`;
    if (rows.has(key)) return null;
    rows.add(key);
    lines.push({ date: item.date, product_id: item.productId, units });
  }
  const shares: Share[] = [];
  const people = new Set<string>();
  for (const item of body.shares as Array<Record<string, unknown> | null>) {
    const amount = Number(item?.amount);
    if (!item || !isId(item.employeeId) || !Number.isInteger(amount) || amount <= 0 || people.has(item.employeeId)) return null;
    people.add(item.employeeId);
    shares.push({ employee_id: item.employeeId, amount });
  }
  const basis: 'sale' | 'cost' = body.basis;
  return { clubId: body.clubId, requestId: body.requestId, basis, comment: comment.trim(), lines, shares };
}

/**
 * Charges bar shortages to employees as a debt (migration 215,
 * docs/plans/shortage-charged-to-employee.md). Owners only, checked here and
 * again by `charge_stock_shortage`, which writes every charge, its lines and
 * the salary entries in one transaction. A retry with the same request id
 * returns the first save and announces nothing.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ failure: 'unauthorized' }, { status: 401 });

  const input = parseBody(await request.json().catch(() => null) as Record<string, unknown> | null);
  if (!input) return Response.json({ failure: 'invalid' }, { status: 400 });

  const { data: membership } = await supabase
    .from('club_memberships')
    .select('role')
    .eq('club_id', input.clubId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (membership?.role !== 'owner') return Response.json({ failure: 'forbidden' }, { status: 403 });

  const { data, error } = await supabase.rpc('charge_stock_shortage', {
    p_club_id: input.clubId,
    p_request_id: input.requestId,
    p_basis: input.basis,
    p_lines: input.lines,
    p_shares: input.shares,
    p_comment: input.comment,
  });
  if (error) {
    const failure = shortageChargeErrorCode(error);
    if (failure === 'failed') console.error('[stock-shortage-charges] charge failed', { clubId: input.clubId, error: error.message });
    return Response.json({ failure }, { status: STATUS[failure] });
  }

  const charges = ((data ?? []) as ChargeRow[]).map((row) => ({
    chargeId: row.charge_id,
    employeeId: row.employee_id,
    salaryEntryId: row.salary_entry_id,
    amount: Number(row.amount) || 0,
    created: row.created === true,
  }));
  const created = charges.filter((charge) => charge.created);

  // Best-effort, after the response: Telegram never fails or delays the save.
  if (created.length > 0) {
    after(() => announce(supabase, user, input.clubId, input.basis, input.comment, created));
  }
  return Response.json({ charges, created: created.length > 0 });
}

/** One notice per person charged, to the staff group (with the branch) or else the club group. */
async function announce(
  supabase: SupabaseClient, user: User, clubId: string, basis: 'sale' | 'cost', comment: string,
  charges: Array<{ chargeId: string; employeeId: string; salaryEntryId: string; amount: number }>,
) {
  const staff = staffChatId(clubId);
  const chatId = staff ?? targetChatId(clubId);
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!chatId || !botToken) return;
  const [by, branch] = await Promise.all([actorName(supabase, user), staff ? branchLabel(clubId, '[telegram/shortage-charge]') : null]);
  for (const charge of charges) {
    try {
      const [{ data: employee }, lines, debts] = await Promise.all([
        supabase.from('salary_employees').select('name').eq('club_id', clubId).eq('id', charge.employeeId).maybeSingle(),
        fetchAllRows<{ stock_date: string; product_id: string; units: number | string }>(() => supabase
          .from('stock_shortage_charge_lines').select('stock_date,product_id,units')
          .eq('club_id', clubId).eq('charge_id', charge.chargeId).order('stock_date').order('product_id')),
        fetchAllRows<SalaryEntry>(() => supabase
          .from('salary_entries').select(DEBT_ENTRY_COLUMNS)
          .eq('club_id', clubId).eq('employee_id', charge.employeeId).is('deleted_at', null)
          .or(DEBT_ENTRY_FILTER).order('id')),
      ]);
      const chargeLines = lines.data ?? [];
      const dates = chargeLines.map((line) => String(line.stock_date).slice(0, 10)).sort();
      // Shortages only: the staff group must not learn about anyone's loans.
      const owesForShortages = outstandingDebtSplit(debts.data ?? [], '9999-12-31')[charge.employeeId]?.shortages ?? charge.amount;
      const telegram = await sendTelegramMessage({
        botToken,
        chatId,
        text: buildShortageChargeNotice({
          employee: employee?.name ?? '—',
          branch,
          amount: charge.amount,
          basis,
          units: Math.round(chargeLines.reduce((sum, line) => sum + (Number(line.units) || 0), 0) * 1000) / 1000,
          products: new Set(chargeLines.map((line) => line.product_id)).size,
          from: dates[0] ?? '',
          to: dates[dates.length - 1] ?? '',
          owesForShortages,
          by,
          comment,
        }),
      });
      // Deleting the charge's salary entry replies to this message (/api/salaries).
      const { error } = await supabase.rpc('set_salary_record_telegram_message', {
        p_club_id: clubId, p_kind: 'entry', p_id: charge.salaryEntryId,
        p_chat_id: String(telegram.result.chat.id), p_message_id: telegram.result.message_id,
      });
      if (error) console.error('[telegram/shortage-charge] message coordinates were not saved', { clubId, error: error.message });
    } catch (error) {
      console.error('[telegram/shortage-charge] notice failed', { clubId, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
