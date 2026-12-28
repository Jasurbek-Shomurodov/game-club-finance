// The QR field on Daily Cash (docs/plans/daily-cash-qr-field.md, CASH-R70 to R78), in a browser on the fixed fixture:
// E2E Arcade has a linked payments group with 300 000 yesterday, so the database counts its QR amount; E2E Arena has
// none, so it is typed. The field starts yesterday in both clubs: today's saved entries are from before it.
import { test, expect } from '@playwright/test';
import { dashboardAmount, open, pageText, resetDatabase, restAs, uzs } from './helpers.mjs';
import { clubs, dailyCash, expected, paymentArguments, paymentsGroup, today, yesterday } from './fixture.mjs';
import { accounts, serviceKey, supabaseUrl } from './settings.mjs';

const service = (path, init = {}) => fetch(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: { 'content-type': 'application/json', apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
const startOn = async (club, date) => { expect((await service(`clubs?id=eq.${club.id}`, { method: 'PATCH', body: JSON.stringify({ qr_income_from: date }) })).ok).toBe(true); };
const entryOf = async (club, date = yesterday) => (await (await restAs(accounts.owner, 'GET', `daily_cash_entries?club_id=eq.${club.id}&date=eq.${date}&select=id,cash_income,terminal_income,qr_income,qr_kind`)).json())[0];
const pay = async (id, amount, date) => {
  const response = await service('rpc/payments_bot_save', { method: 'POST', body: JSON.stringify(paymentArguments({ id, date, amount }, Number(id.replace(/\D/g, '')))) });
  expect(await response.json()).toBe('saved');
};

/** The owner's /start in the group with another name for its source: from now on that is a new link. */
const linkAgain = async () => {
  const telegram = 4242;
  expect((await service('owner_telegram_links', { method: 'POST', body: JSON.stringify({ user_id: accounts.owner.id, telegram_user_id: telegram }) })).ok).toBe(true);
  const response = await service('rpc/payments_bot_link_group', { method: 'POST', body: JSON.stringify({ p_chat_id: paymentsGroup.chat, p_telegram_user_id: telegram, p_club_id: clubs.arcade.id, p_word: 'click', p_label: 'Click Up' }) });
  expect(await response.json()).toMatchObject([{ status: 'changed', source: 'Click Up' }]);
};
const shiftDate = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

const qr = page => page.locator('#daily-cash-qr_income');
const note = page => page.locator('#daily-cash-qr-note');
const cash = page => page.locator('#daily-cash-cash_income');
const terminal = page => page.locator('#daily-cash-terminal_income');
const countButton = page => page.getByRole('button', { name: "Count the day's online payments" });
const save = async (page, message) => {
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(message)).toBeVisible();
};
const openDate = async (page, date) => {
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  // Two months side by side: a day near a month's edge stands in both, so the first is taken.
  const calendar = page.getByRole('dialog', { name: 'Select date' });
  if (date.slice(0, 7) !== today.slice(0, 7)) await calendar.getByRole('button', { name: 'Previous month' }).click();
  await calendar.getByRole('button', { name: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date)), exact: true }).first().click();
};
/** Yesterday's empty form of a club. */
const openYesterday = (page, club) => openEmpty(page, club, yesterday);
const openEmpty = async (page, club, date) => {
  await page.goto('/daily-cash');
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arcade.cash_income));
  if (club !== clubs.arcade) {
    await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: club.name });
    await expect(cash(page)).toHaveValue(uzs(dailyCash.arena.cash_income));
  }
  await openDate(page, date);
  await expect(cash(page)).toHaveValue('');
};

test.beforeEach(async () => {
  await resetDatabase();
  await startOn(clubs.arcade, yesterday);
  await startOn(clubs.arena, yesterday);
});

