// The Count button and the online payments card on Daily Cash (docs/plans/click-payments-bot.md, slice 2, and
// docs/plans/daily-cash-online-payments.md), in a browser on the fixed fixture: E2E
// Arcade has a linked payments group with 616 000 today and 300 000 yesterday, and a daily cash entry for today only.
// The payments are saved by the database functions the real webhook calls; no Telegram is involved: the test server
// has no bot token and may connect to this machine only (e2e/no-network.mjs).
import { test, expect } from '@playwright/test';
import { resetDatabase, restAs, uzs } from './helpers.mjs';
import { clubs, dailyCash, paymentArguments, today, yesterday } from './fixture.mjs';
import { accounts, serviceKey, storageStatePath, supabaseUrl } from './settings.mjs';

test.beforeEach(async () => { await resetDatabase(); });

const service = (path, init = {}) => fetch(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: { 'content-type': 'application/json', apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
const pay = async (id, amount, date = today) => {
  const response = await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(paymentArguments({ id, date, amount }, Number(id.replace(/\D/g, '')))) });
  expect(await response.json()).toBe('saved');
};
const savedEntry = async (date = today) => (await (await restAs(accounts.owner, 'GET', `daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${date}&select=terminal_income,payment_count_id`)).json())[0];
const savedCounts = async () => (await service(`payment_day_counts?club_id=eq.${clubs.arcade.id}&saved_at=not.is.null&select=id,date,total&order=date`)).json();

const terminal = page => page.locator('#daily-cash-terminal_income');
const countButton = page => page.getByRole('button', { name: "Count the day's online payments" });
const question = page => page.getByRole('dialog', { name: /^Terminal already has/ });
const openDay = async (page, amount = dailyCash.arcade.terminal_income) => {
  await page.goto('/daily-cash');
  await expect(terminal(page)).toHaveValue(uzs(amount));
};
const save = async (page, message = 'Entry updated.') => {
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(message)).toBeVisible();
};
/** The device's clock at the count and at the save, sixteen minutes apart and both today, near midnight too. */
const sixteenMinutes = () => {
  const now = Date.now(), later = new Date(now).getUTCHours() < 7 || new Date(now).getUTCHours() >= 19;
  return later ? [now, now + 16 * 60_000] : [now - 16 * 60_000, now];
};

const openYesterday = page => openDate(page, yesterday);
/** From today's form to an earlier day, at most a month back. */
const openDate = async (page, date) => {
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  // Two months side by side: a day near a month's edge stands in both, so the first is taken.
  const calendar = page.getByRole('dialog', { name: 'Select date' });
  if (date.slice(0, 7) !== today.slice(0, 7)) await calendar.getByRole('button', { name: 'Previous month' }).click();
  await calendar.getByRole('button', { name: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date)), exact: true }).first().click();
};
const at = (date, time) => `${date}T${time}+05:00`;
/** A count made earlier, as the app's route keeps it; the server's own clock cannot be moved. */
const record = async (date, from, until, total) => (await service('rpc/record_payment_day_count', {
  method: 'POST', body: JSON.stringify({ p_club_id: clubs.arcade.id, p_date: date, p_counted_from: from, p_counted_until: until, p_services: [], p_total: total, p_counted_by: accounts.owner.id }),
})).json();
const countRoute = '**/api/daily-cash/online-payments';
/** Yesterday's day in the state both cases below begin with: 300 000 saved with a count up to 20:00, 84 000 paid at
 * 21:00, and counted again up to 22:00, so that the form holds 384 000 that is not saved yet. */
const countedAgain = async page => {
  const early = await record(yesterday, at(yesterday, '00:00:00'), at(yesterday, '20:00:00'), 300_000);
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 0, terminal_income: 300_000, card_income: 0, playstation_income: 0, payment_count_id: early })).ok).toBe(true);
  const late = { ...paymentArguments({ id: 'e2epay0008', date: yesterday, amount: 84_000 }, 8), p_paid_at: at(yesterday, '21:00:00') };
  expect(await (await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(late) })).json()).toBe('saved');
  const again = await record(yesterday, at(yesterday, '00:00:00'), at(yesterday, '22:00:00'), 384_000);
  await openDay(page);
  await openYesterday(page);
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await page.route(countRoute, route => route.fulfill({ json: {
    status: 'counted', id: again, total: 384_000, services: [{ name: 'Click', count: 2, total: 384_000 }], countedFrom: at(yesterday, '00:00:00'), countedUntil: at(yesterday, '22:00:00'), inEntry: 300_000, flags: 0, unapproved: [],
  } }), { times: 1 });
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(384_000));
  return { early, again };
};
/** What the real count of today finds: what is in no other day. */
const countToday = async page => {
  await openDay(page);
  await countButton(page).click();
  await question(page).getByRole('button', { name: /^Replace/ }).click();
  return terminal(page).inputValue();
};

