// Terminal from the approved report photos on Daily Cash (docs/plans/terminal-report-photos.md, CASH-R79 to R83), in a
// browser on the fixed fixture. The seed clubs have no start date, so every other spec sees Terminal as it always was;
// here E2E Arcade starts yesterday. The photos are what the bot keeps of them, approved through its database function.
import { test, expect } from '@playwright/test';
import { resetDatabase, restAs, uzs } from './helpers.mjs';
import { clubs, dailyCash, today, yesterday } from './fixture.mjs';
import { accounts, serviceKey, supabaseUrl } from './settings.mjs';

const service = async (path, init = {}) => {
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: { 'content-type': 'application/json', prefer: 'return=representation', apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
  expect(response.ok, `${path} ${response.status}`).toBe(true);
  return response.json();
};
const startOn = (date) => service(`clubs?id=eq.${clubs.arcade.id}`, { method: 'PATCH', body: JSON.stringify({ terminal_reports_from: date }) });
const entryOf = async (date = yesterday) => (await (await restAs(accounts.owner, 'GET', `daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${date}&select=id,cash_income,terminal_income,terminal_kind`)).json())[0];
const CHAT = -1009;
let message = 0;
/** A photo that waits in the club's group. */
const photo = async (amount, date = yesterday) => (await service('terminal_report_photos', { method: 'POST', body: JSON.stringify({
  club_id: clubs.arcade.id, chat_id: CHAT, message_id: ++message, sender_telegram_user_id: 7, business_date: date, status: 'read', card_amount: amount,
}) }))[0].id;
const press = (action, id) => service(`rpc/terminal_report_${action}_photo`, { method: 'POST', body: JSON.stringify({ p_photo_id: id, p_chat_id: CHAT, p_user_id: 7, p_name: 'E2E' }) });

const captionOf = date => `/terminal ${date.split('-').reverse().join('.')}`;
const caption = captionOf(yesterday);
const cash = page => page.locator('#daily-cash-cash_income');
const terminal = page => page.locator('#daily-cash-terminal_income');
const note = page => page.locator('#daily-cash-terminal-note');
const save = async (page, text) => {
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(text)).toBeVisible();
};
const openYesterday = async (page) => {
  await page.goto('/daily-cash');
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arcade.cash_income));
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  // Two months side by side: a day near a month's edge stands in both, so the first is taken.
  const calendar = page.getByRole('dialog', { name: 'Select date' });
  if (yesterday.slice(0, 7) !== today.slice(0, 7)) await calendar.getByRole('button', { name: 'Previous month' }).click();
  await calendar.getByRole('button', { name: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(yesterday)), exact: true }).first().click();
  await expect(cash(page)).not.toHaveValue(uzs(dailyCash.arcade.cash_income));
};
/** The tab is looked at again, as after an approval in Telegram. */
const lookAgain = page => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });

test.beforeEach(async () => { await resetDatabase(); });

test('CASH-R79 a club without a start date types Terminal as before, and its page asks nothing about reports', async ({ page }) => {
  const asked = [];
  page.on('request', request => { if (request.url().includes('get_terminal_report_day')) asked.push(request.url()); });
  await openYesterday(page);
  await expect(terminal(page)).toBeEnabled();
  await expect(note(page)).toHaveCount(0);
  await cash(page).fill('100000');
  await terminal(page).fill('50000');
  await save(page, 'Entry saved.');
  expect(await entryOf()).toMatchObject({ terminal_income: 50_000, terminal_kind: null });
  await terminal(page).fill('60000');
  await save(page, 'Entry updated.');
  expect(await entryOf()).toMatchObject({ terminal_income: 60_000, terminal_kind: null });
  expect(asked).toEqual([]);
});

