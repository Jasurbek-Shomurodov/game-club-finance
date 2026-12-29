import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { disconnectAllApps, disconnectApp, fetchConnectedApps } from './connectedApps';

const oauth = { listGrants: vi.fn(), revokeGrant: vi.fn() };
const rpc = vi.fn();
const supabase = { auth: { oauth }, rpc } as unknown as SupabaseClient;
const grant = (id: string, name: string | null, at: string) => ({ client: { id, name, uri: '', logo_uri: '' }, scopes: ['email'], granted_at: at });

describe('fetchConnectedApps', () => {
  it('lists the connected apps, newest first', async () => {
    oauth.listGrants.mockResolvedValueOnce({ data: [grant('a', 'Claude', '2026-12-28T10:00:00Z'), grant('b', null, '2026-12-29T10:00:00Z')], error: null });
    expect(await fetchConnectedApps(supabase)).toEqual({ available: true, apps: [
      { id: 'b', name: '', connectedAt: '2026-12-29T10:00:00Z' }, { id: 'a', name: 'Claude', connectedAt: '2026-12-28T10:00:00Z' },
    ] });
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

describe('disconnectApp', () => {
  it('revokes that app alone and reports a failure', async () => {
    oauth.revokeGrant.mockResolvedValueOnce({ data: {}, error: null });
    await disconnectApp(supabase, 'a');
    expect(oauth.revokeGrant).toHaveBeenCalledWith({ clientId: 'a' });
    oauth.revokeGrant.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    await expect(disconnectApp(supabase, 'a')).rejects.toEqual({ status: 500 });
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