test('CASH-R71 CASH-R72 the app fills QR of a club with a payments group, and the save fixes it as income', async ({ page }) => {
  // Today's entry was saved before the field was switched on, so it has none and keeps the count under Terminal.
  await page.goto('/daily-cash');
  await expect(terminal(page)).toHaveValue(uzs(dailyCash.arcade.terminal_income));
  await expect(countButton(page)).toBeVisible();
  await expect(qr(page)).toHaveCount(0);

  await openDate(page, yesterday);
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await expect(qr(page)).toBeDisabled();
  await expect(note(page)).toContainText(`Click: ${uzs(300_000)} UZS (1 payment)`);
  await expect(countButton(page)).toHaveCount(0);
  await cash(page).fill('100000');
  await terminal(page).fill('50000');
  await save(page, 'Entry saved.');
  const saved = await entryOf(clubs.arcade);
  expect(saved).toMatchObject({ cash_income: 100_000, terminal_income: 50_000, qr_income: 300_000, qr_kind: 'auto' });

  // A payment that arrives now is seen beside the amount and never added to it, by an edit neither.
  await pay('e2epay0011', 7_000, yesterday);
  await page.reload();
  await openDate(page, yesterday);
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await expect(note(page)).toContainText(`Came later and is not in the income: ${uzs(7_000)} UZS, 1 payment.`);
  await cash(page).fill('120000');
  await save(page, 'Entry updated.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 120_000, qr_income: 300_000 });

  // Whoever names an amount is refused: the owner by the route, and with their own token by the database.
  const refused = await page.request.patch('/api/daily-cash', { data: { clubId: clubs.arcade.id, entryId: saved.id, date: yesterday, cashIncome: 1, terminalIncome: 0, cardIncome: 0, playstationIncome: 0, comment: null, qrIncome: 5 } });
  expect([refused.status(), await refused.json()]).toEqual([409, { code: 'QR_INCOME_REFUSED' }]);
  expect((await restAs(accounts.owner, 'PATCH', `daily_cash_entries?id=eq.${saved.id}`, { qr_income: 5 })).ok).toBe(false);
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 120_000, qr_income: 300_000 });
});

test('CASH-R73 the income has the QR amount on the dashboard, and a deleted day takes it away', async ({ page }) => {
  // Yesterday may be another month than the dashboard's.
  test.skip(yesterday.slice(0, 7) !== today.slice(0, 7), 'the first day of a month');
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 0, qr_kind: 'auto' })).ok).toBe(true);
  await page.goto('/daily-cash');
  await open(page, 'Dashboard');
  await expect.poll(() => dashboardAmount(page, 'Game Club Income')).toBe(uzs(expected.gameClubIncome + 450_000));
  await expect.poll(() => dashboardAmount(page, 'Total Money Left')).toBe(uzs(expected.gameClubMoneyLeft + 450_000));
  await openYesterdaySaved(page);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(uzs(450_000));
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Entry deleted.')).toBeVisible();
  // The empty form shows again what a save would count.
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await open(page, 'Dashboard');
  await expect.poll(() => dashboardAmount(page, 'Game Club Income')).toBe(uzs(expected.gameClubIncome));
});
async function openYesterdaySaved(page) {
  await page.goto('/daily-cash');
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arcade.cash_income));
  await openDate(page, yesterday);
  await expect(cash(page)).toHaveValue(uzs(100_000));
}

test('CASH-R75 payments that cannot be read never open the field and never hold up the save, which counts them itself', async ({ page }) => {
  const reads = '**/api/daily-cash/online-payments?**';
  await page.route(reads, route => route.fulfill({ status: 500, json: { failure: 'failed' } }));
  await openYesterday(page, clubs.arcade);
  await expect(note(page)).toContainText('The payments could not be read. Nothing is lost');
  await expect(qr(page)).toBeDisabled();
  await expect(qr(page)).toHaveValue('');
  await cash(page).fill('100000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ qr_income: 300_000, qr_kind: 'auto' });
  await expect(qr(page)).toHaveValue(uzs(300_000));
});

test('CASH-R75 the save never waits for a read of the payments that hangs, nor while a failed one is tried again', async ({ page }) => {
  const reads = '**/api/daily-cash/online-payments?**';
  await page.route(reads, () => {});
  await openYesterday(page, clubs.arcade);
  await expect(note(page)).toContainText('You can save now');
  await expect(qr(page)).toBeDisabled();
  await cash(page).fill('100000');
  await expect(page.getByText('Without the QR payments, which are not known yet.')).toBeVisible();
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 100_000, qr_income: 300_000, qr_kind: 'auto' });
  await expect(qr(page)).toHaveValue(uzs(300_000));

  // A read that failed, then one that hangs when the page is looked at again: it still says that it failed.
  await page.unroute(reads);
  await page.route(reads, route => route.fulfill({ status: 500, json: { failure: 'failed' } }));
  await page.reload();
  await openYesterdaySaved(page);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(note(page)).toContainText('The payments could not be read');
  await page.unroute(reads);
  const hanging = page.waitForRequest(reads);
  await page.route(reads, () => {});
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await hanging;
  await expect(note(page)).toContainText('The payments could not be read');
  await expect(page.getByRole('button', { name: 'Save Entry' })).toBeEnabled();
});

