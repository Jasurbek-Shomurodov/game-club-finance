'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { consentLoginHref, decideConsent, loadConsent, type ConsentState } from '@/lib/mcp/consent';
import { createClient } from '@/lib/supabase/client';
import { AuthLayout } from '../../AuthLayout';
import { ConsentCard, ConsentSkeleton, type ConsentCardProps } from './ConsentCard';

function Consent() {
  const authorizationId = useSearchParams().get('authorization_id');
  const [state, setState] = useState<ConsentState>({ kind: 'loading' });
  const [busy, setBusy] = useState<ConsentCardProps['busy']>(null);

  const show = useCallback((next: ConsentState) => {
    setState(next);
    if (next.kind === 'return') window.location.assign(next.url);
    if (next.kind === 'signedOut') window.location.replace(consentLoginHref(authorizationId));
  }, [authorizationId]);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    setState({ kind: 'loading' });
    const next = await loadConsent(createClient(), authorizationId);
    if (isCurrent()) show(next);
  }, [authorizationId, show]);

  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load]);

  async function decide(decision: 'allow' | 'deny') {
    if (state.kind !== 'ask') return;
    setBusy(decision);
    show(await decideConsent(createClient(), state.request, decision));
    setBusy(null);
  }

  async function switchAccount() {
    setBusy('account');
    try {
      // This browser only: signing out everywhere would also disconnect the account's other apps.
      await createClient().auth.signOut({ scope: 'local' });
    } catch {
      // Even if the call fails, the login page asks for an account.
    } finally {
      window.location.replace(consentLoginHref(authorizationId));
    }
  }

  return (
    <ConsentCard
      state={state}
      busy={busy}
      onDecide={(decision) => void decide(decision)}
      onRetry={() => void load()}
      onOtherAccount={() => void switchAccount()}
    />
  );
}

/** Supabase's OAuth server sends the browser here when an AI app asks to connect to /api/mcp (docs/modules/mcp.md). */
export default function ConsentPage() {
  return (
    <AuthLayout>
      <Suspense fallback={<ConsentSkeleton />}>
        <Consent />
      </Suspense>
    </AuthLayout>
  );
}