test('CASH-R54 CASH-R55 CASH-R58 Count fills an empty Terminal, and the saved entry names the count', async ({ page }) => {
  await openDay(page);
  await openYesterday(page);
  await expect(terminal(page)).toHaveValue('');
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await expect(page.getByText(`Click: ${uzs(300_000)} UZS (1 payment)`)).toBeVisible();
  expect(await savedCounts()).toEqual([]);
  await save(page, 'Entry saved.');
  const entry = await savedEntry(yesterday);
  expect(entry.terminal_income).toBe(300_000);
  expect(await savedCounts()).toEqual([{ id: entry.payment_count_id, date: yesterday, total: 300_000 }]);
  // The club has no Telegram group here, so its messages wait and none was sent.
  const waiting = await (await service('payment_day_messages?select=kind,claimed_at&order=id')).json();
  expect(waiting).toEqual([{ kind: 'count', claimed_at: null }, { kind: 'save', claimed_at: null }]);
});

test('CASH-R56 an amount that is there is replaced or added to only when the person says so', async ({ page }) => {
  const typed = dailyCash.arcade.terminal_income;
  await openDay(page);
  await countButton(page).click();
  await expect(question(page)).toContainText(`Terminal already has ${uzs(typed)} UZS`);
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(question(page)).toBeHidden();
  await expect(terminal(page)).toHaveValue(uzs(typed));
  await expect(page.getByText('Click:')).toBeHidden();

  await countButton(page).click();
  await question(page).getByRole('button', { name: `Add to it: ${uzs(typed + 616_000)} UZS` }).click();
  await expect(terminal(page)).toHaveValue(uzs(typed + 616_000));
  await expect(page.getByText(`Click: ${uzs(616_000)} UZS (2 payments)`)).toBeVisible();
  // Added once: the same payments again change nothing and ask nothing.
  await countButton(page).click();
  await expect(countButton(page)).toBeEnabled();
  await expect(question(page)).toBeHidden();
  await expect(terminal(page)).toHaveValue(uzs(typed + 616_000));

  await page.reload();
  await expect(terminal(page)).toHaveValue(uzs(typed));
  await countButton(page).click();
  await question(page).getByRole('button', { name: `Replace: ${uzs(616_000)} UZS` }).click();
  await expect(terminal(page)).toHaveValue(uzs(616_000));
  await save(page);
  expect(await savedEntry()).toMatchObject({ terminal_income: 616_000 });
  expect(await savedCounts()).toMatchObject([{ date: today, total: 616_000 }]);
});

test('CASH-R56 counting again after a save and a reload adds only the new payments', async ({ page }) => {
  await openDay(page);
  await countButton(page).click();
  await question(page).getByRole('button', { name: /^Replace/ }).click();
  await terminal(page).fill('650000');
  await save(page);
  await page.reload();
  await expect(terminal(page)).toHaveValue(uzs(650_000));

  await countButton(page).click();
  await expect(page.getByText(`Click: ${uzs(616_000)} UZS (2 payments)`)).toBeVisible();
  await expect(question(page)).toBeHidden();
  await expect(terminal(page)).toHaveValue(uzs(650_000));

  await page.reload();
  await expect(terminal(page)).toHaveValue(uzs(650_000));
  await pay('e2epay0004', 84_000);
  await countButton(page).click();
  await question(page).getByRole('button', { name: `Add to it: ${uzs(734_000)} UZS` }).click();
  await save(page);
  expect(await savedEntry()).toMatchObject({ terminal_income: 734_000 });
  expect(await savedCounts()).toMatchObject([{ total: 700_000 }]);
});