test('CASH-R75 CASH-R78 a by-hand club saved while the read hangs gets the typed field, with everything typed kept', async ({ page }) => {
  await page.route('**/api/daily-cash/online-payments?**', () => {});
  await openYesterday(page, clubs.arena);
  await expect(qr(page)).toBeDisabled();
  await cash(page).fill('100000');
  await terminal(page).fill('50000');
  await page.locator('#daily-cash-comment').fill('Two shifts');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Nothing is saved yet: the QR payments of this day are typed by hand.')).toBeVisible();
  expect(await entryOf(clubs.arena)).toBeUndefined();
  await expect(qr(page)).toBeEnabled();
  await expect(cash(page)).toHaveValue(uzs(100_000));
  await expect(terminal(page)).toHaveValue(uzs(50_000));
  await expect(page.locator('#daily-cash-comment')).toHaveValue('Two shifts');
  await qr(page).fill('45000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arena)).toMatchObject({ cash_income: 100_000, terminal_income: 50_000, qr_income: 45_000, qr_kind: 'manual' });
});

test('CASH-R75 counting again that fails again is said, and is no success', async ({ page }) => {
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 0, qr_kind: 'auto' })).ok).toBe(true);
  // The entry as it is when its payments could not be read at the save, and still cannot.
  await page.route('**/rest/v1/daily_cash_entries?**', async route => {
    const response = await route.fetch();
    const answer = await response.json();
    const uncounted = row => (row?.date === yesterday ? { ...row, qr_income: null, qr_services: null, qr_counted_from: null, qr_counted_until: null } : row);
    await route.fulfill({ response, json: Array.isArray(answer) ? answer.map(uncounted) : uncounted(answer) });
  });
  await page.route('**/api/daily-cash', route => (route.request().method() === 'PATCH' ? route.fulfill({ json: { updated: true, qrUncounted: true } }) : route.fallback()));
  await openYesterdaySaved(page);
  await page.getByRole('button', { name: 'Count again' }).click();
  await expect(page.getByText('could not be counted this time either')).toBeVisible();
  await expect(page.getByText('Entry updated.')).toHaveCount(0);
});

test('CASH-R71 CASH-R77 a club with neither Cash nor Terminal has the QR field too, so its day can be saved', async ({ page }) => {
  expect((await service(`clubs?id=eq.${clubs.arena.id}`, { method: 'PATCH', body: JSON.stringify({ enabled_payment_methods: ['card'] }) })).ok).toBe(true);
  await page.goto('/daily-cash');
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arcade.cash_income));
  await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: clubs.arena.name });
  // The saved day still shows the money it has in the methods that are off now.
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arena.cash_income));
  await openDate(page, yesterday);
  await expect(qr(page)).toBeEnabled();
  await expect(cash(page)).toHaveCount(0);
  await expect(terminal(page)).toHaveCount(0);
  await qr(page).fill('45000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arena)).toMatchObject({ cash_income: 0, terminal_income: 0, qr_income: 45_000, qr_kind: 'manual' });
});

test('CASH-R77 a club without a payments group types QR, 0 when there was none, and changes it like Terminal', async ({ page }) => {
  await openYesterday(page, clubs.arena);
  await expect(qr(page)).toBeEnabled();
  await expect(note(page)).toContainText('Type 0 if there were none.');
  await expect(page.getByRole('heading', { name: 'Online payments', exact: true })).toHaveCount(0);
  await cash(page).fill('100000');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Enter the QR payments. If there were none, type 0.')).toBeVisible();
  expect(await entryOf(clubs.arena)).toBeUndefined();
  // The database asks for it too.
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arena.id, date: yesterday, cash_income: 1, terminal_income: 0, card_income: 0, playstation_income: 0 })).ok).toBe(false);
  await qr(page).fill('0');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arena)).toMatchObject({ qr_income: 0, qr_kind: 'manual' });
  await qr(page).fill('45000');
  await save(page, 'Entry updated.');
  expect(await entryOf(clubs.arena)).toMatchObject({ cash_income: 100_000, qr_income: 45_000, qr_kind: 'manual' });
  expect(await pageText(page)).toContain(uzs(145_000));
});

