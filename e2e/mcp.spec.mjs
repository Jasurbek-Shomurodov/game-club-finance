// The MCP server for outside AI agents (docs/modules/mcp.md): finding the sign-in server, allowing an app on
// /oauth/consent, asking it for figures, recording a bar purchase once that is turned on for it, and disconnecting it in Settings, against the test Supabase's OAuth server.
import { test, expect } from '@playwright/test';
import { accessToken, englishCookie, resetDatabase, restAs } from './helpers.mjs';
import { clubs, expected, products, today } from './fixture.mjs';
import { accounts, anonKey, appUrl, supabaseUrl } from './settings.mjs';

test.beforeEach(async () => { await resetDatabase(); });

const claude = { id: '00000000-0000-4000-8000-0000000000c1', name: 'E2E Claude' };
// An app on the person's own computer, the kind of address that is always known. Nothing listens there.
const callback = 'http://localhost:59999/callback';

const post = async (path, body) => (await fetch(supabaseUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const startConnecting = async (redirectUri = callback, client = claude) => `/oauth/consent?authorization_id=${(await post('/__authorization', { client, redirect_uri: redirectUri })).id}`;
const agentToken = async (account) => (await post('/__agent_token', { email: account.email, clientId: claude.id })).token;

const ask = (request, token, method, params = {}) => request.post('/api/mcp', {
  headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  data: { jsonrpc: '2.0', id: 1, method, params },
});
async function result(response) {
  expect(response.status()).toBe(200);
  const text = await response.text();
  const line = text.split('\n').find(row => row.startsWith('data: {'));
  return JSON.parse(line ? line.slice(6) : text).result;
}

test('MCP-001 an agent finds the sign-in server without a session, and nothing else', async ({ playwright }) => {
  const agent = await playwright.request.newContext({ baseURL: appUrl });
  const refused = await ask(agent, null, 'tools/list');
  expect(refused.status()).toBe(401);
  const metadataUrl = refused.headers()['www-authenticate'].match(/resource_metadata="([^"]+)"/)[1];
  expect(metadataUrl).toBe(`${appUrl}/.well-known/oauth-protected-resource/api/mcp`);
  for (const url of [metadataUrl, '/.well-known/oauth-protected-resource']) {
    expect(await (await agent.get(url, { maxRedirects: 0 })).json()).toMatchObject({ resource: `${appUrl}/api/mcp`, authorization_servers: [`${supabaseUrl}/auth/v1`] });
  }
  expect((await agent.get('/.well-known/oauth-authorization-server', { maxRedirects: 0 })).status()).toBe(404);
  await agent.dispose();
});

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [{ name: englishCookie.name, value: englishCookie.value, domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] } });

  test('MCP-002 a signed-out person signs in first and comes back to the same request', async ({ page }) => {
    await page.goto(await startConnecting());
    await expect(page).toHaveURL(/\/login\?next=%2Foauth%2Fconsent%3Fauthorization_id%3D/);
    await page.locator('#login-email').fill(accounts.owner.email);
    await page.locator('#login-password').fill(accounts.owner.password);
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText('E2E Claude wants to read your clubs’ data.')).toBeVisible();
    await expect(page.getByText(accounts.owner.email)).toBeVisible();
  });
});

test('MCP-003 SET-012 an allowed app reads the club\'s figures, writes nothing itself, and stops when it is disconnected', async ({ page, playwright }) => {
  await page.route(`${callback}**`, route => route.fulfill({ contentType: 'text/html', body: '<h1>Back in the app</h1>' }));
  await page.goto(await startConnecting());
  await expect(page.getByText('localhost:59999')).toBeVisible();
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Back in the app' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('code')).toBe('e2e-code');

  const agent = await playwright.request.newContext({ baseURL: appUrl });
  const token = await agentToken(accounts.owner);
  const { tools } = await result(await ask(agent, token, 'tools/list'));
  expect(tools.map(tool => tool.name)).toEqual(['get_data', 'get_money_now', 'preview_bar_purchase', 'record_bar_purchase']);
  const answer = await result(await ask(agent, token, 'tools/call', { name: 'get_data', arguments: { club: clubs.arcade.id, dataset: 'summary' } }));
  const { rows } = JSON.parse(answer.content[0].text);
  expect(rows).toContainEqual({ metric: 'gameClubIncome', value: expected.gameClubIncome, unit: 'UZS' });

  // The token is worth nothing outside the MCP server: not in the database, and not as a session of the app.
  const direct = await fetch(`${supabaseUrl}/rest/v1/clubs?select=id`, { headers: { apikey: anonKey, authorization: `Bearer ${token}` } });
  expect(direct.status).toBe(403);
  const asSession = async (accessToken) => {
    const session = { access_token: accessToken, refresh_token: 'none', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: accounts.owner.id } };
    return (await agent.patch('/api/daily-cash', { headers: { cookie: `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}` }, data: {} })).status();
  };
  expect(await asSession(await accessToken(accounts.owner))).toBe(400); // Signed in: the empty correction is what is wrong.
  expect(await asSession(token)).toBe(401);

  await page.goto('/settings');
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Connected apps', exact: true }) });
  await expect(section.getByText(`${appUrl}/api/mcp`)).toBeVisible();
  await expect(section.getByText('E2E Claude')).toBeVisible();
  await section.getByRole('button', { name: 'Disconnect: E2E Claude' }).click();
  await page.getByRole('dialog', { name: 'Disconnect E2E Claude?' }).getByRole('button', { name: 'Disconnect' }).click();
  await expect(section.getByText('No app is connected yet.')).toBeVisible();
  expect((await ask(agent, token, 'tools/list')).status()).toBe(401);
  await agent.dispose();
  // The person's own session still reads and writes as before.
  expect((await restAs(accounts.owner, 'GET', 'clubs?select=id')).status).toBe(200);
});