test('CASH-R56 an amount below its count is never added to, before and after it is saved', async ({ page }) => {
  await openDay(page);
  await countButton(page).click();
  await question(page).getByRole('button', { name: /^Replace/ }).click();
  await terminal(page).fill('566000');
  const onlyReplace = async total => {
    await countButton(page).click();
    await expect(question(page)).toContainText(`Online payments: ${uzs(total)} UZS. It is not known how much of them this amount already holds`);
    await expect(question(page).getByRole('button', { name: `Replace: ${uzs(total)} UZS` })).toBeVisible();
    await expect(question(page).getByRole('button', { name: /^Add/ })).toHaveCount(0);
    await question(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(terminal(page)).toHaveValue(uzs(566_000));
  };
  await onlyReplace(616_000);
  await save(page);
  const saved = await savedEntry();
  expect(saved.terminal_income).toBe(566_000);
  expect(await savedCounts()).toEqual([{ id: saved.payment_count_id, date: today, total: 616_000 }]);

  await page.reload();
  await expect(terminal(page)).toHaveValue(uzs(566_000));
  await pay('e2epay0004', 84_000);
  await onlyReplace(700_000);
});

test('CASH-R58 an edit without the button saves as before and names no count', async ({ page }) => {
  await openDay(page);
  const bodies = [];
  page.on('request', request => { if (request.method() === 'PATCH' && request.url().endsWith('/api/daily-cash')) bodies.push(request.postDataJSON()); });
  await terminal(page).fill('900000');
  await save(page);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({ terminalIncome: 900_000 });
  expect(bodies[0]).not.toHaveProperty('paymentCountId');
  expect(await savedEntry()).toEqual({ terminal_income: 900_000, payment_count_id: null });
  expect(await savedCounts()).toEqual([]);
});

test('CASH-R57 CASH-R58 clearing Terminal while it counts drops the answer, and an ended session is said', async ({ page }) => {
  await openDay(page);
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/daily-cash/online-payments', async route => { await held; await route.continue(); }, { times: 1 });
  await countButton(page).click();
  await terminal(page).fill('');
  // The button is free again at once; the late answer comes after it.
  await expect(countButton(page)).toBeEnabled();
  const late = page.waitForResponse('**/api/daily-cash/online-payments');
  answer();
  expect((await late).status()).toBe(200);
  await page.waitForTimeout(300);
  await expect(terminal(page)).toHaveValue('');
  await expect(question(page)).toBeHidden();

  await page.route('**/api/daily-cash/online-payments', route => route.fulfill({ status: 401, json: { failure: 'unauthorized' } }), { times: 1 });
  await countButton(page).click();
  await expect(page.getByText('Your session has ended, so the online payments were not counted. Sign in again.')).toBeVisible();
  await expect(terminal(page)).toHaveValue('');
});

test('CASH-R59 an old count is taken again at Save: failed, changed and typed over', async ({ page }) => {
  const [early, late] = sixteenMinutes();
  await page.clock.setFixedTime(early);
  await openDay(page);
  const count = async () => {
    await page.clock.setFixedTime(early);
    await countButton(page).click();
    await expect(countButton(page)).toBeEnabled();
  };
  const press = async () => {
    await page.clock.setFixedTime(late);
    await page.getByRole('button', { name: 'Save Entry' }).click();
  };
  await count();
  await question(page).getByRole('button', { name: /^Replace/ }).click();
  await terminal(page).fill('650000');

  // It cannot be counted again: nothing is saved, and the form still knows what the amount holds.
  await page.route('**/api/daily-cash/online-payments', route => route.fulfill({ status: 500, json: { failure: 'failed' } }), { times: 1 });
  await press();
  await expect(page.getByText(/could not be counted again, and nothing is saved yet/)).toBeVisible();
  expect(await savedEntry()).toMatchObject({ terminal_income: dailyCash.arcade.terminal_income });
  await pay('e2epay0004', 84_000);
  await count();
  await question(page).getByRole('button', { name: `Add to it: ${uzs(734_000)} UZS` }).click();

  // Counted again with more payments: the new amount is confirmed first.
  await pay('e2epay0005', 16_000);
  await press();
  const changed = page.getByRole('dialog', { name: 'The online payments have changed' });
  await expect(changed).toContainText(`They were ${uzs(700_000)} UZS and are now ${uzs(716_000)} UZS. Terminal will be saved as ${uzs(750_000)} UZS.`);
  await changed.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Entry updated.')).toBeVisible();
  expect(await savedEntry()).toMatchObject({ terminal_income: 750_000 });
  const [saved] = await savedCounts();
  expect(saved.total).toBe(716_000);

  // Typed over with a smaller amount: that is what is saved, and the count is left out.
  await count();
  await expect(page.getByText(`Click: ${uzs(716_000)} UZS (4 payments)`)).toBeVisible();
  await terminal(page).fill('100000');
  await pay('e2epay0006', 1_000);
  await press();
  await expect(page.getByText('Saved with the amount you typed, without the count')).toBeVisible();
  expect(await savedEntry()).toEqual({ terminal_income: 100_000, payment_count_id: null });
  // The day still ends at its last count, and what the typed amount holds is not guessed: no sum is offered.
  expect(await savedCounts()).toEqual([saved]);
  await count();
  await expect(question(page)).toContainText('It is not known how much of them this amount already holds');
  await expect(question(page).getByRole('button', { name: /^Replace/ })).toBeVisible();
  await expect(question(page).getByRole('button', { name: /^Add/ })).toHaveCount(0);
});

test('CASH-R60 a day counted again after the next one was saved keeps its payments out of the next day', async ({ page }) => {
  // Yesterday was counted late in the evening and today from there; one payment was made in between.
  const evening = `${yesterday}T22:00:00+05:00`;
  const night = { ...paymentArguments({ id: 'e2epay0007', date: yesterday, amount: 50_000 }, 7), p_paid_at: `${yesterday}T23:00:00+05:00` };
  expect(await (await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(night) })).json()).toBe('saved');
  const first = await record(yesterday, `${yesterday}T00:00:00+05:00`, evening, 300_000);
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 0, terminal_income: 300_000, card_income: 0, playstation_income: 0, payment_count_id: first })).ok).toBe(true);

  await openDay(page);
  await countButton(page).click();
  await question(page).getByRole('button', { name: `Replace: ${uzs(666_000)} UZS` }).click();
  await save(page);
  expect(await savedCounts()).toMatchObject([{ date: yesterday, total: 300_000 }, { date: today, total: 666_000 }]);

  await openYesterday(page);
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await countButton(page).click();
  await expect(page.getByText(`Click: ${uzs(300_000)} UZS (1 payment)`)).toBeVisible();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
});