test('CASH-R70 CASH-R71 CASH-R74 a day from before the group was linked is typed, with what the bot heard beside it for checking', async ({ page }) => {
  await linkAgain();
  await openYesterday(page, clubs.arcade);
  await expect(qr(page)).toBeEnabled();
  await expect(note(page)).toContainText('Type 0 if there were none.');
  await expect(page.getByText('For checking only: the QR payments of this day are typed by hand.')).toBeVisible();
  await cash(page).fill('100000');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Enter the QR payments. If there were none, type 0.')).toBeVisible();
  // The database asks for it too: never a 0 of its own.
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: yesterday, cash_income: 1, terminal_income: 0, card_income: 0, playstation_income: 0 })).ok).toBe(false);
  await qr(page).fill('450000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ qr_income: 450_000, qr_kind: 'manual' });
  await expect(page.getByText(/QR is .* more than the online payments\./)).toBeVisible();
  await expect(page.getByText('QR was typed by hand.')).toBeVisible();
});

test('CASH-R72 a day without a payment from any source says to check the bot, before and after the save', async ({ page }) => {
  const empty = shiftDate(yesterday, -1);
  await startOn(clubs.arcade, empty);
  const warning = page.getByText('No online payment reached the app this day: check the payments bot.');
  await openEmpty(page, clubs.arcade, empty);
  await expect(qr(page)).toHaveValue('0');
  await expect(warning).toBeVisible();
  await cash(page).fill('100000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade, empty)).toMatchObject({ qr_income: 0, qr_kind: 'auto' });
  await expect(warning).toBeVisible();
});

test('CASH-R78 a day that got the field after it was counted under Terminal: the refused save brings the field', async ({ page }) => {
  await startOn(clubs.arcade, null);
  await openYesterday(page, clubs.arcade);
  await expect(qr(page)).toHaveCount(0);
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await startOn(clubs.arcade, yesterday);
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('the online payments of this day now have their own QR field')).toBeVisible();
  await expect(page.getByText('Tap Count')).toHaveCount(0);
  await expect(countButton(page)).toHaveCount(0);
  await expect(qr(page)).toHaveValue(uzs(300_000));
  expect(await entryOf(clubs.arcade)).toBeUndefined();
  await terminal(page).fill('50000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ terminal_income: 50_000, qr_income: 300_000, qr_kind: 'auto' });
});

test('CASH-R78 an old count of a day that got the field is let go at Save: a Terminal amount typed anew saves the first time', async ({ page }) => {
  await page.clock.setFixedTime(Date.now());
  await startOn(clubs.arcade, null);
  await openYesterday(page, clubs.arcade);
  await countButton(page).click();
  await expect(terminal(page)).toHaveValue(uzs(300_000));
  await startOn(clubs.arcade, yesterday);
  // Old enough to be taken again at Save, which the server then refuses.
  await page.clock.setFixedTime(Date.now() + 16 * 60_000);
  const saveEntry = page.getByRole('button', { name: 'Save Entry' });
  await saveEntry.click();
  const asked = page.getByText('the online payments of this day now have their own QR field');
  await expect(asked).toBeVisible();
  await expect(qr(page)).toHaveValue(uzs(300_000));
  // Terminal still holds the counted money: it is not saved a second time beside QR.
  await saveEntry.click();
  await expect(asked).toBeVisible();
  expect(await entryOf(clubs.arcade)).toBeUndefined();
  await terminal(page).fill('50000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ terminal_income: 50_000, qr_income: 300_000, qr_kind: 'auto' });
});

test('CASH-R78 a page from before the start date: the first save is refused, shows the field and keeps what was typed', async ({ page }) => {
  await startOn(clubs.arcade, null);
  await openYesterday(page, clubs.arcade);
  await expect(countButton(page)).toBeVisible();
  await expect(qr(page)).toHaveCount(0);
  await startOn(clubs.arcade, yesterday);
  await page.getByLabel('Cash', { exact: true }).fill('20000');
  await terminal(page).fill('350000');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Nothing is saved yet: the online payments of this day now have their own QR field.')).toBeVisible();
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await expect(qr(page)).toBeDisabled();
  expect(await entryOf(clubs.arcade)).toBeUndefined();
  await terminal(page).fill('50000');
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 20_000, terminal_income: 50_000, qr_income: 300_000, qr_kind: 'auto' });
});

