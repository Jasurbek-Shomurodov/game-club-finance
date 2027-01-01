import { after } from 'next/server';
import { browserName } from '@/lib/clientErrors';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { isReportablePage, tellOwnersPageFailed } from '@/lib/telegram/paymentsBot/pageFailures';
import type { UserRole } from '@/types';

export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Every send is done well before maxDuration, so the function is not stopped with the day's message claimed and not sent. */
const DELIVERY_BUDGET_MS = 20_000;

/**
 * A page, or a part of it, failed in the browser of a member of the club: its
 * owners who asked for it are told in Telegram (SHELL-R69), after the response.
 * The body says only where; who it was, their role and the browser are read here.
 */
export async function POST(request: Request) {
  const at = new Date();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ failure: 'unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null) as { clubId?: unknown; page?: unknown; part?: unknown } | null;
  if (!body || typeof body.clubId !== 'string' || !UUID.test(body.clubId) || !isReportablePage(body.page) || typeof body.part !== 'boolean') {
    return Response.json({ failure: 'invalid' }, { status: 400 });
  }
  const { clubId, page, part } = body as { clubId: string; page: string; part: boolean };

  const { data: membership, error } = await supabase
    .from('club_memberships')
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) {
    console.error('[page-failures] membership lookup failed', { clubId, error: error.message });
    return Response.json({ failure: 'failed' }, { status: 500 });
  }
  if (!membership) return Response.json({ failure: 'forbidden' }, { status: 403 });

  const failure = { clubId, page, part, user, role: membership.role as UserRole, browser: browserName(request.headers.get('user-agent') ?? ''), at };
  after(async () => {
    try {
      await tellOwnersPageFailed(createServiceClient(), failure, at.getTime() + DELIVERY_BUDGET_MS);
    } catch (deliveryError) {
      console.error('[page-failures] delivery not started', {
        clubId, error: deliveryError instanceof Error ? deliveryError.message : String(deliveryError),
      });
    }
  });
  return Response.json({ queued: true });
}