test('CASH-R60 a day closed at 09:00 the next morning ends there, and the following day starts there', async ({ page }) => {
  // The day before yesterday was closed by an ordinary save, without the button, at 09:00 yesterday.
  const before = new Date(Date.parse(yesterday) - 86_400_000).toISOString().slice(0, 10);
  const nine = at(yesterday, '09:00:00');
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: before, cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 0, created_at: nine })).ok).toBe(true);
  for (const [id, amount, time] of [['e2epay0007', 50_000, '08:59:59'], ['e2epay0008', 84_000, '09:00:00']]) {
    const payment = { ...paymentArguments({ id, date: yesterday, amount }, Number(id.slice(-1))), p_paid_at: at(yesterday, time) };
    expect(await (await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(payment) })).json()).toBe('saved');
  }

  // Yesterday has only what came from 09:00 on, and says so.
  await openDay(page);
  await openYesterday(page);
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(84_000));
  await expect(page.getByText(/^Online payments from .*\b0?9:00.* to /)).toBeVisible();
  await save(page, 'Entry saved.');

  // The day before has the night and the morning, counted now and still up to 09:00.
  await page.reload();
  await openDate(page, before);
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(350_000));
  await expect(page.getByText(/^Online payments from .* to .*\b0?9:00/)).toBeVisible();
  await save(page);
  expect(await savedCounts()).toMatchObject([{ date: before, total: 350_000 }, { date: yesterday, total: 84_000 }]);
  await page.reload();
  expect(await countToday(page)).toBe(uzs(616_000));
});

