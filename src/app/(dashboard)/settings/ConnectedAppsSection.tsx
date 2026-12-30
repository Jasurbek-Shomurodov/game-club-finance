'use client';

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useConfirm, useToast } from '@/components/PresentationFoundation';
import { useClub } from '@/components/layout/DashboardShell';
import { canRecordPurchases } from '@/lib/mcp/clubs';
import { canAccessFeature } from '@/lib/permissions';
import { createClient } from '@/lib/supabase/client';
import { disconnectApp, fetchConnectedApps, setAppPurchases, type ConnectedApp, type ConnectedAppsResult } from '@/lib/supabase/connectedApps';
import { useClubQuery } from '@/lib/useClubQuery';
import { ConnectedAppsCard } from './ConnectedAppsCard';

/** Settings → Connected apps, for whoever may connect one: a member with the AI assistant in any club, as /oauth/consent asks. */
export function ConnectedAppsSection() {
  const { memberships } = useClub();
  // An app reaches only the clubs with the assistant, so it can record only where the person has both.
  const reached = memberships.filter(({ role, featureAccess }) => canAccessFeature(role, featureAccess, 'assistant'));
  return reached.length > 0 ? <ConnectedApps canAllowPurchases={reached.some(canRecordPurchases)} /> : null;
}

function ConnectedApps({ canAllowPurchases }: { canAllowPurchases: boolean }) {
  const t = useTranslations('settings.connectedApps');
  const { confirm, confirmDialog } = useConfirm();
  const { showToast, toastElement } = useToast();
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  /** Apps disconnected here. They stay off the list even when it cannot be read again or still names them. */
  const [ended, setEnded] = useState<ConnectedApp[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(() => fetchConnectedApps(createClient()), []);
  const query = useClubQuery<ConnectedAppsResult | null>(load, null);
  // Connected again since, an app has a new date and is listed.
  const apps = (query.data?.apps ?? []).filter((app) => !ended.some(({ id, connectedAt }) => id === app.id && connectedAt === app.connectedAt));
  const status = query.data ? (query.data.available ? 'ready' : 'unavailable') : query.error ? 'error' : 'loading';
  // The server renders only the skeleton, so the address is always this browser's.
  const address = typeof window === 'undefined' ? '' : `${window.location.origin}/api/mcp`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('copied'));
    } catch {
      // Clipboard blocked: the address stays on screen to select by hand.
    }
  }

  async function disconnect(app: ConnectedApp) {
    const confirmed = await confirm({
      title: t('disconnectTitle', { name: app.name || t('unnamed') }),
      description: t('disconnectDescription'),
      confirmLabel: t('disconnect'),
      tone: 'danger',
    });
    if (!confirmed) return;
    setDisconnecting(app.id);
    setError('');
    try {
      await disconnectApp(createClient(), app.id);
    } catch (disconnectError) {
      console.error('Failed to disconnect an app', disconnectError);
      setError(t('saveError'));
      return;
    } finally {
      setDisconnecting(null);
    }
    setEnded((current) => [...current, app]);
    showToast(t('disconnected'));
    void query.reload({ silent: true });
  }

  async function switchPurchases(app: ConnectedApp, allowed: boolean) {
    if (allowed && !await confirm({
      title: t('purchasesTitle', { name: app.name || t('unnamed') }),
      description: t('purchasesDescription'),
      confirmLabel: t('purchasesConfirm'),
      tone: 'primary',
    })) return;
    setSwitching(app.id);
    setError('');
    try {
      await setAppPurchases(createClient(), app.id, allowed);
    } catch (switchError) {
      console.error('Failed to change what an app can record', switchError);
      setError(t('purchasesSaveError'));
      return;
    } finally {
      setSwitching(null);
    }
    // The saved state is known: reading the list again could only fail to say it.
    query.setData((current) => current && { ...current, apps: current.apps.map((item) => (item.id === app.id ? { ...item, purchases: allowed } : item)) });
    showToast(t(allowed ? 'purchasesOn' : 'purchasesOff'));
  }

  return (
    <>
      <ConnectedAppsCard
        address={address}
        status={status}
        apps={apps}
        disconnecting={disconnecting}
        canAllowPurchases={canAllowPurchases}
        switching={switching}
        error={error}
        onCopy={(text) => void copy(text)}
        onDisconnect={(app) => void disconnect(app)}
        onSwitchPurchases={(app, allowed) => void switchPurchases(app, allowed)}
        onRetry={() => void query.reload()}
      />
      {confirmDialog}
      {toastElement}
    </>
  );
}
