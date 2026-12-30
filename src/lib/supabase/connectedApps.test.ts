import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { disconnectAllApps, disconnectApp, fetchConnectedApps, setAppPurchases } from './connectedApps';

const oauth = { listGrants: vi.fn(), revokeGrant: vi.fn() };
const rpc = vi.fn();
const access = vi.fn();
const supabase = { auth: { oauth }, rpc, from: () => ({ select: access }) } as unknown as SupabaseClient;
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  access.mockReset().mockResolvedValue({ data: [], error: null });
});
const grant = (id: string, name: string | null, at: string) => ({ client: { id, name, uri: '', logo_uri: '' }, scopes: ['email'], granted_at: at });

describe('fetchConnectedApps', () => {
  it('lists the connected apps, newest first', async () => {
    oauth.listGrants.mockResolvedValueOnce({ data: [grant('a', 'Claude', '2026-12-28T10:00:00Z'), grant('b', null, '2026-12-29T10:00:00Z')], error: null });
    expect(await fetchConnectedApps(supabase)).toEqual({ available: true, apps: [
      { id: 'b', name: '', connectedAt: '2026-12-29T10:00:00Z', purchases: false }, { id: 'a', name: 'Claude', connectedAt: '2026-12-28T10:00:00Z', purchases: false },
    ] });
  });

  it('says which can record purchases: turned on since the app was connected, not before', async () => {
    oauth.listGrants.mockResolvedValue({ data: [grant('a', 'A', '2026-12-28T10:00:00.5Z'), grant('b', 'B', '2026-12-28T10:00:00Z'), grant('c', 'C', '2026-12-28T10:00:00Z')], error: null });
    access.mockResolvedValueOnce({ data: [{ client_id: 'a', allowed_at: '2026-12-28T15:00:00.500001+05:00' }, { client_id: 'b', allowed_at: '2026-12-28T09:59:59+00:00' }], error: null });
    const purchases = async () => Object.fromEntries((await fetchConnectedApps(supabase)).apps.map((app) => [app.id, app.purchases]));
    expect(await purchases()).toEqual({ a: true, b: false, c: false });
    // Not known: a database without the switch, and a failed read, which is logged. The apps are listed all the same.
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    access.mockResolvedValueOnce({ data: null, error: { code: 'PGRST205', message: 'no table' } });
    expect(await purchases()).toEqual({ a: null, b: null, c: null });
    expect(log).not.toHaveBeenCalled();
    access.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
    expect(await purchases()).toEqual({ a: null, b: null, c: null });
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('is unavailable while the OAuth server is off, and throws a real failure', async () => {
    for (const status of [400, 404, 422]) {
      oauth.listGrants.mockResolvedValueOnce({ data: null, error: { status } });
      expect(await fetchConnectedApps(supabase)).toEqual({ available: false, apps: [] });
    }
    for (const status of [undefined, 0, 401, 429, 500]) {
      oauth.listGrants.mockResolvedValueOnce({ data: null, error: { status } });
      await expect(fetchConnectedApps(supabase)).rejects.toEqual({ status });
    }
  });
});

describe('setAppPurchases', () => {
  it('turns recording on or off for that app and reports a failure', async () => {
    for (const allowed of [true, false]) {
      await setAppPurchases(supabase, 'a', allowed);
      expect(rpc).toHaveBeenLastCalledWith('set_agent_purchase_access', { p_client_id: 'a', p_allowed: allowed });
    }
    rpc.mockResolvedValueOnce({ error: { code: '22023' } });
    await expect(setAppPurchases(supabase, 'a', true)).rejects.toEqual({ code: '22023' });
  });
});

describe('disconnectApp', () => {
  it('revokes that app alone, with its recording, and reports a failure', async () => {
    oauth.revokeGrant.mockResolvedValueOnce({ data: {}, error: null });
    await disconnectApp(supabase, 'a');
    expect(oauth.revokeGrant).toHaveBeenCalledWith({ clientId: 'a' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('set_agent_purchase_access', { p_client_id: 'a', p_allowed: false });
    oauth.revokeGrant.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    await expect(disconnectApp(supabase, 'a')).rejects.toEqual({ status: 500 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('is done once the app is revoked, whether or not its row could be removed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const failure of [Promise.resolve({ error: { code: 'PGRST202' } }), Promise.reject(new Error('offline'))]) {
      oauth.revokeGrant.mockResolvedValueOnce({ data: {}, error: null });
      rpc.mockReturnValueOnce(failure);
      await disconnectApp(supabase, 'a');
    }
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

describe('disconnectAllApps', () => {
  it('asks the database to end every app of this person and reports a failure', async () => {
    rpc.mockResolvedValueOnce({ error: null });
    await disconnectAllApps(supabase);
    expect(rpc).toHaveBeenCalledWith('disconnect_my_agents');
    rpc.mockResolvedValueOnce({ error: { code: 'PGRST202' } });
    await expect(disconnectAllApps(supabase)).rejects.toEqual({ code: 'PGRST202' });
  });
});