test('CASH-R59 a count that could not be taken again is still named by the next Save, so tomorrow does not count its payments', async ({ page }) => {
  await page.clock.setFixedTime(Date.now());
  const { early, again } = await countedAgain(page);
  await page.clock.setFixedTime(Date.now() + 16 * 60_000);
  await page.route(countRoute, route => route.fulfill({ status: 500, json: { failure: 'failed' } }), { times: 1 });
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(/could not be counted again, and nothing is saved yet/)).toBeVisible();
  expect(await savedEntry(yesterday)).toEqual({ terminal_income: 300_000, payment_count_id: early });

  await save(page);
  expect(await savedEntry(yesterday)).toEqual({ terminal_income: 384_000, payment_count_id: again });
  expect(await savedCounts()).toMatchObject([{ id: again, date: yesterday }]);
  await page.clock.setFixedTime(Date.now());
  expect(await countToday(page)).toBe(uzs(616_000));
});

test('CASH-R58 Save waits after a refused count, until there is a new one or an amount typed by hand', async ({ page }) => {
  const { early } = await countedAgain(page);
  // Meanwhile today is saved with a count from where yesterday still ended: the 84 000 is today's now.
  const next = await record(today, at(yesterday, '20:00:00'), at(today, '00:00:01'), 700_000);
  expect((await restAs(accounts.owner, 'PATCH', `daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${today}`, { terminal_income: 700_000, payment_count_id: next })).ok).toBe(true);
  const refusedText = page.getByText(/can no longer be used, so nothing was saved/);
  const press = page.getByRole('button', { name: 'Save Entry' });
  await press.click();
  await expect(refusedText).toBeVisible();

  // A plain Save would leave the 84 000 in both days: it is not sent.
  let sent = 0;
  page.on('request', request => { if (request.url().endsWith('/api/daily-cash')) sent += 1; });
  await page.locator('#daily-cash-comment').fill('late');
  await expect(refusedText).toBeHidden();
  await press.click();
  await expect(refusedText).toBeVisible();
  expect(sent).toBe(0);
  expect(await savedEntry(yesterday)).toEqual({ terminal_income: 300_000, payment_count_id: early });

  // The real count: yesterday has what today does not.
  await countButton(page).click();
  await expect(question(page).getByRole('button', { name: /^Add/ })).toHaveCount(0);
  await question(page).getByRole('button', { name: `Replace: ${uzs(300_000)} UZS` }).click();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await save(page);
  const saved = await savedEntry(yesterday);
  expect(saved.terminal_income).toBe(300_000);
  expect(await savedCounts()).toEqual([{ id: saved.payment_count_id, date: yesterday, total: 300_000 }, { id: next, date: today, total: 700_000 }]);
  await openDay(page, 700_000);
  await countButton(page).click();
  await expect(page.getByText(`Click: ${uzs(700_000)} UZS (3 payments)`)).toBeVisible();
  await expect(terminal(page)).toHaveValue(uzs(700_000));
});

test('CASH-R58 after a refused count the person can save a figure of their own', async ({ page }) => {
  await countedAgain(page);
  const next = await record(today, at(yesterday, '20:00:00'), at(today, '00:00:01'), 700_000);
  await restAs(accounts.owner, 'PATCH', `daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${today}`, { terminal_income: 700_000, payment_count_id: next });
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(/can no longer be used, so nothing was saved/)).toBeVisible();
  await terminal(page).fill('310000');
  await save(page);
  expect(await savedEntry(yesterday)).toEqual({ terminal_income: 310_000, payment_count_id: null });
  await openDay(page, 700_000);
  await countButton(page).click();
  await expect(page.getByText(`Click: ${uzs(700_000)} UZS (3 payments)`)).toBeVisible();
});

const card = page => page.getByRole('region', { name: 'Online payments', exact: true });
const shown = async locator => (await locator.innerText()).replace(/\s+/g, ' ');
/** The card's figure under this label, without the digits still rolling. */
const tile = (page, label) => card(page).locator('.micro-label', { hasText: new RegExp(`^${label}$`) }).locator('xpath=../following-sibling::p[1]');
const noCountsAndNoMessages = async () => {
  expect(await (await service('payment_day_counts?select=id')).json()).toEqual([]);
  expect(await (await service('payment_day_messages?select=id')).json()).toEqual([]);
};