test('CASH-R79 CASH-R80 the owner cannot type Terminal: the save takes the approved photos, and an edit leaves them', async ({ page }) => {
  await startOn(yesterday);
  await press('approve', await photo(300_000));
  await photo(5);
  await openYesterday(page);
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await expect(terminal(page)).toBeDisabled();
  await expect(note(page)).toContainText('From 1 approved report photo.');
  await expect(page.getByRole('button', { name: "Count the day's online payments" })).toHaveCount(0);
  await cash(page).fill('100000');
  await save(page, 'Entry saved.');
  const saved = await entryOf();
  expect(saved).toMatchObject({ cash_income: 100_000, terminal_income: 300_000, terminal_kind: 'report' });
  await expect(terminal(page)).toBeDisabled();

  await cash(page).fill('120000');
  await save(page, 'Entry updated.');
  expect(await entryOf()).toMatchObject({ cash_income: 120_000, terminal_income: 300_000 });

  // Whoever names an amount is refused: by the route, and with their own token by the database.
  const refused = await page.request.patch('/api/daily-cash', { data: { clubId: clubs.arcade.id, entryId: saved.id, date: yesterday, cashIncome: 1, terminalIncome: 5, cardIncome: 0, playstationIncome: 0, comment: null } });
  expect([refused.status(), await refused.json()]).toEqual([409, { code: 'TERMINAL_REFUSED' }]);
  expect((await restAs(accounts.owner, 'PATCH', `daily_cash_entries?id=eq.${saved.id}`, { terminal_income: 5 })).ok).toBe(false);
  expect(await entryOf()).toMatchObject({ cash_income: 120_000, terminal_income: 300_000 });
});

test('CASH-R81 CASH-R82 a day without a report counts as 0 and says so; an approval fills it, a cancel empties it', async ({ page }) => {
  await startOn(yesterday);
  await openYesterday(page);
  await expect(note(page)).toContainText(`with the caption ${caption}`);
  await cash(page).fill('100000');
  await expect(page.getByText('Without Terminal, which is not known yet.')).toBeVisible();
  await save(page, 'Entry saved.');
  expect(await entryOf()).toMatchObject({ terminal_income: 0, terminal_kind: 'missing' });
  await expect(terminal(page)).toHaveValue('0');
  await expect(page.getByText('Without Terminal, which is not known yet.')).toHaveCount(0);
  await expect(note(page)).toContainText('No terminal report');
  // The month glance names the day too, and reads again when a photo is approved in Telegram.
  const glance = page.locator('section[aria-labelledby="daily-cash-month-glance"]');
  await expect(glance.getByText('No terminal report', { exact: true })).toBeVisible();
  await expect(page.getByText('so Terminal counts as 0. The day can be closed like this.')).toBeVisible();

  // What is typed meanwhile stays.
  await cash(page).fill('110000');
  const id = await photo(250_000);
  await press('approve', id);
  await lookAgain(page);
  await expect(terminal(page)).toHaveValue(uzs(250_000));
  await expect(cash(page)).toHaveValue(uzs(110_000));
  await expect(page.getByText('No terminal report', { exact: true })).toHaveCount(0);
  await press('withdraw', id);
  await lookAgain(page);
  await expect(note(page)).toContainText('No terminal report');
  await press('approve', await photo(260_000));
  await save(page, 'Entry updated.');
  expect(await entryOf()).toMatchObject({ cash_income: 110_000, terminal_income: 260_000, terminal_kind: 'report' });
  await expect(terminal(page)).toHaveValue(uzs(260_000));
});

