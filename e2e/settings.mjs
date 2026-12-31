// Where the browser tests find the app and the test Supabase, and the accounts they sign in with. The accounts exist
// only inside e2e/fake-supabase.mjs for the length of a run; none is a real account. Ports differ from finance-app's
// (5155 / 54329) so both suites can run on one machine.
// Both stay below 32768: the system hands out higher ports to outgoing connections, and one of those most likely held the
// database's port when a CI run started.
export const appUrl = process.env.E2E_APP_URL ?? 'http://localhost:5156';
export const supabaseUrl = process.env.E2E_SUPABASE_URL ?? 'http://127.0.0.1:5157';
export const anonKey = 'e2e-anon-key';
export const serviceKey = 'sb_secret_e2e_only';
/** The owner money bot's username the test build shows in Settings; no such bot is ever contacted. */
export const ownerBotUsername = 'e2e_owner_bot';

export const accounts = {
  owner: { id: '00000000-0000-4000-8000-0000000000a1', email: 'owner@example.test', password: 'e2e-owner-password', name: 'E2E Owner' },
  admin: { id: '00000000-0000-4000-8000-0000000000a2', email: 'admin@example.test', password: 'e2e-admin-password', name: 'E2E Admin' },
  viewer: { id: '00000000-0000-4000-8000-0000000000a3', email: 'viewer@example.test', password: 'e2e-viewer-password', name: 'E2E Viewer' },
};

/** A new sign-up with no club yet: kept out of `accounts` because it never reaches the dashboard. */
export const pendingAccount = { id: '00000000-0000-4000-8000-0000000000a4', email: 'pending@example.test', password: 'e2e-pending-password', name: 'E2E Pending' };

/** The saved browser session of one role, written by global-setup.mjs. */
export const storageStatePath = (role) => `e2e/.auth/${role}.json`;