test('CASH-R61 CASH-R63 CASH-R65 the day is seen without counting it, and what is typed stays', async ({ page }) => {
  await openDay(page);
  await expect(tile(page, 'Total')).toContainText(uzs(616_000));
  await expect(tile(page, 'Click')).toContainText(uzs(616_000));
  const difference = dailyCash.arcade.terminal_income - 616_000;
  await expect(card(page)).toContainText(`Terminal is ${uzs(Math.abs(difference))} UZS ${difference > 0 ? 'more' : 'less'} than the online payments.`);

  // Unsaved input is neither compared nor lost when the payments are read again.
  await terminal(page).fill('5000');
  await pay('e2epay0004', 84_000);
  await card(page).getByRole('button', { name: 'Refresh online payments' }).click();
  await expect(tile(page, 'Total')).toContainText(uzs(700_000));
  await expect(terminal(page)).toHaveValue(uzs(5_000));
  await expect(tile(page, 'Terminal in the saved entry')).toContainText(uzs(dailyCash.arcade.terminal_income));
  // A failed read says so in the card alone, and the form saves.
  await page.route('**/api/daily-cash/online-payments?**', route => route.fulfill({ status: 500, json: { failure: 'failed' } }), { times: 1 });
  await card(page).getByRole('button', { name: 'Refresh online payments' }).click();
  await expect(card(page)).toContainText('Could not load the online payments. The form works without them.');
  await expect(terminal(page)).toHaveValue(uzs(5_000));
  await noCountsAndNoMessages();
  await save(page);
  await expect(card(page)).toContainText(`Terminal is ${uzs(695_000)} UZS less than the online payments.`);
});

test('CASH-R62 CASH-R66 the owner opens the payments behind the total, and a late answer for another day is dropped', async ({ page }) => {
  // Its entry is moved to an earlier day, so today is still open.
  await moveTodaysEntry();
  // Yesterday was closed at its last second: until noon it would otherwise still take today's payments (CASH-R60).
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 0, created_at: at(yesterday, '23:59:59') })).ok).toBe(true);
  await page.goto('/daily-cash');
  await expect(card(page)).toContainText('Still open');
  await card(page).getByRole('button', { name: 'Payments', exact: true }).click();
  const list = page.getByRole('dialog', { name: /^Online payments, / });
  await expect(list.getByRole('row')).toHaveCount(3);
  await expect(list).toContainText(uzs(616_000));
  expect(await shown(list)).toContain('e2epay');
  expect(await shown(list)).not.toContain('have changed');
  await list.getByRole('button', { name: 'Close' }).click();

  // Yesterday's answer waits while the form goes back to today.
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  await page.route(`**/api/daily-cash/online-payments?*date=${yesterday}*`, async route => { await held; await route.continue(); }, { times: 1 });
  const late = page.waitForResponse(`**/api/daily-cash/online-payments?*date=${yesterday}*`);
  await openYesterday(page);
  await expect(terminal(page)).toHaveValue('');
  await expect(card(page).getByRole('status')).toBeVisible();
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  const calendar = page.getByRole('dialog', { name: 'Select date' });
  if (yesterday.slice(0, 7) !== today.slice(0, 7)) await calendar.getByRole('button', { name: 'Next month' }).click();
  await calendar.getByRole('button', { name: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(today)), exact: true }).first().click();
  await expect(tile(page, 'Total so far')).toContainText(uzs(616_000));
  answer();
  await late.catch(() => null);
  await page.waitForTimeout(300);
  await expect(tile(page, 'Total so far')).toContainText(uzs(616_000));
});

test('CASH-R64 CASH-R67 the month by day opens a day in the form, asking first when something is typed', async ({ page }) => {
  await openDay(page);
  await openYesterday(page);
  // Nobody entered yesterday, and its payment is the first one ever.
  await expect(tile(page, 'Total')).toContainText(uzs(300_000));
  await expect(card(page)).toContainText('Nothing tells when this day was closed');
  await expect(card(page)).toContainText('Click: the first payment ever is of this day');
  await expect(card(page)).not.toContainText('Terminal in the saved entry');
  // The day before has no data, which is not 0.
  const month = page.getByRole('dialog', { name: 'Online payments by day' });
  await terminal(page).fill('5000');
  await card(page).getByRole('button', { name: 'By day' }).click();
  const row = month.getByRole('row').filter({ hasText: uzs(300_000) }).filter({ hasText: 'No entry' });
  await expect(row).toHaveCount(1);
  // Today is closed, so the list may begin with tomorrow, which opens nothing.
  const other = month.getByRole('row').filter({ hasText: 'No data' }).filter({ hasNotText: 'From the closing' }).first();
  if (Number(yesterday.slice(8, 10)) > 1) {
    await other.click();
    const discard = page.getByRole('dialog').filter({ hasText: 'Discard' });
    await expect(discard).toBeVisible();
    await expect(month).toBeHidden();
    await discard.getByRole('button', { name: 'Cancel' }).click();
    await expect(terminal(page)).toHaveValue(uzs(5_000));
    await card(page).getByRole('button', { name: 'By day' }).click();
    await other.click();
    await discard.getByRole('button', { name: /Discard/ }).click();
    await expect(tile(page, 'Total')).toContainText('No data');
    await expect(card(page)).toContainText('Data only from');
  }
  await noCountsAndNoMessages();
});