test('CASH-R84 a day closed without a report is filled by a photo approved later, without reopening it, and that money is collected for the day then', async ({ page }) => {
  await startOn(yesterday);
  await openYesterday(page);
  await cash(page).fill('100000');
  await save(page, 'Entry saved.');
  const closing = async () => {
    const response = await page.request.post('/api/collections', { data: { clubId: clubs.arcade.id, date: yesterday } });
    return [response.status(), (await response.json()).taken];
  };
  expect(await closing()).toEqual([200, { cash: 100_000 }]);
  expect(await entryOf()).toMatchObject({ terminal_income: 0, terminal_kind: 'missing' });
  await openYesterday(page);
  await expect(page.getByText('The day is closed, but a photo can still fill it')).toBeVisible();

  const id = await photo(250_000);
  expect(await press('approve', id)).toBe('approved_filled_closed');
  await lookAgain(page);
  await expect(terminal(page)).toHaveValue(uzs(250_000));
  expect(await press('withdraw', id)).toBe('day_collected');
  expect(await press('approve', await photo(5))).toBe('day_collected');
  expect(await closing()).toEqual([200, { terminal: 250_000 }]);
  expect(await closing()).toEqual([200, {}]);
});

test('CASH-R81 CASH-R84 the close dialog on Reports says that Terminal is saved as 0 and closes the day; a late photo\'s money is collected from the entry', async ({ page }) => {
  // Today's entry, saved anew after the start: yesterday may be another month than the page's.
  await startOn(today);
  await service(`daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${today}`, { method: 'DELETE' });
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: today, cash_income: 5_000_000, card_income: 0, playstation_income: 0, terminal_kind: 'report', comment: 'E2E late' })).ok).toBe(true);
  await page.goto('/reports');
  // The day's header says it before anything is opened.
  await expect(page.getByText('No terminal report', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Close the day: / }).click();
  const dialog = page.getByRole('dialog', { name: 'Close the day' });
  await expect(dialog).toContainText(`its Terminal will be saved as 0. The day can be closed. A photo of the Z report sent to the club’s Telegram group with the caption ${captionOf(today)}`);
  await dialog.getByRole('button', { name: 'Close the day' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Closed', { exact: true })).toBeVisible();
  expect(await entryOf(today)).toMatchObject({ terminal_income: 0, terminal_kind: 'missing' });

  // The bot sends the owner here: the closed day's entry offers only the late money, and takes it without reopening the day.
  expect(await press('approve', await photo(250_000, today))).toBe('approved_filled_closed');
  await page.reload();
  await page.getByText('E2E late').first().click();
  const details = page.getByRole('dialog', { name: 'Entry details' });
  await expect(details.getByRole('button', { name: 'Collect Terminal' })).toBeEnabled();
  await expect(details.getByRole('button', { name: 'Collect Cash' })).toHaveCount(0);
  await details.getByRole('button', { name: 'Collect money', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Collected: Terminal ${uzs(250_000)} UZS` })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Collect Terminal' })).toHaveCount(0);
});

test('CASH-R83 a page opened before the club started gets the closed field, and says that the typed amount is not used', async ({ page }) => {
  await openYesterday(page);
  await cash(page).fill('100000');
  await terminal(page).fill('50000');
  await startOn(yesterday);
  await press('approve', await photo(300_000));
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(`the typed amount (${uzs(50_000)} UZS) is not used`)).toBeVisible();
  expect(await entryOf()).toBeUndefined();
  await expect(terminal(page)).toBeDisabled();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await expect(cash(page)).toHaveValue(uzs(100_000));
  await save(page, 'Entry saved.');
  expect(await entryOf()).toMatchObject({ cash_income: 100_000, terminal_income: 300_000, terminal_kind: 'report' });
});

test('CASH-R79 reports that cannot be read never open the field and never hold up the save', async ({ page }) => {
  await startOn(yesterday);
  await press('approve', await photo(300_000));
  const reads = '**/rest/v1/rpc/get_terminal_report_day';
  await page.route(reads, route => route.fulfill({ status: 500, json: { message: 'down' } }));
  await openYesterday(page);
  await expect(note(page)).toContainText('The terminal reports could not be read.');
  await expect(terminal(page)).toBeDisabled();
  await cash(page).fill('100000');
  await save(page, 'Entry saved.');
  expect(await entryOf()).toMatchObject({ terminal_income: 300_000, terminal_kind: 'report' });
  await expect(terminal(page)).toHaveValue(uzs(300_000));
});