test('MCP-005 SET-013 an allowed app checks a bar delivery and saves it once, whole, only while the person has that turned on', async ({ page, playwright }) => {
  // The app itself is allowed by the person on /oauth/consent (MCP-003); here straight through the test server.
  const agent = await playwright.request.newContext({ baseURL: appUrl });
  const { id: authorization } = await post('/__authorization', { client: claude, redirect_uri: callback });
  await fetch(`${supabaseUrl}/auth/v1/oauth/authorizations/${authorization}/consent`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await accessToken(accounts.owner)}` }, body: JSON.stringify({ action: 'approve' }),
  });
  const token = await agentToken(accounts.owner);
  const call = async (name, args) => result(await ask(agent, token, 'tools/call', { name, arguments: { club: clubs.arcade.id, ...args } }));
  const use = async (name, args) => {
    const answer = await call(name, args);
    expect(answer.isError, answer.content[0].text).toBeFalsy();
    return JSON.parse(answer.content[0].text);
  };
  const purchases = async () => (await (await restAs(accounts.owner, 'GET', `stock_purchases?select=id,product_id,quantity,cost_price,comment&club_id=eq.${clubs.arcade.id}&comment=eq.E2E%20agent`)).json());

  // 24 000 of the 48 000 the bar till holds after the fixture's own purchase.
  const items = [{ product: 'e2e  cola 0.5l', quantity: 4, unitCost: 4500 }, { product: products.snickers.id, quantity: 2, unitCost: 3000 }];
  // Off until the person turns it on: the check works and says so, and nothing can be saved.
  const off = await use('preview_bar_purchase', { items });
  expect(off).toMatchObject({ total: 24_000, problems: [expect.stringContaining('turned off for this app')] });
  expect(off.saveId).toBeUndefined();

  await page.goto('/settings');
  const allowed = page.getByRole('checkbox', { name: 'Can record bar purchases: E2E Claude' });
  await expect(allowed).not.toBeChecked();
  await allowed.click();
  await page.getByRole('dialog', { name: 'Let E2E Claude record bar purchases?' }).getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('The app can record bar purchases now')).toBeVisible();
  await expect(allowed).toBeChecked();

  const preview = await use('preview_bar_purchase', { items });
  expect(preview).toMatchObject({ date: today, total: 24_000, paidFrom: 'till', problems: [], lines: [{ productId: products.cola.id }, { product: products.snickers.name }] });
  expect(await purchases()).toEqual([]);

  const save = { saveId: preview.saveId, date: preview.date, items, paidFrom: preview.paidFrom, comment: 'E2E agent' };
  const saved = await use('record_bar_purchase', save);
  expect((await use('record_bar_purchase', save)).lines).toEqual(saved.lines);
  const rows = await purchases();
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual({ id: saved.lines[0].id, product_id: products.cola.id, quantity: 4, cost_price: 4500, comment: 'E2E agent' });
  expect(rows).toContainEqual({ id: saved.lines[1].id, product_id: products.snickers.id, quantity: 2, cost_price: 3000, comment: 'E2E agent' });

  // Only what the preview showed: one more bottle needs a new one.
  const next = await use('preview_bar_purchase', { items: [items[1]] });
  const changed = await call('record_bar_purchase', { ...save, saveId: next.saveId, items: [{ ...items[1], quantity: 3 }] });
  expect(changed).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('make a new preview') }] });

  // Turned off again, also after a reload: a preview made while it was on saves nothing.
  await allowed.click();
  await expect(page.getByText('The app can no longer record bar purchases')).toBeVisible();
  await page.reload();
  await expect(allowed).not.toBeChecked();
  const refused = await call('record_bar_purchase', { ...save, saveId: next.saveId, items: [items[1]] });
  expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('turned off for this app') }] });
  expect(await purchases()).toHaveLength(2);
  await agent.dispose();
});

test('MCP-004 an app with an unknown address cannot be allowed', async ({ page }) => {
  await page.goto(await startConnecting('https://evil.example.test/api/mcp/auth_callback'));
  await expect(page.getByText('evil.example.test')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(page.getByText('Access denied. You can close this page.')).toBeVisible();
});