test('CASH-R68 once today is closed, what is paid next counts for tomorrow, and the card and the month say so', async ({ page }) => {
  // The fixture's entry closed today when it was saved, a moment ago.
  await openDay(page);
  await expect(card(page)).toContainText('No payments since the closing');
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const named = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(tomorrow));
  const now = { ...paymentArguments({ id: 'e2epay0009', date: today, amount: 84_000 }, 9), p_paid_at: new Date().toISOString() };
  expect(await (await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(now) })).json()).toBe('saved');
  await card(page).getByRole('button', { name: 'Refresh online payments' }).click();
  await expect(card(page)).toContainText(`${uzs(84_000)} UZS, 1 payment. They count for ${named}.`);
  await expect(tile(page, 'Total')).toContainText(uzs(616_000));

  await card(page).getByRole('button', { name: 'By day' }).click();
  const month = page.getByRole('dialog', { name: 'Online payments by day' });
  await expect(month.getByRole('row').filter({ hasText: uzs(616_000) })).not.toHaveCount(0);
  const next = month.getByRole('row').filter({ hasText: 'From the closing of the day before' });
  if (tomorrow.slice(0, 7) !== today.slice(0, 7)) {
    await expect(next).toHaveCount(0);
  } else {
    await expect(next).toContainText(uzs(84_000));
    await next.click();
    await expect(month).toBeVisible();
  }
  await noCountsAndNoMessages();
});

/** The club's day begins at this very hour, so yesterday passed its cutoff less than an hour ago; today's entry is moved to an earlier day. */
const yesterdayStillOpen = async () => {
  const hour = new Date(Date.now() + 5 * 3_600_000).getUTCHours();
  expect((await service(`clubs?id=eq.${clubs.arcade.id}`, { method: 'PATCH', body: JSON.stringify({ business_day_start_hour: hour }) })).ok).toBe(true);
  await moveTodaysEntry();
  return hour;
};
const moveTodaysEntry = async () => {
  const earlier = new Date(Date.parse(today) - 5 * 86_400_000).toISOString().slice(0, 10);
  expect((await restAs(accounts.owner, 'PATCH', `daily_cash_entries?club_id=eq.${clubs.arcade.id}&date=eq.${today}`, { date: earlier })).ok).toBe(true);
};

test('CASH-R69 today is not counted while yesterday is not closed, and the form opens yesterday, whose payments run up to now', async ({ page }) => {
  const hour = await yesterdayStillOpen();
  const now = { ...paymentArguments({ id: 'e2epay0009', date: today, amount: 84_000 }, 9), p_paid_at: new Date(Date.now() - 1_000).toISOString() };
  expect(await (await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(now) })).json()).toBe('saved');
  // Both of today's at 00:00 and the last one; yesterday's own at 00:00 too when the day begins at midnight.
  const total = 616_000 + 84_000 + (hour === 0 ? 300_000 : 0);
  const named = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(yesterday));

  await page.goto('/daily-cash');
  await expect(card(page)).toContainText(`${named} is not closed yet, so new payments still count for it.`);
  await expect(card(page)).not.toContainText('Still open');
  await terminal(page).fill('5000');
  await countButton(page).click();
  await expect(page.getByText(`Close ${named} first: it has no entry yet`)).toBeVisible();
  await expect(terminal(page)).toHaveValue(uzs(5_000));
  expect(await (await service('payment_day_counts?select=id')).json()).toEqual([]);
  // Only the entry that was moved above has one.
  expect(await (await service('payment_day_messages?select=kind')).json()).toEqual([{ kind: 'edit' }]);

  // The button opens that date, after the calendar's question about what was typed.
  const discard = page.getByRole('dialog').filter({ hasText: 'Discard' });
  const openIt = page.getByRole('button', { name: `Open ${named}` });
  await openIt.first().click();
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(terminal(page)).toHaveValue(uzs(5_000));
  await openIt.first().click();
  await discard.getByRole('button', { name: /Discard/ }).click();
  await expect(tile(page, 'Total so far')).toContainText(uzs(total));
  await expect(terminal(page)).toHaveValue('');
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(total));
  await save(page, 'Entry saved.');
  expect(await savedCounts()).toMatchObject([{ date: yesterday, total }]);

  // Closed: today can be counted, and has nothing yet.
  await page.goto('/daily-cash');
  await countButton(page).click();
  await expect(page.getByText('No online payments for this day. The amount was not changed.')).toBeVisible();
});