test('CASH-R72 a day that has only just begun says nothing of the bot before the save', async ({ page }) => {
  // Three hours without a payment, then twelve: as the server answers for an open day.
  let hours = 3;
  await page.route('**/api/daily-cash/online-payments?**', async route => {
    const answer = await (await route.fetch()).json();
    const from = Date.now() - hours * 3_600_000;
    await route.fulfill({ json: answer.date !== today ? answer : { ...answer, use: 'linked', count: 0, total: 0, services: [{ name: 'Click', firstDate: null, count: 0, total: 0 }], range: { from: new Date(from).toISOString(), until: new Date(from + hours * 3_600_000).toISOString() }, qr: { kind: 'auto', late: null } } });
  });
  // Of the club whose money of today nobody has spent yet, so its entry can go.
  const { id } = await entryOf(clubs.arena, today);
  expect((await restAs(accounts.owner, 'DELETE', `daily_cash_entries?id=eq.${id}`)).ok).toBe(true);
  await page.goto('/daily-cash');
  await expect(cash(page)).toHaveValue(uzs(dailyCash.arcade.cash_income));
  await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: clubs.arena.name });
  await expect(qr(page)).toHaveValue('0');
  await expect(note(page)).toContainText('Click: no payments');
  const warning = page.getByText('No online payment reached the app this day');
  await expect(warning).toHaveCount(0);
  hours = 12;
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect(warning).toBeVisible();
});

test('CASH-R78 a typed amount stays when the day turns automatic on a return to the tab, until Save names it', async ({ page }) => {
  const reads = '**/api/daily-cash/online-payments?**';
  await page.route(reads, async route => { const answer = await (await route.fetch()).json(); await route.fulfill({ json: { ...answer, use: 'none', qr: answer.qr && { kind: 'manual', late: null } } }); });
  await openYesterday(page, clubs.arcade);
  await cash(page).fill('100000');
  await qr(page).fill('450000');
  await page.unroute(reads);
  const read = page.waitForResponse(reads);
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await read;
  // The new answer is on the page: its card says so.
  await expect(page.getByText('They are part of the income in the QR field, not in Terminal.')).toBeVisible();
  await expect(qr(page)).toHaveValue(uzs(450_000));
  await expect(qr(page)).toBeEnabled();
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(`The ${uzs(450_000)} UZS you typed was not used.`)).toBeVisible();
  expect(await entryOf(clubs.arcade)).toBeUndefined();
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 100_000, qr_income: 300_000, qr_kind: 'auto' });
});

test('CASH-R78 a day the app counts by the time it is saved: the typed amount is refused and named, and the next save counts', async ({ page }) => {
  // What the page read before the group's bot was known: nobody counts, so the field is typed.
  const reads = '**/api/daily-cash/online-payments?**';
  await page.route(reads, async route => { const answer = await (await route.fetch()).json(); await route.fulfill({ json: { ...answer, qr: answer.qr && { kind: 'manual', late: null } } }); });
  await openYesterday(page, clubs.arcade);
  await cash(page).fill('100000');
  await qr(page).fill('45000');
  await page.unroute(reads);
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText(`The ${uzs(45_000)} UZS you typed was not used.`)).toBeVisible();
  expect(await entryOf(clubs.arcade)).toBeUndefined();
  // What was typed elsewhere stays, and the field follows the database.
  await expect(cash(page)).toHaveValue(uzs(100_000));
  await expect(qr(page)).toHaveValue(uzs(300_000));
  await expect(qr(page)).toBeDisabled();
  await save(page, 'Entry saved.');
  expect(await entryOf(clubs.arcade)).toMatchObject({ cash_income: 100_000, qr_income: 300_000, qr_kind: 'auto' });
});