test('CASH-R69 saving by hand is not held up by the day before', async ({ page }) => {
  await yesterdayStillOpen();
  await page.goto('/daily-cash');
  await terminal(page).fill('5000');
  await save(page, 'Entry saved.');
  expect(await savedEntry()).toEqual({ terminal_income: 5_000, payment_count_id: null });
});

test('CASH-R70 a club without a payment group has neither the button nor the card, beside one that has both', async ({ page }) => {
  const club = page.getByRole('combobox', { name: 'Club' });
  await openDay(page);
  await expect(tile(page, 'Total')).toContainText(uzs(616_000));
  const read = page.waitForResponse(`**/api/daily-cash/online-payments?*clubId=${clubs.arena.id}*`);
  await club.selectOption({ label: clubs.arena.name });
  expect(await (await read).json()).toMatchObject({ use: 'none' });
  await expect(page.locator('#daily-cash-cash_income')).toHaveValue(uzs(dailyCash.arena.cash_income));
  await expect(card(page)).toHaveCount(0);
  await expect(countButton(page)).toHaveCount(0);
  // Terminal and Save are as they were before the feature.
  await terminal(page).fill('70000');
  await save(page);
  const [entry] = await (await restAs(accounts.owner, 'GET', `daily_cash_entries?club_id=eq.${clubs.arena.id}&date=eq.${today}&select=terminal_income,payment_count_id`)).json();
  expect(entry).toEqual({ terminal_income: 70_000, payment_count_id: null });
  // Asked for all the same, it is refused and nothing is kept.
  const refused = await page.request.post('/api/daily-cash/online-payments', { data: { clubId: clubs.arena.id, date: today } });
  expect(await refused.json()).toEqual({ status: 'no_group', flags: 0, unapproved: [] });
  expect(await (await service('payment_day_counts?select=id')).json()).toEqual([]);

  await club.selectOption({ label: clubs.arcade.name });
  await expect(countButton(page)).toBeVisible();
  await expect(tile(page, 'Total')).toContainText(uzs(616_000));
});

test('CASH-R70 while it loads there is no button, and a first read that fails says so and never holds the form', async ({ page }) => {
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  const reads = '**/api/daily-cash/online-payments?**';
  await page.route(reads, async route => { await held; await route.fulfill({ status: 500, json: { failure: 'failed' } }); });
  await openDay(page);
  await expect(countButton(page)).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await terminal(page).fill('5000');
  await save(page);
  answer();
  await expect(card(page)).toContainText('Could not load the online payments. The form works without them.');
  await expect(countButton(page)).toHaveCount(0);
  await page.unroute(reads);
  await card(page).getByRole('button', { name: 'Retry' }).click();
  await expect(tile(page, 'Total')).toContainText(uzs(616_000));
  await expect(countButton(page)).toBeVisible();
});

test.describe('as an admin', () => {
  test.use({ storageState: storageStatePath('admin') });

  test('CASH-R62 CASH-R66 the card has totals and no payments, whose rows the database does not give either', async ({ page }) => {
    await openDay(page);
    await expect(tile(page, 'Total')).toContainText(uzs(616_000));
    await expect(card(page).getByRole('button', { name: 'Payments', exact: true })).toHaveCount(0);
    expect(await (await restAs(accounts.admin, 'GET', `monitored_payments?club_id=eq.${clubs.arcade.id}&select=payment_id`)).json()).toEqual([]);
  });
});
