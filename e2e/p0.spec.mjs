// P0 cases from .claude/skills/qa/references/cases.md, run in a browser on the fixed fixture (e2e/fixture.mjs)
// against the app's own schema, RLS and RPCs in PGlite (e2e/fake-supabase.mjs). Each test names its catalog cases.
// Expected figures are worked out from the fixture, never read off the screen.
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { test, expect } from '@playwright/test';
import { englishCookie, expectDashboardAmount, expectGameClubExpenses, open, openCommandPalette, pageText, resetDatabase, restAs, signIn, uzs, openTab } from './helpers.mjs';
import { clubs, dailyCash, debts, expected, expenses, products, purchase, today } from './fixture.mjs';
import { accounts, appUrl, pendingAccount, serviceKey, storageStatePath, supabaseUrl } from './settings.mjs';

test.beforeEach(async () => { await resetDatabase(); });

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [{ name: englishCookie.name, value: englishCookie.value, domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] } });

  test('AUTH-001 a visitor is sent to /login with no club data, and signing in opens the dashboard', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const leaked = [];
    page.on('response', async response => {
      if (!response.url().includes('/rest/v1/')) return;
      const body = await response.text().catch(() => '');
      if (body.includes(clubs.arcade.id)) leaked.push(response.url());
    });
    // The test database publishes no brand, so / opens the sign-in flow. The public pages' cache is keyed by the
    // database (publicShowcase.ts), so a brand cached on this Mac from the real database cannot answer here.
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/debts');
    await expect(page).toHaveURL(/\/login\?next=%2Fdebts$/);
    expect(await page.content()).not.toContain('E2E Alibek');
    await signIn(page, accounts.owner);
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(leaked).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test('DASH-001 the dashboard headline figures equal the fixture arithmetic', async ({ page }) => {
  await page.goto('/');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);
  await expectDashboardAmount(page, 'Game Club Net Profit', expected.gameClubNetProfit);
  await expectGameClubExpenses(page, expected.gameClubExpenses);
  // Profit counts new debts as income; money left counts only cash collected, including debt payments.
  await expectDashboardAmount(page, 'Total Money Left', expected.gameClubMoneyLeft);
  await expectDashboardAmount(page, 'Active Debts', expected.activeDebts);
  await expectDashboardAmount(page, 'Bar Sales', expected.barSales);
  // Accounting profit and cash left are different numbers: bar money left deducts the purchase, not the cost of goods.
  await expectDashboardAmount(page, /Bar left for [^\n]+/, expected.barSales - expected.stockPurchaseCost);
  // The last headline tile is the reserve's balance, a link to its page; the bar's profit lives in its glance card.
  await expectDashboardAmount(page, 'In the reserve', 0);
  await expect(page.locator('#main-content a[href="/reserve"]')).toHaveCount(1);
  expect(await pageText(page)).not.toContain('Bar Net Profit');
});

test('INC-001 XAPP-001 editing the day\'s cash entry moves every game club total once', async ({ page }) => {
  await page.goto('/daily-cash');
  await expect(page.getByRole('heading', { name: 'Daily Cash Entry', level: 1 })).toBeVisible();
  const cash = page.locator('#daily-cash-cash_income');
  await expect(cash).toHaveValue(uzs(dailyCash.arcade.cash_income));
  await cash.fill(String(dailyCash.arcade.cash_income + 100_000));
  await expect(cash).toHaveValue(uzs(dailyCash.arcade.cash_income + 100_000));
  const writes = [];
  // A correction goes through /api/daily-cash so the club group is told; nothing writes the table from the browser.
  page.on('request', request => {
    if (['POST', 'PATCH'].includes(request.method()) && (request.url().includes('/rest/v1/daily_cash_entries') || request.url().endsWith('/api/daily-cash'))) writes.push(`${request.method()} ${request.url()}`);
  });
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await expect(page.getByText('Entry updated.')).toBeVisible();
  expect(writes).toEqual([expect.stringMatching(/^PATCH .*\/api\/daily-cash$/)]);
  await open(page, 'Dashboard');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome + 100_000);
  await expectDashboardAmount(page, 'Game Club Net Profit', expected.gameClubNetProfit + 100_000);
  await expectDashboardAmount(page, 'Total Money Left', expected.gameClubMoneyLeft + 100_000);
  await expectGameClubExpenses(page, expected.gameClubExpenses);
});

test('EXP-001 XAPP-001 an expense saves once and lowers net profit by its amount', async ({ page }) => {
  await page.goto('/reports');
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register Expense' });
  await dialog.locator('#expense-amount').fill('25000');
  await expect(dialog.locator('#expense-amount')).toHaveValue('25 000');
  await dialog.locator('#expense-category').selectOption('cleaning');
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/expenses')) posts.push(request.url()); });
  // A note of fewer than 3 words is refused with a popup, before any request.
  await dialog.locator('#expense-comment').fill('cleaning');
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  const notePopup = page.getByRole('dialog', { name: 'Please add a note' });
  await expect(notePopup).toContainText('So far: 1 of 3 words.');
  await notePopup.getByRole('button', { name: 'Write the note' }).click();
  await expect(dialog.getByText('Write at least 3 words (1 of 3)')).toBeVisible();
  expect(posts).toHaveLength(0);
  await dialog.locator('#expense-comment').fill('Cleaning service for both halls');
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(posts).toHaveLength(1);
  const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,category,payment_source&club_id=eq.${clubs.arcade.id}&date=eq.${today}&order=created_at.asc`)).json();
  expect(rows).toHaveLength(expenses.length + 1);
  expect(rows.at(-1)).toEqual({ amount: 25000, category: 'cleaning', payment_source: 'game_club' });
  await open(page, 'Dashboard');
  await expectGameClubExpenses(page, expected.gameClubExpenses + 25_000);
  await expectDashboardAmount(page, 'Game Club Net Profit', expected.gameClubNetProfit - 25_000);
  await expectDashboardAmount(page, 'Total Money Left', expected.gameClubMoneyLeft - 25_000);
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);
});

test('EXP-010 a Game Club expense can be paid from PlayStation money, a Bar expense cannot', async ({ page }) => {
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register Expense' });
  await dialog.locator('#expense-amount').fill('25000');
  const playstation = dialog.getByRole('radio', { name: 'PlayStation' });
  await playstation.click();
  await expect(playstation).toHaveAttribute('aria-checked', 'true');
  // Bar money has no PlayStation method, so the choice falls back to the club's default.
  await dialog.getByRole('radio', { name: 'Bar Money' }).click();
  await expect(playstation).toBeHidden();
  // Bar money pays only for cleaning, food/drinks and hot dog ingredients.
  await expect(dialog.locator('#expense-category option:not([disabled])')).toHaveText(['Cleaning', 'Food / Drinks', 'Hot dogs']);
  await dialog.getByRole('radio', { name: 'Game Club Money' }).click();
  await playstation.click();
  // No category yet: the expense cannot be saved.
  await expect(dialog.getByRole('button', { name: 'Save Expense' })).toBeDisabled();
  await dialog.locator('#expense-category').selectOption('repair');
  await dialog.locator('#expense-comment').fill('New controller for the console');
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,payment_method,payment_source&club_id=eq.${clubs.arcade.id}&date=eq.${today}&order=created_at.asc`)).json();
  expect(rows.at(-1)).toEqual({ amount: 25000, payment_method: 'playstation', payment_source: 'game_club' });
  await open(page, 'Dashboard');
  await expectGameClubExpenses(page, expected.gameClubExpenses + 25_000);
});

test('EXP-011 an expense paid from the reserve USD account asks no rate, counts the dollars at what they cost, up to the dollars held', async ({ page }) => {
  const bought = await restAs(accounts.owner, 'POST', 'rpc/record_money_exchange', {
    p_id: crypto.randomUUID(), p_club_id: clubs.arcade.id, p_date: today, p_from_method: 'cash', p_to_method: 'usd',
    p_from_amount: 1_000_000, p_rate: 12_500, p_comment: 'Cash moved into dollars for parts',
  });
  expect(bought.ok).toBe(true);
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register Expense' });
  // Dollars are the reserve's own money, apart from Game Club and Bar: only the reserve offers its USD account.
  await expect(dialog.getByRole('radio', { name: /USD account/ })).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Reserve', exact: true }).click();
  const accountPicker = dialog.getByRole('radiogroup', { name: 'Account' });
  await expect(accountPicker.getByRole('radio', { name: /UZS account/ })).toBeVisible();
  const dollars = accountPicker.getByRole('radio', { name: /USD account/ });
  await expect(dollars).toContainText('$80');
  await dollars.click();
  // Only the dollars are asked: the market rate has nothing to do with dollars already bought.
  await expect(dialog.locator('#expense-usd-rate')).toHaveCount(0);
  await expect(dialog.getByText('Exchange rate')).toHaveCount(0);
  await dialog.locator('#expense-amount').fill('100');
  await expect(dialog.getByText('Only $80 is left in this payment method.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save Expense' })).toBeDisabled();
  await dialog.locator('#expense-amount').fill('20');
  // $80 cost 1 000 000: 12 500 a dollar.
  await expect(dialog.getByText(`Counted as about ${uzs(250_000)} UZS in expenses`)).toBeVisible();
  await dialog.locator('#expense-category').selectOption('repair');
  await dialog.locator('#expense-comment').fill('Spare parts bought abroad in dollars');
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/expenses')) posts.push(request.postDataJSON()); });
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ paymentMethod: 'usd', usdAmount: 20 });
  expect(posts[0]).not.toHaveProperty('usdRate');
  expect(posts[0]).not.toHaveProperty('amount');
  // The database priced the row at what the dollars cost.
  const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,payment_method,usd_amount,usd_rate&club_id=eq.${clubs.arcade.id}&date=eq.${today}&order=created_at.asc`)).json();
  expect(rows.at(-1)).toEqual({ amount: 250000, payment_method: 'usd', usd_amount: 20, usd_rate: 12500 });
});

test('EXP-015 a UZS-account purchase priced in dollars fills the sums from dollars × rate and is saved in sums only', async ({ page }) => {
  // The latest exchange gives the converter its starting rate.
  const bought = await restAs(accounts.owner, 'POST', 'rpc/record_money_exchange', {
    p_id: crypto.randomUUID(), p_club_id: clubs.arcade.id, p_date: today, p_from_method: 'cash', p_to_method: 'usd',
    p_from_amount: 125_000, p_rate: 12_500, p_comment: 'Cash moved into dollars for parts',
  });
  expect(bought.ok).toBe(true);
  await page.goto('/reports');
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  await page.reload();
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register Expense' });
  const priceInDollars = dialog.getByRole('checkbox', { name: /^Price in dollars/ });
  // Only the reserve's UZS account converts: not Game Club money, not the USD account.
  await expect(priceInDollars).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Reserve', exact: true }).click();
  const accountPicker = dialog.getByRole('radiogroup', { name: 'Account' });
  await accountPicker.getByRole('radio', { name: /USD account/ }).click();
  await expect(priceInDollars).toHaveCount(0);
  await accountPicker.getByRole('radio', { name: /UZS account/ }).click();
  await priceInDollars.check();
  await expect(dialog.locator('#expense-dollar-rate')).toHaveValue(uzs(12_500));
  await dialog.locator('#expense-dollar-price').fill('10');
  await expect(dialog.locator('#expense-amount')).toHaveValue(uzs(125_000));
  // Turning it off hides the dollars and the rate and keeps the sums.
  await priceInDollars.uncheck();
  await expect(dialog.locator('#expense-dollar-price')).toHaveCount(0);
  await expect(dialog.locator('#expense-amount')).toHaveValue(uzs(125_000));
  await dialog.locator('#expense-category').selectOption('repair');
  await dialog.locator('#expense-comment').fill('Spare parts priced in dollars, paid in sums');
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/expenses')) posts.push(request.postDataJSON()); });
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ amount: 125000, paymentMethod: 'cash', fromReserve: true });
  expect(posts[0]).not.toHaveProperty('usdAmount');
  expect(posts[0]).not.toHaveProperty('usdRate');
  // An ordinary reserve purchase in sums: nothing about dollars is stored.
  const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,payment_method,paid_from_reserve,usd_amount,usd_rate&club_id=eq.${clubs.arcade.id}&date=eq.${today}&order=created_at.asc`)).json();
  expect(rows.at(-1)).toEqual({ amount: 125000, payment_method: 'cash', paid_from_reserve: true, usd_amount: null, usd_rate: null });
});

test('EXP-008 a planned expense is set up in Settings, picked in the expense form and compared in Financial analysis', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Add planned expense' }).click();
  const presetDialog = page.getByRole('dialog', { name: 'Add planned expense' });
  await presetDialog.locator('#expense-preset-name').fill('iCafe');
  await presetDialog.locator('#expense-preset-category').selectOption('equipment');
  await presetDialog.getByRole('radio', { name: 'Cash' }).click();
  await presetDialog.locator('#expense-preset-amount').fill('500000');
  await expect(presetDialog.locator('#expense-preset-amount')).toHaveValue('500 000');
  await presetDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Planned expense saved')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Planned expenses' }).getByText('iCafe')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Planned expenses' }).getByText('Cash')).toBeVisible();

  await page.goto('/reports');
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register Expense' });
  await dialog.getByRole('radio', { name: 'iCafe' }).click();
  await expect(dialog.locator('#expense-category')).toHaveValue('equipment');
  await expect(dialog.locator('#expense-category')).toBeDisabled();
  // The plan's usual method is preselected.
  await expect(dialog.getByRole('radio', { name: 'Cash' })).toBeChecked();
  await expect(dialog.locator('#expense-amount')).toHaveAttribute('placeholder', uzs(500_000));
  await dialog.locator('#expense-amount').fill('650000');
  await dialog.locator('#expense-comment').fill('New iCafe licence for all computers');
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  const [linked] = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,category,preset_id&club_id=eq.${clubs.arcade.id}&preset_id=not.is.null`)).json();
  expect(linked).toMatchObject({ amount: 650000, category: 'equipment' });

  const month = today.slice(0, 7);
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  await page.goto(`/financial-analysis?from=${month}-01&to=${month}-${lastDay}`);
  const plan = page.getByRole('region', { name: 'Game Club' }).filter({ hasText: 'iCafe' });
  await expect(plan).toContainText(`${uzs(650_000)} of ${uzs(500_000)}`);
  await expect(plan).toContainText(`+${uzs(150_000)}`);
  // The payment history: this month's cell holds what was paid and opens the month's payments of the plan.
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const historyCell = page.getByRole('link', { name: new RegExp(`^iCafe, ${monthLabel}: ${uzs(650_000)} `) });
  await expect(historyCell).toHaveText('650K');
  await expect(historyCell).toHaveAttribute('href', `/reports?from=${month}-01&to=${month}-${lastDay}&category=expense%3Aequipment&source=game_club`);

  // With a payment linked, the plan keeps its category and money source (093); the amount stays editable.
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Edit iCafe' }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit planned expense' });
  await expect(editDialog.locator('#expense-preset-category')).toBeDisabled();
  await expect(editDialog.locator('#expense-preset-amount')).toBeEnabled();
});

test('EXP-009 an owner moves an expense to another date from Entry details', async ({ page }) => {
  const [cleaning] = expenses;
  // The 1st of this month, or of last month when today is the 1st; never after today.
  const [year, month, day] = today.split('-').map(Number);
  const target = day > 1 ? `${today.slice(0, 7)}-01` : new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  const targetLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${target}T00:00:00Z`));
  await page.goto('/reports');
  await page.getByText(cleaning.comment).click();
  const details = page.getByRole('dialog', { name: 'Entry details' });
  await details.getByRole('button', { name: 'Date', exact: true }).click();
  // Two months side by side: a day near a month's edge stands in both, so the first is taken.
  const calendar = page.getByRole('dialog', { name: 'Select date' });
  if (day === 1) await calendar.getByRole('button', { name: 'Previous month' }).click();
  await calendar.getByRole('button', { name: targetLabel, exact: true }).first().click();
  // The fixture's cash arrives today: on the target date there is none yet, and a
  // method never goes negative on any day (146), so the move is refused.
  await expect(details.getByRole('alert')).toHaveText('This payment method does not hold enough money for this expense.');
  let [row] = await (await restAs(accounts.owner, 'GET', `expenses?select=date&id=eq.${cleaning.id}`)).json();
  expect(row.date).toBe(today);

  // With the target day's own cash collected, the same move goes through.
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', {
    club_id: clubs.arcade.id, date: target, cash_income: cleaning.amount, terminal_income: 0, card_income: 0, playstation_income: 0,
  })).ok).toBe(true);
  await details.getByRole('button', { name: 'Date', exact: true }).click();
  if (day === 1) await calendar.getByRole('button', { name: 'Previous month' }).click();
  await calendar.getByRole('button', { name: targetLabel, exact: true }).first().click();
  await expect(page.getByText('Date changed')).toBeVisible();
  [row] = await (await restAs(accounts.owner, 'GET', `expenses?select=date&id=eq.${cleaning.id}`)).json();
  expect(row.date).toBe(target);
});

test('EXP-012 an owner moves an expense to another category from Entry details', async ({ page }) => {
  const [cleaning] = expenses;
  await page.goto('/reports');
  await page.getByText(cleaning.comment).click();
  const details = page.getByRole('dialog', { name: 'Entry details' });
  await details.getByRole('combobox', { name: 'Category' }).selectOption('marketing');
  await expect(page.getByText('Category changed')).toBeVisible();
  const [row] = await (await restAs(accounts.owner, 'GET', `expenses?select=category&id=eq.${cleaning.id}`)).json();
  expect(row.category).toBe('marketing');
});

test('EXP-014 an owner changes a salary payment\'s method from Entry details', async ({ page }) => {
  const employee = crypto.randomUUID();
  const entry = crypto.randomUUID();
  expect((await restAs(accounts.owner, 'POST', 'rpc/save_salary_employee', {
    p_club_id: clubs.arcade.id, p_employee_id: employee, p_name: 'E2E Izzat', p_job_title: '',
    p_effective_date: today, p_salary_type: 'daily', p_amount: 100000, p_kpi_percent: 0, p_active: true,
  })).ok).toBe(true);
  expect((await restAs(accounts.owner, 'POST', 'rpc/record_salary_entry_with_status', {
    p_club_id: clubs.arcade.id, p_employee_id: employee, p_request_id: entry, p_date: today,
    p_kind: 'payment', p_amount: 50000, p_comment: '', p_payment_method: 'cash', p_payment_source: 'game_club',
  })).ok).toBe(true);
  await page.goto('/reports');
  await page.getByText('E2E Izzat').click();
  const details = page.getByRole('dialog', { name: 'Entry details' });
  await expect(details.getByRole('combobox', { name: 'Category' })).toHaveCount(0);
  await details.getByRole('combobox', { name: 'Payment method' }).selectOption('terminal');
  await expect(page.getByText('Payment method updated')).toBeVisible();
  const [salary] = await (await restAs(accounts.owner, 'GET', `salary_entries?select=payment_method&id=eq.${entry}`)).json();
  const [expense] = await (await restAs(accounts.owner, 'GET', `expenses?select=payment_method&salary_entry_id=eq.${entry}`)).json();
  expect([salary.payment_method, expense.payment_method]).toEqual(['terminal', 'terminal']);
});

test('EXP-013 an owner deletes an expense from the Reports list', async ({ page }) => {
  const [cleaning] = expenses;
  await page.goto('/reports');
  await page.getByRole('button', { name: /^Delete: Cleaning · / }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete' });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(/entry deleted/i)).toBeVisible();
  await expect(page.getByText(cleaning.comment)).toHaveCount(0);
  expect(await (await restAs(accounts.owner, 'GET', `expenses?select=id&id=eq.${cleaning.id}`)).json()).toEqual([]);
});

test('HIST-001 a deleted expense stays readable in the owner\'s edit history', async ({ page }) => {
  const [cleaning] = expenses;
  const deleted = await restAs(accounts.owner, 'DELETE', `expenses?id=eq.${cleaning.id}&club_id=eq.${clubs.arcade.id}`);
  expect(await deleted.json()).toHaveLength(1);
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Edit history', level: 1 })).toBeVisible();
  const entry = page.getByRole('listitem').filter({ hasText: cleaning.comment });
  await expect(entry).toContainText('Deleted');
  await expect(entry).toContainText('Expense');
  await expect(entry).toContainText(uzs(cleaning.amount));
  await expect(entry).toContainText(accounts.owner.name);
  // A bar record shows from its creation; a money entry (the fixture's debt) only once it is edited or deleted.
  const product = page.getByRole('listitem').filter({ hasText: 'Created' }).filter({ hasText: products.snickers.name });
  await expect(product).toContainText('Product');
  await expect(product).toContainText(uzs(products.snickers.sale_price));
  await expect(page.getByRole('listitem').filter({ hasText: debts[0].person_name })).toHaveCount(0);
  await page.getByRole('radiogroup', { name: 'Area' }).getByRole('radio', { name: 'Bar' }).click();
  await expect(product).toHaveCount(1);
  await expect(entry).toHaveCount(0);
  // The history is append-only: not even the owner can erase it through the API.
  await restAs(accounts.owner, 'DELETE', `entry_audit_logs?club_id=eq.${clubs.arcade.id}`);
  expect(await (await restAs(accounts.owner, 'GET', `entry_audit_logs?select=id&club_id=eq.${clubs.arcade.id}&table_name=eq.expenses&action=neq.insert`)).json()).toHaveLength(1);
});

test('DASH-009 a payment in a money-flow category opens its details, from the list and from the chart', async ({ page }) => {
  const [cleaning] = expenses;
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Cleaning' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Cleaning' });
  // From the Payments list: the payment's details, then Back to the category.
  await dialog.getByRole('listitem').getByRole('button', { name: new RegExp(cleaning.comment) }).click();
  await expect(dialog.getByText('Date and time')).toBeVisible();
  await expect(dialog.getByText(cleaning.comment)).toBeVisible();
  await expect(dialog.getByText(uzs(cleaning.amount))).toBeVisible();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog.getByText('Payments')).toBeVisible();
  // From the chart: the comment's flow opens the same details.
  await dialog.getByRole('button', { name: `Open ${cleaning.comment}` }).click();
  await expect(dialog.getByText('Date and time')).toBeVisible();
});

test('STOCK-001 STOCK-002 STOCK-003 STOCK-017 a closing count and a purchase go through the atomic RPCs and agree with the stock math, and an empty bar till buys nothing', async ({ page }) => {
  await page.goto('/stock-purchase');
  await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: clubs.arena.name });
  await expect(page.getByRole('heading', { name: 'Stock Purchase', level: 1 })).toBeVisible();
  await page.locator('#purchase-product').selectOption({ label: products.water.name });
  await page.locator('#purchase-quantity').fill('10');
  await page.locator('#purchase-cost').fill(String(products.water.cost_price));
  const rpcs = [];
  page.on('request', request => { if (request.method() === 'POST' && /\/rest\/v1\/rpc\/(record_stock_purchase|save_closing_stock_counts)$/.test(request.url())) rpcs.push(request.url().split('/').pop()); });
  // Nothing is sold yet, so the bar till is empty: the form says why and stops, and the database refuses it too (PUR-R50).
  await expect(page.getByText('In the bar till: 0 UZS on this day.')).toBeVisible();
  await expect(page.getByText(/^The bar till holds less than this on that day\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record Purchase' })).toBeDisabled();
  const refused = await restAs(accounts.owner, 'POST', 'rpc/record_stock_purchase', { p_club_id: clubs.arena.id, p_date: today, p_product_id: products.water.id, p_quantity: 10, p_cost_price: products.water.cost_price });
  expect((await refused.json()).hint).toBe('INSUFFICIENT_BALANCE');

  // Purchases and the closing count are two tabs of the Bar section.
  await openTab(page, 'Closing Stock');
  const closingInput = page.getByRole('textbox', { name: `Closing Stock · ${products.water.name}` });
  await expect(closingInput).toBeVisible();
  // 60 on hand, 55 counted: 5 sold for 20 000, now in the till.
  await closingInput.fill('55');
  await page.getByRole('button', { name: 'Save Stock Counts' }).click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();

  // The day is still open: 10 bought for 18 000 join the saved count.
  await openTab(page, 'Stock Purchase');
  await page.locator('#purchase-product').selectOption({ label: products.water.name });
  await page.locator('#purchase-quantity').fill('10');
  await page.locator('#purchase-cost').fill(String(products.water.cost_price));
  await expect(page.getByText(`In the bar till: ${uzs(5 * products.water.sale_price)} UZS on this day.`)).toBeVisible();
  await page.getByRole('button', { name: 'Record Purchase' }).click();
  await expect(page.getByText('Purchase recorded')).toBeVisible();
  await expect(page.getByText(`In the bar till: ${uzs(5 * products.water.sale_price - 10 * products.water.cost_price)} UZS on this day.`)).toBeVisible();
  const [product] = await (await restAs(accounts.owner, 'GET', `products?select=current_stock,cost_price&id=eq.${products.water.id}`)).json();
  expect(Number(product.current_stock)).toBe(products.water.current_stock - 5 + 10);
  expect(Number(product.cost_price)).toBe(products.water.cost_price);
  expect(rpcs).toEqual(['save_closing_stock_counts', 'record_stock_purchase']);
  const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=previous_stock,added_today,closing_stock,sold_quantity,sale_price,cost_price,bar_income,bar_cost&club_id=eq.${clubs.arena.id}&product_id=eq.${products.water.id}&date=eq.${today}`)).json();
  expect(Object.fromEntries(Object.entries(count).map(([key, value]) => [key, Number(value)]))).toEqual({
    previous_stock: 60, added_today: 10, closing_stock: 65, sold_quantity: 5, sale_price: products.water.sale_price, cost_price: products.water.cost_price,
    bar_income: 5 * products.water.sale_price, bar_cost: 5 * products.water.cost_price,
  });
  await open(page, 'Dashboard');
  await expectDashboardAmount(page, 'Bar Sales', 5 * products.water.sale_price);
  await expectDashboardAmount(page, 'Inventory Value', 65 * products.water.cost_price);
  await expectDashboardAmount(page, 'Game Club Income', expected.arenaGameClubIncome);
});

test('STOCK-018 a made-to-order product with a tech card takes its ingredients out of stock and costs what they cost', async ({ page }) => {
  // The owner adds the ingredient first, with no sale price: grams get their stock and cost from a purchase.
  await page.goto('/products');
  await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: clubs.arena.name });
  await page.getByRole('button', { name: 'Add Product' }).click();
  let form = page.getByRole('dialog');
  await form.locator('#product-name').fill('E2E Sugar');
  await form.locator('#is_ingredient').check();
  await form.locator('#product-unit').selectOption('g');
  await expect(form.locator('#product-sale-price')).toBeDisabled();
  await expect(form.locator('#product-cost-price')).toBeDisabled();
  await expect(form.locator('#product-current-stock')).toBeDisabled();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  // Five waters sold put 20 000 in the till; 1 000 g for 12 500 in all is bought from it, at exactly 12.5 a gram.
  await openTab(page, 'Closing Stock');
  await page.getByRole('textbox', { name: `Closing Stock · ${products.water.name}` }).fill('55');
  await page.getByRole('button', { name: 'Save Stock Counts' }).click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();
  await openTab(page, 'Stock Purchase');
  await page.locator('#purchase-product').selectOption({ label: 'E2E Sugar' });
  await page.locator('#purchase-quantity').fill('1000');
  await expect(page.locator('#purchase-cost')).toHaveCount(0);
  await page.locator('#purchase-total').fill('20001');
  await expect(page.getByRole('button', { name: 'Record Purchase' })).toBeDisabled();
  await page.locator('#purchase-total').fill('12500');
  await expect(page.getByText('12,5 UZS per g')).toBeVisible();
  await page.getByRole('button', { name: 'Record Purchase' }).click();
  await expect(page.getByText('Purchase recorded')).toBeVisible();
  await expect(page.getByText(`In the bar till: ${uzs(7_500)} UZS on this day.`)).toBeVisible();
  const [bought] = await (await restAs(accounts.owner, 'GET', `stock_purchases?select=quantity,cost_price,products!inner(name)&products.name=eq.E2E%20Sugar`)).json();
  expect([Number(bought.quantity), Number(bought.cost_price)]).toEqual([1000, 12.5]);

  // Then the coffee, made to order, with its card in the same form.
  await openTab(page, 'Products');
  await page.getByRole('button', { name: 'Add Product' }).click();
  form = page.getByRole('dialog');
  await form.locator('#product-name').fill('E2E Coffee');
  await form.locator('#product-sale-price').fill('12000');
  await form.locator('#made_to_order').check();
  await form.getByRole('button', { name: 'Add ingredient' }).click();
  await form.getByRole('combobox', { name: 'Ingredient 1' }).selectOption({ label: 'E2E Sugar' });
  await form.getByRole('textbox', { name: 'Amount · E2E Sugar' }).fill('80');
  await expect(form.getByText('Stock is enough for 12.')).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  // Staff enter only what was sold; the sheet and the saved day agree on the rest. More than the sugar covers is refused
  // with what to do about it, and what was typed stays.
  await openTab(page, 'Closing Stock');
  const sold = page.getByRole('textbox', { name: 'Sold Qty · E2E Coffee' });
  await sold.fill('13');
  await page.getByRole('button', { name: 'Save Stock Counts' }).click();
  await expect(page.getByText(/^Not enough E2E Sugar for these sales/).first()).toBeVisible();
  await sold.fill('3');
  const ingredients = page.getByRole('region', { name: 'Ingredients' });
  await expect(ingredients.getByRole('row', { name: /E2E Sugar/ })).toContainText('760');
  await page.getByRole('button', { name: 'Save Stock Counts' }).click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();

  const counts = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=sold_quantity,recipe_used_quantity,closing_stock,cost_price,bar_income,bar_cost,products(name)&club_id=eq.${clubs.arena.id}&date=eq.${today}`)).json();
  const saved = name => Object.fromEntries(Object.entries(counts.find(row => row.products.name === name)).filter(([key]) => key !== 'products').map(([key, value]) => [key, Number(value)]));
  expect(saved('E2E Coffee')).toEqual({ sold_quantity: 3, recipe_used_quantity: 0, closing_stock: 0, cost_price: 1_000, bar_income: 36_000, bar_cost: 3_000 });
  expect(saved('E2E Sugar')).toEqual({ sold_quantity: 0, recipe_used_quantity: 240, closing_stock: 760, cost_price: 12.5, bar_income: 0, bar_cost: 0 });

  // Today's coffees used the sugar, so it cannot be deleted before tomorrow, not even out of the card.
  await openTab(page, 'Products');
  await page.getByRole('button', { name: 'Edit: E2E Coffee' }).click();
  await form.getByRole('button', { name: 'Remove E2E Sugar' }).click();
  await expect(form.locator('#product-cost-price')).toHaveValue(uzs(1_000));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  const [coffee] = await (await restAs(accounts.owner, 'GET', `products?select=cost_price&name=eq.E2E%20Coffee`)).json();
  expect(Number(coffee.cost_price)).toBe(1_000);
  await page.getByRole('button', { name: 'Edit: E2E Sugar' }).click();
  await form.getByRole('button', { name: 'Delete Product' }).click();
  await page.getByRole('dialog', { name: 'Delete Product' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(form.getByText(/^Today’s saved sales used this ingredient/)).toBeVisible();
});

test('STOCK-008 a write-off removes units from closing stock without a sale, keeps sales saved elsewhere, charges its cost to bar profit and shows in Reports', async ({ page }) => {
  // E2E Arcade saved today's count in the fixture: cola closes at 62 with 12 sold.
  await page.goto('/closing-stock');
  await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
  // Another device saves 3 more colas sold after this page loaded (12 -> 15).
  const later = await restAs(accounts.owner, 'POST', 'rpc/save_closing_stock_counts', {
    p_club_id: clubs.arcade.id,
    p_date: today,
    p_counts: [{ product_id: products.cola.id, closing_stock: expected.colaStock - 3, sold_quantity: 15, giveaway_quantity: 0 }],
  });
  expect(later.status).toBe(200);
  const rpcs = [];
  page.on('request', request => { if (request.method() === 'POST' && /\/rest\/v1\/rpc\/(record_stock_write_off|record_stock_count|record_stock_count_with_sales|save_closing_stock_counts)$/.test(request.url())) rpcs.push(request.url().split('/').pop()); });
  await page.getByRole('button', { name: 'Write-off' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#write-off-product').selectOption(products.cola.id);
  // The dialog asks what was counted; only expired units are entered as a number taken off.
  await expect(dialog.getByRole('textbox', { name: 'How many are there now (pcs)' })).toHaveValue('');
  await expect(dialog.getByRole('radio')).toHaveText(['Counted stock', 'Expired or spoiled']);
  // A count goes with the day's sales, filled in with the saved ones; units thrown away do not.
  const soldToday = dialog.getByRole('textbox', { name: 'Sold today so far (pcs)' });
  // 12 or 15: the sheet may have been read before the later save or after it.
  await expect(soldToday).toHaveValue(/^1[25]$/);
  await dialog.getByRole('radio', { name: 'Expired or spoiled' }).click();
  await expect(soldToday).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Quantity (pcs)' }).fill('3');
  await dialog.locator('#write-off-note').fill('E2E sour');
  await dialog.getByRole('button', { name: 'Write off' }).click();
  await expect(page.getByText('Write-off saved')).toBeVisible();
  // Only the write-off goes out: the sheet loaded before the later save is never re-sent.
  expect(rpcs).toEqual(['record_stock_write_off']);

  const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=adjustment_quantity,adjustment_reason,closing_stock,sold_quantity,bar_income,bar_cost,writeoff_cost&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.cola.id}&date=eq.${today}`)).json();
  expect({ ...count, adjustment_quantity: Number(count.adjustment_quantity), closing_stock: Number(count.closing_stock), sold_quantity: Number(count.sold_quantity), bar_income: Number(count.bar_income), bar_cost: Number(count.bar_cost), writeoff_cost: Number(count.writeoff_cost) }).toEqual({
    adjustment_quantity: -3, adjustment_reason: 'expired: E2E sour', closing_stock: expected.colaStock - 6, sold_quantity: 15, bar_income: 15 * products.cola.sale_price,
    // The written-off units are charged to bar profit at cost, with no income.
    bar_cost: (15 + 3) * products.cola.cost_price, writeoff_cost: 3 * products.cola.cost_price,
  });

  await page.goto('/reports?view=writeOffs');
  await expect(page.getByRole('cell', { name: products.cola.name })).toBeVisible();
  const text = await pageText(page);
  expect(text).toContain(uzs(3 * products.cola.cost_price));
  expect(text).toContain('E2E sour');
});

test('STOCK-026 a shelf count takes the sales not entered yet with it, so they come off stock once', async ({ page }) => {
  // The fixture counted 18 snickers with 12 sold. 5 more are sold and not entered; 13 stand on the shelf.
  await page.goto('/write-offs');
  await page.getByRole('button', { name: 'Write off bar stock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Write off bar stock' });
  await dialog.locator('#write-off-product').selectOption(products.snickers.id);
  await dialog.getByRole('textbox', { name: 'How many are there now (pcs)' }).fill('13');
  const soldToday = dialog.getByRole('textbox', { name: 'Sold today so far (pcs)' });
  await expect(soldToday).toHaveValue('12');
  await expect(dialog).toContainText('In the app 18, counted 13: 5 missing');
  // Fewer than what is saved is corrected on Closing Stock, not here.
  await soldToday.fill('11');
  await expect(dialog).toContainText('12 pcs are already saved as sold today.');
  await expect(dialog.getByRole('button', { name: 'Record the count' })).toBeDisabled();
  await soldToday.fill('17');
  await expect(dialog).toContainText('5 more sold, 13 should be left, counted 13: it matches');
  const rpcs = [];
  page.on('request', request => { if (request.method() === 'POST' && /\/rest\/v1\/rpc\/(record_stock|save_closing)/.test(request.url())) rpcs.push(request.url().split('/').pop()); });
  await dialog.getByRole('button', { name: 'Record 5 sold' }).click();
  const question = page.getByRole('dialog', { name: 'Record 5 pcs sold?' });
  await expect(question).toContainText('in the app 18 pcs, 5 pcs sold and not entered yet, you counted 13 pcs. Sold today in total: 17 pcs.');
  await question.getByRole('button', { name: 'Record 5 sold' }).click();
  await expect(page.getByText('Count saved: 13 pcs in stock')).toBeVisible();
  expect(rpcs).toEqual(['record_stock_count_with_sales']);

  const saved = async () => {
    const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=adjustment_quantity,closing_stock,sold_quantity,bar_income,bar_cost&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.snickers.id}&date=eq.${today}`)).json();
    const [product] = await (await restAs(accounts.owner, 'GET', `products?select=current_stock&id=eq.${products.snickers.id}`)).json();
    return Object.fromEntries(Object.entries({ ...count, ...product }).map(([key, value]) => [key, Number(value)]));
  };
  // Nothing is missing, and the sale is worth what it is when entered on Closing Stock.
  expect(await saved()).toEqual({ adjustment_quantity: 0, closing_stock: 13, sold_quantity: 17, bar_income: 17 * products.snickers.sale_price, bar_cost: 17 * products.snickers.cost_price, current_stock: 13 });

  // The evening count finds 10: only the 3 sold since come off.
  await openTab(page, 'Closing Stock');
  const evening = page.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` });
  await expect(evening).toHaveValue('13');
  await evening.fill('10');
  await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();
  expect(await saved()).toMatchObject({ adjustment_quantity: 0, closing_stock: 10, sold_quantity: 20, current_stock: 10 });

  // Sales saved on another device while the dialog is open: nothing is saved over them, and the new numbers are shown.
  await openTab(page, 'Write-offs');
  await page.getByRole('button', { name: 'Write off bar stock' }).click();
  await dialog.locator('#write-off-product').selectOption(products.snickers.id);
  await dialog.getByRole('textbox', { name: 'How many are there now (pcs)' }).fill('7');
  await soldToday.fill('22');
  const elsewhere = await restAs(accounts.owner, 'POST', 'rpc/save_closing_stock_counts', {
    p_club_id: clubs.arcade.id, p_date: today, p_counts: [{ product_id: products.snickers.id, closing_stock: 8, sold_quantity: 22, giveaway_quantity: 0 }],
  });
  expect(elsewhere.status).toBe(200);
  await dialog.getByRole('button', { name: 'Record 2 sold, 1 missing' }).click();
  await page.getByRole('dialog', { name: 'Record 2 pcs sold, 1 pcs missing?' }).getByRole('button', { name: 'Record 2 sold, 1 missing' }).click();
  await expect(dialog).toContainText(`The stock of ${products.snickers.name} changed while you were counting, so nothing was saved.`);
  await expect(dialog).toContainText('In the app 8, counted 7: 1 missing');
  expect(await saved()).toMatchObject({ adjustment_quantity: 0, closing_stock: 8, sold_quantity: 22, current_stock: 8 });
});

test('DEBT-001 DEBT-002 a debt and a payment on it update the balance through the ledger', async ({ page }) => {
  await page.goto('/debts');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Add Debt', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add Debt' });
  await dialog.locator('#debt-person').fill('E2E Debtor');
  await dialog.locator('#debt-amount').fill('100000');
  await dialog.locator('#debt-comment').fill('Played four hours, pays tomorrow');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Debt saved')).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'E2E Debtor' });
  await expect(row).toContainText(uzs(100_000));
  await row.getByRole('button', { name: 'Accept payment' }).click();
  const payment = page.getByRole('dialog', { name: 'Partial Payment' });
  await payment.locator('#payment-amount').fill('40000');
  await payment.locator('#payment-comment').fill('Paid part of it in cash');
  await payment.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Payment recorded')).toBeVisible();
  await expect(row).toContainText(uzs(60_000));
  await expect(row).toContainText(`Paid Amount: ${uzs(40_000)} / ${uzs(100_000)}`);
  // The database updated the parent from the payment insert; the page made no second write and offers no edit or delete of history.
  const [debt] = await (await restAs(accounts.owner, 'GET', `new_debts?select=amount,paid_amount,remaining_amount,status,debt_payments(amount)&person_name=eq.E2E%20Debtor`)).json();
  expect({ ...debt, amount: Number(debt.amount), paid_amount: Number(debt.paid_amount), remaining_amount: Number(debt.remaining_amount) })
    .toEqual({ amount: 100000, paid_amount: 40000, remaining_amount: 60000, status: 'partial', debt_payments: [{ amount: 40000 }] });
  await expect(page.locator('#main-content').getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  await open(page, 'Dashboard');
  await expectDashboardAmount(page, 'Active Debts', expected.activeDebts + 60_000);
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome + 100_000);
});

test('AUTH-002 switching club shows only that club\'s figures and no row of the other club', async ({ page }) => {
  await page.goto('/');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);
  const arcadeIds = [products.cola.id, products.snickers.id, ...expenses.map(expense => expense.id), ...debts.map(debt => debt.id)];
  const leaked = [];
  // Only requests sent after the switch count: one the first club's dashboard
  // started earlier (its restock sales) may still be answering, and rightly holds that club's rows.
  const sentAfterSwitch = new WeakSet();
  page.on('request', request => sentAfterSwitch.add(request));
  page.on('response', async response => {
    if (!response.url().includes('/rest/v1/') || !sentAfterSwitch.has(response.request())) return;
    const body = await response.text().catch(() => '');
    if (arcadeIds.some(id => body.includes(id))) leaked.push(response.url());
  });
  await page.getByRole('combobox', { name: 'Club' }).selectOption({ label: clubs.arena.name });
  await expectDashboardAmount(page, 'Game Club Income', expected.arenaGameClubIncome);
  await expectDashboardAmount(page, 'Game Club Net Profit', expected.arenaGameClubIncome);
  await expectGameClubExpenses(page, 0);
  await expectDashboardAmount(page, 'Active Debts', 0);
  await open(page, 'Debts');
  await expect(page.locator('#main-content')).not.toContainText('E2E Alibek');
  await open(page, 'Bar', 'Closing Stock');
  await openTab(page, 'Products');
  await expect(page.locator('#main-content')).toContainText(products.water.name);
  await expect(page.locator('#main-content')).not.toContainText(products.cola.name);
  expect(leaked).toEqual([]);
});

test('SET-001 the Settings health check shows every migration applied and confirms the 050/051 functions', async ({ page }) => {
  await page.goto('/settings');
  const health = page.locator('[aria-busy]').filter({ has: page.getByRole('heading', { name: 'Database health' }) });
  const calls = [];
  page.on('request', request => { if (request.url().includes('/rest/v1/rpc/get_migration_health')) calls.push(request.postDataJSON()); });
  await health.getByRole('button', { name: 'Run health check' }).click();
  await expect(health.getByText(/Owner-profit checks passed/)).toBeVisible();
  await expect(health.getByText('Matches app version')).toHaveCount(3);
  for (const name of ['244 · get_owner_profit_snapshot', '051 · withdraw_owner_money_for_month', '051 · enforce_owner_withdrawal_month_balance']) await expect(health).toContainText(name);
  // The test database is migrated without CLI history, like a SQL Editor install: the schema probes still prove every migration,
  // except data-only migrations after the newest one with probes, which nothing later can vouch for.
  const manifest = JSON.parse(await readFile(new URL('../src/lib/supabase/migrationManifest.json', import.meta.url), 'utf8'));
  const lastProbed = manifest.findLastIndex((entry) => entry.probes.length > 0);
  const unverifiable = manifest.length - 1 - lastProbed;
  if (unverifiable === 0) await expect(health.getByText(/^All \d+ migrations are applied\.$/)).toBeVisible();
  else for (const entry of manifest.slice(lastProbed + 1)) await expect(health).toContainText(entry.file.replace(/\.sql$/, ''));
  await expect(health.getByText('Not applied', { exact: true })).toHaveCount(1);
  await expect(health.getByText('Function missing')).toHaveCount(0);
  expect(calls).toEqual([{ p_club_id: clubs.arcade.id }]);
});

test('SET-009 an owner links the owner Telegram bot with a one-time code, and unlinks it', async ({ page }) => {
  await page.goto('/settings');
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Telegram', exact: true }) });
  await section.getByRole('button', { name: 'Get link code' }).click();
  const command = section.getByText(/^\/link [A-HJ-NP-Z2-9]{8}$/);
  await expect(command).toBeVisible();
  await expect(section.getByRole('link', { name: 'Open @e2e_owner_bot' })).toHaveAttribute('href', 'https://t.me/e2e_owner_bot');
  const code = (await command.textContent()).slice('/link '.length);

  // Only the bot, under the service role, can redeem a code; the browser's own session cannot.
  const redeem = { p_code: code, p_telegram_user_id: 5550001, p_username: 'e2e_owner' };
  expect((await restAs(accounts.owner, 'POST', 'rpc/owner_bot_redeem_link_code', redeem)).status).toBe(403);
  await section.getByRole('button', { name: 'Check link' }).click();
  await expect(section.getByText('Not linked yet. Send the message to the bot, then check again.')).toBeVisible();
  const asBot = await fetch(`${supabaseUrl}/rest/v1/rpc/owner_bot_redeem_link_code`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: serviceKey, authorization: `Bearer ${serviceKey}` }, body: JSON.stringify(redeem),
  });
  expect(await asBot.json()).toBe('linked');

  await section.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('Telegram linked')).toBeVisible();
  await expect(section).toContainText('Linked to @e2e_owner since');
  await page.reload();
  await expect(section).toContainText('Linked to @e2e_owner since');
  // Messages about failed pages are off for a new link, and no bot is set up here to send them, so there is no switch.
  await expect(section.getByRole('button', { name: 'Unlink' })).toBeVisible();
  await expect(section.getByRole('checkbox')).toHaveCount(0);
  expect(await (await restAs(accounts.owner, 'GET', 'owner_telegram_links?select=notify_page_failures')).json()).toEqual([{ notify_page_failures: false }]);

  await section.getByRole('button', { name: 'Unlink' }).click();
  await page.getByRole('dialog', { name: 'Unlink Telegram?' }).getByRole('button', { name: 'Unlink' }).click();
  await expect(page.getByText('Telegram unlinked')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Get link code' })).toBeVisible();
  expect(await (await restAs(accounts.owner, 'GET', 'owner_telegram_links?select=user_id')).json()).toEqual([]);
});

test('REP-008 each side has its own money flow, and a category in it opens its payments', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/financial-analysis');
  await expect(page.getByRole('heading', { name: 'Financial Analysis', level: 1 })).toBeVisible();
  // "Worth a look" sits under the scorecards: its checks, or one quiet line when nothing is off.
  await expect(page.getByRole('region', { name: 'Worth a look' })).toBeVisible();
  // The money table: each side's figures in two columns, and each figure opens what is behind it (FA-R40, FA-R41).
  const glance = page.getByRole('region', { name: 'Money at a glance' });
  await expect(glance.getByRole('link', { name: /^Money in, Game Club: / })).toHaveAttribute('href', /^\/reports\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}&category=income$/);
  await expect(glance.getByRole('link', { name: /^Owed to the club, Game Club: / })).toHaveAttribute('href', '/debts');
  const flowTitle = (text) => page.locator('#main-content svg title', { hasText: new RegExp(`^${text} `) });

  // The game club flow: its income, including new debts, against what it paid for and kept.
  const debtIncome = debts.reduce((sum, debt) => sum + debt.amount, 0);
  await expect(flowTitle(`New debts: ${uzs(debtIncome)}`)).toHaveCount(1);
  await expect(flowTitle(`Game club profit: ${uzs(expected.gameClubNetProfit)}`)).toHaveCount(1);
  // The bar has its own flow; nothing adds the two sides together.
  await expect(flowTitle(`Bar profit: ${uzs(expected.barNetProfit)}`)).toHaveCount(1);
  await expect(flowTitle(`Bar goods cost: ${uzs(expected.barCost)}`)).toHaveCount(1);

  // A category: the money that paid it, and its payments listed below.
  const [cleaning] = expenses;
  await page.getByRole('button', { name: 'Open Cleaning' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Cleaning' })).toBeVisible();
  await expect(dialog.locator('title', { hasText: new RegExp(`^Paid from game club: ${uzs(cleaning.amount)} `) })).toHaveCount(1);
  await expect(dialog.getByRole('listitem').filter({ hasText: cleaning.comment })).toContainText(uzs(cleaning.amount));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

// Owner Profit (OWN-R01, OWN-R07, OWN-R65): the Game Club's payment methods open under its panel in the
// month card, and the withdrawal form is a dialog opened from the header's Withdraw action.
async function ownerMethodRow(page, name) {
  const toggle = page.getByRole('button', { name: /^By payment method/ });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return page.getByRole('region', { name: 'By payment method' }).getByRole('table').getByRole('row').filter({ hasText: name });
}

function ownerSidePanel(page, side) {
  return page.getByRole('region', { name: 'Month profit', exact: true }).getByRole('region', { name: side, exact: true });
}

async function openWithdrawDialog(page) {
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Withdraw monthly profit' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('OWN-006 unspent dollars show on Owner Profit, and the methods plus dollars equal Game Club profit', async ({ page }) => {
  await page.goto('/money-taken');
  const row = name => ownerMethodRow(page, name);
  await expect(await row('Cash')).toContainText(uzs(1_280_000));
  await expect(await row('US dollars')).toHaveCount(0);

  const bought = await restAs(accounts.owner, 'POST', 'rpc/record_money_exchange', {
    p_id: crypto.randomUUID(), p_club_id: clubs.arcade.id, p_date: today, p_from_method: 'cash', p_to_method: 'usd',
    p_from_amount: 1_000_000, p_rate: 12_500, p_comment: 'Cash moved into dollars for rent',
  });
  expect(bought.ok).toBe(true);
  await page.reload();

  // Game Club profit is unchanged; the million left cash and sits in the dollars row.
  await expect(ownerSidePanel(page, 'Game Club')).toContainText(uzs(expected.gameClubMoneyLeft));
  await expect(await row('Cash')).toContainText(uzs(280_000));
  await expect(await row('US dollars')).toContainText(uzs(1_000_000));
  await expect(await row('US dollars')).toContainText('$80 in the reserve');
  // Dollars cannot be withdrawn: the picker still offers only what is left in cash.
  const dialog = await openWithdrawDialog(page);
  await expect(dialog.getByRole('radio', { name: /Cash/ })).toContainText(uzs(280_000));
  await expect(dialog.getByRole('radio', { name: /US dollars/ })).toHaveCount(0);
});

test('OWN-007 a cash shortage recorded on Owner Profit leaves the cash it was missing from and shows as actually lost', async ({ page }) => {
  await page.goto('/money-taken');
  const row = name => ownerMethodRow(page, name);
  await expect(await row('Cash')).toContainText(uzs(1_280_000));

  const shortages = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Shortages · / }) });
  await expect(shortages).toContainText('No shortages this month.');
  await shortages.getByRole('button', { name: 'Shortage' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /Cash/ }).click();
  await dialog.getByLabel('Missing amount (UZS)').fill('200000');
  await dialog.getByRole('radio', { name: 'Handed over short' }).click();
  await dialog.getByLabel('What happened').fill('Cash was short at the evening handover');
  await dialog.getByRole('button', { name: `Record shortage of ${uzs(200_000)} UZS` }).click();
  await expect(dialog).toBeHidden();

  // A shortage is an expense in every balance: cash and Game Club profit both lose it.
  await expect(await row('Cash')).toContainText(uzs(1_080_000));
  await expect(ownerSidePanel(page, 'Game Club')).toContainText(uzs(expected.gameClubMoneyLeft - 200_000));
  await expect(shortages).toContainText('Handed over short');
  await expect(shortages).toContainText('Cash was short at the evening handover');
  await expect(shortages.getByText('Actually lost', { exact: true })).toBeVisible();
  // Its expense is removed only together with the shortage, never on its own.
  const rpc = await restAs(accounts.owner, 'POST', 'rpc/update_expense_category', {
    p_club_id: clubs.arcade.id, p_expense_id: crypto.randomUUID(), p_category: 'shortage',
  });
  expect(rpc.ok).toBe(false);
});

test('OWN-008 profit put into the reserve leaves the month, and a purchase paid from the reserve does not touch it', async ({ page }) => {
  await page.goto('/money-taken');
  const row = name => ownerMethodRow(page, name);
  await expect(await row('Cash')).toContainText(uzs(1_280_000));

  // The form is a dialog from the header's Withdraw (OWN-R65); a successful move closes it.
  const form = await openWithdrawDialog(page);
  await form.getByRole('radio', { name: /Cash/ }).first().click();
  await form.getByLabel('Withdrawal amount (UZS)').fill('500000');
  await form.getByRole('button', { name: `Put ${uzs(500_000)} UZS into reserve` }).click();
  await expect(page.getByText('Money put into the reserve.')).toBeVisible();
  await expect(form).toBeHidden();

  // The cash it came from now has 500 000 less left to take, shown in its own column.
  await expect(await row('Cash')).toContainText(uzs(780_000));
  await expect(page.getByRole('region', { name: 'By payment method' }).getByRole('table').getByRole('columnheader', { name: 'Into reserve' })).toBeVisible();
  await expect(ownerSidePanel(page, 'Game Club')).toContainText('Put into reserve');
  // What the reserve holds is its tiles in "Where the money is now" (OWN-R61); putting money in is the Reserve card below.
  const reserveHeld = page.getByRole('region', { name: 'Reserve', exact: true });
  const reserve = page.locator('section').filter({ has: page.getByRole('button', { name: /^Put all in/ }) });
  await expect(reserveHeld.getByRole('link', { name: /UZS account/ })).toHaveAttribute('href', '/reserve?view=history');
  await expect(reserveHeld.getByRole('link', { name: /USD account/ })).toHaveAttribute('href', '/reserve');
  await expect(reserveHeld).toContainText(uzs(500_000));

  // A purchase from the reserve: it is an expense, but the month keeps its profit.
  const bought = await page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount: 300_000, category: 'equipment',
    paymentMethod: 'cash', paymentSource: 'game_club', comment: 'New gaming mouse and keyboards for hall', fromReserve: true,
  } });
  expect(bought.status()).toBe(201);
  const tooMuch = await page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount: 300_000, category: 'equipment',
    paymentMethod: 'cash', paymentSource: 'game_club', comment: 'Another set of keyboards for hall', fromReserve: true,
  } });
  expect((await tooMuch.json()).code).toBe('RESERVE_INSUFFICIENT');
  await page.reload();
  await expect(await row('Cash')).toContainText(uzs(780_000));
  await expect(reserveHeld).toContainText(uzs(200_000));

  // Everything left of the Bar's month goes in with one click, and nothing is left to take.
  await reserve.getByRole('button', { name: `Put all in · ${uzs(48_000)}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Put into reserve' }).click();
  await expect(page.getByText('Money put into the reserve.')).toBeVisible();
  await expect(ownerSidePanel(page, 'Bar')).toContainText(`Put into reserve${uzs(48_000)}`);
  await expect(reserve.getByRole('button', { name: `Put all in · ${uzs(0)}` }).last()).toBeDisabled();
  await expect(reserveHeld).toContainText(uzs(248_000));

  // The reserve has its own page: an overview of what it holds, and its history on a second tab.
  await reserve.getByRole('link', { name: 'Charts and history' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reserve' })).toBeVisible();
  // Two accounts, whatever side or method the money came from: a UZS one and a USD one.
  const held = page.getByRole('region', { name: 'In the reserve now' });
  await expect(held).toContainText('UZS account');
  await expect(held).toContainText('USD account');
  await expect(page.getByRole('heading', { name: 'Reserve over time' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Reserve history' })).toHaveCount(0);
  await page.getByRole('radio', { name: /^History · \d+/ }).click();
  await expect(page).toHaveURL(/\/reserve\?view=history$/);
  const history = page.getByRole('list', { name: 'Reserve history' });
  await expect(history).toContainText('Paid from reserve');
  await expect(history).toContainText(uzs(300_000));

  // The dashboard shows what is left in the reserve and the month's moves in and out of it.
  await open(page, 'Dashboard');
  await expectDashboardAmount(page, 'In the reserve', 500_000 + 48_000 - 300_000);
  await expect.poll(() => pageText(page)).toContain(`+${uzs(548_000)} UZS in · −${uzs(300_000)} UZS out this month`);
});

test('OWN-009 the owner takes money from collected money: collected and the month both drop, and deleting it gives it back', async ({ page }) => {
  await page.goto('/money-taken');
  const row = name => ownerMethodRow(page, name);
  const methods = page.getByRole('region', { name: 'By payment method' }).getByRole('table');
  // Month profit's left to take (the month card, OWN-R61) holds collected money: collecting is not withdrawing (OWN-R10).
  // Month profit left: Game Club 2 650 000 (cash 1 280 000, terminal 850 000, card 270 000, PlayStation 250 000) + Bar 48 000.
  const monthProfit = page.getByRole('region', { name: 'Month profit', exact: true });
  const collectedHeld = page.getByRole('region', { name: 'Collected money', exact: true });
  const gameClubHeld = collectedHeld.getByRole('link', { name: /^Game Club/ });
  const barLeft = expected.barSales - expected.stockPurchaseCost;
  // (Earned is the same 2 698 000 before any withdrawal, so the figure itself is read after the withdrawal below.)
  await expect(monthProfit).toContainText(uzs(expected.gameClubMoneyLeft + barLeft));
  await expect(monthProfit).not.toContainText(uzs(expected.gameClubMoneyLeft + barLeft - 1_000_000));
  await expect(gameClubHeld).not.toContainText(uzs(1_000_000));
  await expect(await row('Cash')).toContainText(uzs(1_280_000));
  await expect(methods.getByRole('columnheader', { name: 'Of it, collected' })).toHaveCount(0);
  await expect(monthProfit).toContainText('Left to take · ');
  // Nothing is collected yet: no row names a collected part, and "All" is offered.
  await expect(monthProfit).not.toContainText('already collected');
  let form = await openWithdrawDialog(page);
  const allSource = form.getByRole('radiogroup', { name: 'Profit source' }).getByRole('radio', { name: 'All', exact: true });
  await expect(allSource).toBeEnabled();

  const collected = await restAs(accounts.owner, 'POST', 'rpc/collect_money', {
    p_club_id: clubs.arcade.id, p_request_id: crypto.randomUUID(), p_date: today, p_amounts: { cash: 1_000_000 }, p_comment: null,
  });
  expect(collected.ok).toBe(true);
  await page.reload();

  // Collected money rises by what was collected; what is left to take stays the same.
  await expect(gameClubHeld).toContainText(uzs(1_000_000));
  await expect(monthProfit).toContainText(uzs(expected.gameClubMoneyLeft + barLeft));
  await expect(monthProfit).not.toContainText(uzs(expected.gameClubMoneyLeft + barLeft - 1_000_000));
  await expect(monthProfit).toContainText('Left to take · ');
  await expect(gameClubHeld).toHaveAttribute('href', /^\/collected\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
  // The Game Club panel and its payment methods say the same: 1 280 000 of cash is left, 1 000 000 of it already collected.
  await expect(ownerSidePanel(page, 'Game Club')).not.toContainText(uzs(expected.gameClubMoneyLeft - 1_000_000));
  const gameClubCard = ownerSidePanel(page, 'Game Club').getByRole('link', { name: /^Of what's left, already collected/ });
  await expect(gameClubCard).toContainText(uzs(1_000_000));
  await expect(gameClubCard).toHaveAttribute('href', /^\/collected\?from=/);
  await expect(await row('Cash')).toContainText(uzs(1_280_000));
  await expect(await row('Cash')).toContainText(uzs(1_000_000));
  await expect(methods.getByRole('columnheader', { name: 'Remaining after owner withdrawals' })).toBeVisible();
  await expect(methods.getByRole('columnheader', { name: 'Of it, collected' })).toBeVisible();
  // Month profit's picker offers only what is not collected, and "All" (which would walk every line's whole balance) is off.
  form = await openWithdrawDialog(page);
  await expect(form.getByRole('radio', { name: /Cash/ })).toContainText(uzs(280_000));
  await expect(form.getByText('Only money not yet collected is here.')).toBeVisible();
  await expect(allSource).toBeDisabled();
  await expect(form.getByText('“All” is off while some of this month\'s money is collected')).toBeVisible();

  // Collected cash can give the smaller of what was collected and what the month still lets the owner take.
  await form.getByRole('radio', { name: 'Collected money', exact: true }).click();
  await expect(form.getByRole('radio', { name: /Cash/ })).toContainText(uzs(1_000_000));
  await expect(form.getByRole('radio', { name: /Terminal/ })).toBeDisabled();
  await form.getByLabel('Withdrawal amount (UZS)').fill('400000');
  await form.locator('#withdrawal-comment').fill('Took collected cash home today');
  await form.getByRole('button', { name: `Withdraw ${uzs(400_000)} UZS` }).click();
  await expect(page.getByText('Profit withdrawal recorded.')).toBeVisible();
  await expect(form).toBeHidden();

  // It is this month's withdrawal and it left collected money: 880 000 of cash is left, 600 000 of it collected.
  await expect(await row('Cash')).toContainText(uzs(400_000));
  await expect(await row('Cash')).toContainText(uzs(880_000));
  await expect(await row('Cash')).toContainText(uzs(600_000));
  // The dialog keeps its choices between openings: still collected money, now with 600 000 of cash.
  form = await openWithdrawDialog(page);
  await expect(form.getByRole('radio', { name: /Cash/ })).toContainText(uzs(600_000));
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(gameClubHeld).toContainText(uzs(600_000));
  await expect(gameClubHeld).toContainText(`Taken by the owner in`);
  await expect(gameClubHeld).toContainText(uzs(400_000));
  // Left to take drops by the withdrawal, once.
  await expect(monthProfit).toContainText(uzs(expected.gameClubMoneyLeft + barLeft - 400_000));
  await expect(ownerSidePanel(page, 'Game Club')).toContainText(uzs(expected.gameClubMoneyLeft - 400_000));
  const [saved] = await (await restAs(accounts.owner, 'GET', `owner_withdrawals?select=id,source,payment_method,amount,paid_from_collected,taken_on&club_id=eq.${clubs.arcade.id}`)).json();
  expect(saved).toMatchObject({ source: 'game_club', payment_method: 'cash', amount: 400000, paid_from_collected: true, taken_on: today });
  // The history is its own tab (OWN-R64).
  await openTab(page, 'History', 'Owner Profit');
  await expect(page).toHaveURL(/\/money-taken\/history$/);
  await page.getByRole('listitem').getByRole('button', { name: /^This month/ }).click();
  // The open month lists its entries by category, each collapsed; the withdrawal is under "Withdrawn".
  const withdrawnCategory = page.getByRole('button', { name: /^Withdrawn: / });
  await expect(withdrawnCategory).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('From: Collected money')).toHaveCount(0);
  await withdrawnCategory.click();
  await expect(withdrawnCategory).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('From: Collected money')).toBeVisible();

  const removed = await restAs(accounts.owner, 'DELETE', `owner_withdrawals?id=eq.${saved.id}&club_id=eq.${clubs.arcade.id}`);
  expect(removed.ok).toBe(true);
  await page.goto('/money-taken');
  await expect(await row('Cash')).toContainText(uzs(1_280_000));
  await expect(await row('Cash')).toContainText(uzs(1_000_000));
  await expect(gameClubHeld).toContainText(uzs(1_000_000));
  await expect(monthProfit).toContainText(uzs(expected.gameClubMoneyLeft + barLeft));
  await expect(monthProfit).not.toContainText(uzs(expected.gameClubMoneyLeft + barLeft - 400_000));
  form = await openWithdrawDialog(page);
  await form.getByRole('radio', { name: 'Collected money', exact: true }).click();
  await expect(form.getByRole('radio', { name: /Cash/ })).toContainText(uzs(1_000_000));
});

test('OWN-017 the owner closes a finished month: nothing is added to it until the owner reopens it, and its money can still be taken', async ({ page, browser }) => {
  const lastDay = new Date(Date.parse(`${today.slice(0, 7)}-01`) - 86_400_000).toISOString().slice(0, 10);
  const label = (date, parts) => new Intl.DateTimeFormat('en-GB', { ...parts, timeZone: 'UTC' }).format(new Date(date));
  const month = label(lastDay, { month: 'long', year: 'numeric' });
  const refusedRow = () => restAs(accounts.owner, 'POST', 'expenses', { club_id: clubs.arcade.id, date: lastDay, amount: 1000, category: 'repair', payment_method: 'cash', payment_source: 'game_club', comment: 'Repaired the broken chairs' });
  expect((await restAs(accounts.owner, 'POST', 'daily_cash_entries', { club_id: clubs.arcade.id, date: lastDay, cash_income: 500_000, terminal_income: 0, card_income: 0, playstation_income: 0 })).status).toBe(201);

  const openMonth = async onPage => {
    await onPage.goto('/money-taken');
    await onPage.getByRole('button', { name: label(today, { month: 'long', year: 'numeric' }), exact: true }).click();
    const picker = onPage.getByRole('dialog', { name: 'Select month' });
    if (lastDay.slice(0, 4) !== today.slice(0, 4)) await picker.getByRole('button', { name: 'Previous year' }).click();
    await picker.getByRole('button', { name: month, exact: true }).click();
  };
  // The running month cannot be closed, so nothing offers it.
  await page.goto('/money-taken');
  await expect(page.getByRole('region', { name: 'Month profit' })).toContainText(uzs(expected.gameClubMoneyLeft));
  await expect(page.getByRole('button', { name: 'Close month' })).toHaveCount(0);

  await openMonth(page);
  const bar = page.getByRole('region', { name: 'Month closing' });
  await expect(bar).toContainText(`${month} is not closed`);
  await bar.getByRole('button', { name: 'Close month' }).click();
  // The question names the club and what is unfinished; none of it stops the close.
  const closing = page.getByRole('dialog', { name: `Close ${month}?` });
  await expect(closing).toContainText('E2E Arcade, E2E street 1');
  await expect(closing).toContainText(`Days not closed yet: ${Number(lastDay.slice(8))}`);
  await expect(closing).toContainText(`Days without income entered: 1–${Number(lastDay.slice(8)) - 1}`);
  await closing.getByRole('button', { name: 'Close month' }).click();
  await expect(bar).toContainText(`${month} is closed`);
  await expect(bar).toContainText(`Closed by ${accounts.owner.name}`);

  // An admin sees that it is closed, and no button.
  const context = await browser.newContext({ storageState: storageStatePath('admin') });
  const adminPage = await context.newPage();
  await openMonth(adminPage);
  await expect(adminPage.getByRole('region', { name: 'Month closing' })).toContainText(`${month} is closed`);
  await expect(adminPage.getByRole('button', { name: 'Reopen month' })).toHaveCount(0);
  await context.close();

  // No expense goes into it, from any source; the database refuses it too.
  const fillExpense = async () => {
    await page.goto('/reports');
    await page.getByRole('button', { name: 'Register Expense' }).click();
    const form = page.getByRole('dialog', { name: 'Register Expense' });
    await form.getByRole('button', { name: 'Date', exact: true }).click();
    const calendar = page.getByRole('dialog', { name: 'Select date' });
    await calendar.getByRole('button', { name: 'Previous month' }).click();
    await calendar.getByRole('button', { name: label(lastDay, { day: 'numeric', month: 'long', year: 'numeric' }), exact: true }).first().click();
    await form.locator('#expense-amount').fill('100000');
    await form.locator('#expense-category').selectOption('repair');
    await form.locator('#expense-comment').fill('Repaired the broken chairs');
    return form;
  };
  const refused = await fillExpense();
  for (const source of ['Game Club money', 'Reserve']) {
    await refused.getByRole('radio', { name: source }).click();
    await expect(refused.getByText('This month is closed')).toBeVisible();
    await expect(refused.getByRole('button', { name: 'Save Expense' })).toBeDisabled();
  }
  const answer = await refusedRow();
  expect([answer.ok, (await answer.json()).hint]).toEqual([false, 'month_closed']);

  // Its profit can still be taken: that changes no result.
  expect((await restAs(accounts.owner, 'POST', 'rpc/withdraw_owner_game_club_money_by_method', { p_club_id: clubs.arcade.id, p_period_month: `${lastDay.slice(0, 7)}-01`, p_payment_method: 'cash', p_amount: 200_000, p_comment: 'Paid for the new chairs' })).ok).toBe(true);

  await openMonth(page);
  await bar.getByRole('button', { name: 'Reopen month' }).click();
  await page.getByRole('dialog', { name: `Reopen ${month}?` }).getByRole('button', { name: 'Reopen month' }).click();
  await expect(bar).toContainText(`${month} is not closed`);

  const saved = await fillExpense();
  await expect(saved.getByText('This month is closed')).toHaveCount(0);
  await saved.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=amount,date&club_id=eq.${clubs.arcade.id}&date=eq.${lastDay}`)).json();
  expect(rows).toEqual([{ amount: 100_000, date: lastDay }]);

  // Both are in the history.
  await page.goto('/history');
  await expect(page.getByRole('listitem').filter({ hasText: 'Closed month' })).toHaveCount(2);
});

test('OWN-010 the owner takes money from the reserve: the reserve drops, the month does not, and deleting it gives it back', async ({ page }) => {
  await page.goto('/money-taken');
  const row = name => ownerMethodRow(page, name);
  // What the reserve holds is its tiles in "Where the money is now" (OWN-R61).
  const reserve = page.getByRole('region', { name: 'Reserve', exact: true });
  let form = await openWithdrawDialog(page);
  await form.getByRole('radio', { name: /Cash/ }).first().click();
  await form.getByLabel('Withdrawal amount (UZS)').fill('500000');
  await form.getByRole('button', { name: `Put ${uzs(500_000)} UZS into reserve` }).click();
  await expect(page.getByText('Money put into the reserve.')).toBeVisible();
  await expect(form).toBeHidden();
  await expect(await row('Cash')).toContainText(uzs(780_000));

  form = await openWithdrawDialog(page);
  await form.getByRole('radio', { name: 'Reserve', exact: true }).click();
  await expect(form.getByText('The reserve holds')).toContainText(uzs(500_000));
  await form.getByLabel('Withdrawal amount (UZS)').fill('200000');
  await form.locator('#withdrawal-comment').fill('Took reserve money home today');
  await form.getByRole('button', { name: `Withdraw ${uzs(200_000)} UZS` }).click();
  await expect(page.getByText('Profit withdrawal recorded.')).toBeVisible();

  // The reserve holds less; no month's profit changes, and the month card shows it apart.
  await expect(reserve).toContainText(uzs(300_000));
  await expect(reserve).toContainText(`Taken by the owner in`);
  await expect(reserve).toContainText(uzs(200_000));
  await expect(await row('Cash')).toContainText(uzs(780_000));
  // The month card is on the history tab (OWN-R64).
  await openTab(page, 'History', 'Owner Profit');
  await expect(page).toHaveURL(/\/money-taken\/history$/);
  const month = page.getByRole('listitem').getByRole('button', { name: /^This month/ });
  await expect(month).toContainText('From reserve');
  await expect(month).toContainText(uzs(200_000));
  const [saved] = await (await restAs(accounts.owner, 'GET', `owner_withdrawals?select=id,source,payment_method,amount,paid_from_collected,taken_on&club_id=eq.${clubs.arcade.id}&source=eq.reserve`)).json();
  expect(saved).toMatchObject({ source: 'reserve', payment_method: null, amount: 200000, paid_from_collected: false, taken_on: today });

  const removed = await restAs(accounts.owner, 'DELETE', `owner_withdrawals?id=eq.${saved.id}&club_id=eq.${clubs.arcade.id}`);
  expect(removed.ok).toBe(true);
  await page.goto('/money-taken');
  await expect(reserve).toContainText(uzs(500_000));
  await expect(await row('Cash')).toContainText(uzs(780_000));
});

test('SAL-007 an employee\'s history is its own page, and every salary tab has its own address', async ({ page, context }) => {
  const employeeId = 'e2e00000-0000-4000-8000-00000000c0de';
  await context.addCookies([englishCookie]);
  await page.goto('/salaries/employees');
  const salaries = await page.request.post('/api/salaries', { data: {
    clubId: clubs.arcade.id, employeeId, action: 'save_employee', name: 'E2E Izzat', jobTitle: 'Admin',
    date: `${today.slice(0, 7)}-01`, salaryType: 'daily', amount: 100_000, kpi: 0, active: true,
  } });
  expect(salaries.status()).toBe(200);

  // The card's History opens the employee's own page: their name, a way back, no section tabs.
  await page.reload();
  await page.locator(`main a[href="/salaries/employees/${employeeId}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/salaries/employees/${employeeId}$`));
  await expect(page.getByRole('heading', { name: 'E2E Izzat' })).toBeVisible();
  await expect(page.getByText('Activity calendar')).toBeVisible();
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  // The way back leads the title in the top bar.
  await page.locator('[data-top-bar-title] a[href="/salaries/employees"]').click();

  // The club-wide tabs keep the address in step, so reload, Back and Forward land on the same tab.
  await expect(page).toHaveURL(/\/salaries\/employees$/);
  await page.getByRole('radio', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/salaries\/history$/);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'History', checked: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/salaries\/employees$/);
  await expect(page.getByRole('radio', { name: 'Employees', checked: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('radio', { name: 'History', checked: true })).toBeVisible();
});

test('SAL-008 deactivating an employee asks for the date', async ({ page, context }) => {
  const employeeId = 'e2e00000-0000-4000-8000-00000000c0e0';
  await context.addCookies([englishCookie]);
  await page.goto('/salaries/employees');
  const salaries = await page.request.post('/api/salaries', { data: {
    clubId: clubs.arcade.id, employeeId, action: 'save_employee', name: 'E2E Sardor', jobTitle: 'Admin',
    date: `${today.slice(0, 7)}-01`, salaryType: 'daily', amount: 100_000, kpi: 0, active: true,
  } });
  expect(salaries.status()).toBe(200);
  await page.reload();

  const card = page.locator('article', { hasText: 'E2E Sardor' });
  // The card shows the current month's money: paid / earned on the Paid of earned bar, then the month's balance.
  await expect(card.getByText('Paid of earned').first()).toBeVisible();
  await expect(card.getByText(/^(Balance|Advance) · /).first()).toBeVisible();
  await card.getByRole('button', { name: 'Deactivate' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deactivate · E2E Sardor' });
  await expect(dialog.getByRole('button', { name: 'Deactivate from' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByText(/Deactivated employees/).click();
  await expect(card.getByRole('button', { name: 'Activate' })).toBeVisible();
  await expect(card.getByText('Deactivated from')).toBeVisible();
  await card.getByRole('button', { name: 'Activate' }).click();
  const activation = page.getByRole('dialog', { name: 'Activate · E2E Sardor' });
  await expect(activation.getByRole('button', { name: 'Activate from' })).toBeVisible();
  await activation.getByRole('button', { name: 'Cancel' }).click();
  await expect(activation).toBeHidden();

  await card.getByRole('button', { name: 'Delete' }).click();
  const deletion = page.getByRole('dialog', { name: 'Delete this employee?' });
  await deletion.getByLabel('Reason').fill('Left the club');
  await deletion.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card).toBeHidden();
});

test('SAL-009 the card\'s pencil edits role, salary and KPI in one dialog', async ({ page, context }) => {
  const employeeId = 'e2e00000-0000-4000-8000-00000000c0df';
  await context.addCookies([englishCookie]);
  await page.goto('/salaries/employees');
  const salaries = await page.request.post('/api/salaries', { data: {
    clubId: clubs.arcade.id, employeeId, action: 'save_employee', name: 'E2E Nodir', jobTitle: 'Admin',
    date: `${today.slice(0, 7)}-01`, salaryType: 'daily', amount: 100_000, kpi: 0, active: true,
  } });
  expect(salaries.status()).toBe(200);
  await page.reload();

  await page.getByRole('button', { name: 'Edit employee · E2E Nodir' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit employee · E2E Nodir' });
  // Nothing changed yet, so there is nothing to save.
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByLabel('Role').selectOption('Manager');
  await dialog.getByLabel('Amount').fill('150000');
  await dialog.getByLabel('KPI from owner profit (%)').fill('5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator('article').filter({ hasText: 'E2E Nodir' });
  await expect(card.getByText('Manager')).toBeVisible();
  // Exact: on some days of the month the earned figure beside it ends in the same digits (3 150 000 on the 31st).
  await expect(card.getByText(`${uzs(150_000)} UZS`, { exact: true })).toBeVisible();
  await expect(card.getByText('5%')).toBeVisible();
});

test('SET-006 the brand page has its own tab after Google Maps, and the club page no longer carries it', async ({ page, context }) => {
  await context.addCookies([englishCookie]);
  await page.goto('/showcase');
  await expect(page.getByRole('heading', { name: 'Page settings' })).toBeVisible();
  await expect(page.getByLabel('Brand name')).toHaveCount(0);
  // The section's own tabs; the page settings have one RU / UZ / EN switch of their own in the save bar.
  const tabs = page.getByRole('radiogroup', { name: 'Public page' });
  await expect(tabs.getByRole('radio')).toHaveText(['Page', 'Game library', 'Google Maps', 'Brand page']);

  await tabs.getByRole('radio', { name: 'Brand page' }).click();
  await expect(page).toHaveURL(/\/showcase\/brand$/);
  await expect(page.getByLabel('Brand name')).toBeVisible();
  await page.reload();
  await expect(tabs.getByRole('radio', { name: 'Brand page', checked: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page settings' })).toHaveCount(0);
});

test('SET-007 Add PlayStation opens prefilled, and PS3, PS4 or PS5 is the only console choice', async ({ page, context }) => {
  await context.addCookies([englishCookie]);
  await page.goto('/showcase');
  const addPlaystation = page.getByRole('button', { name: 'Add PlayStation' });
  await expect(page.getByRole('heading', { name: 'Page settings' })).toBeVisible();
  // Zones appear once the club's page has been saved.
  if (!await addPlaystation.isVisible()) await page.getByRole('button', { name: 'Save' }).first().click();
  await addPlaystation.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: 'PS5', checked: true })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^PS\d$/ })).toHaveCount(3);
  await expect(dialog.getByLabel('Console model', { exact: true }).locator('input')).toHaveCount(0);
  await expect(dialog.getByLabel('Controllers')).toHaveValue('2');
  await expect(dialog.locator('img[src="/playstation/ps5.svg"]')).toBeVisible();

  await dialog.getByRole('radio', { name: 'PS3' }).click();
  await expect(dialog.locator('img[src="/playstation/ps3.svg"]')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('main img[src="/playstation/ps3.svg"]')).toBeVisible();
  await expect(page.locator('main').getByText('PlayStation 3').first()).toBeVisible();
});

test('SET-008 saving a zone keeps unsaved page settings', async ({ page, context }) => {
  await context.addCookies([englishCookie]);
  await page.goto('/showcase');
  const addPlaystation = page.getByRole('button', { name: 'Add PlayStation' });
  await expect(page.getByRole('heading', { name: 'Page settings' })).toBeVisible();
  if (!await addPlaystation.isVisible()) await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(addPlaystation).toBeVisible();

  await page.locator('#showcase-hours').fill('Unsaved draft hours');
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await addPlaystation.click();
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('main').getByText('PlayStation 5').first()).toBeVisible();
  await expect(page.locator('#showcase-hours')).toHaveValue('Unsaved draft hours');
  await expect(page.getByText('Unsaved changes')).toBeVisible();
});

test('REP-009 the exchange form keeps cents and fractional rates and caps the amount at the available money', async ({ page, context }) => {
  await context.addCookies([englishCookie]);
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Exchange', exact: true }).click();
  const dialog = page.getByRole('dialog');
  // From cash (the default) into dollars, so a rate is needed.
  await dialog.getByRole('radio', { name: 'US dollars' }).last().click();

  const rate = dialog.locator('#exchange-rate');
  await rate.pressSequentially('1234.5');
  await expect(rate).toHaveValue('1 234,5');
  await rate.pressSequentially('67');
  // A third decimal is dropped, and the digits never run into the whole part.
  await expect(rate).toHaveValue('1 234,56');
  await rate.press('Home');
  await rate.press('ArrowRight');
  await rate.pressSequentially('0');
  await expect(rate).toHaveValue('10 234,56');

  // More than the cash on hand is cut back to what is available.
  const hint = dialog.getByText(/^Available: /);
  await expect(hint).toBeVisible();
  const availableCash = (await hint.textContent()).replace(/^Available: /, '').replace(/ so.m$| UZS$| сум$/, '').trim();
  const amount = dialog.locator('#exchange-amount');
  await amount.fill('');
  await amount.pressSequentially('999999999');
  await expect(amount).toHaveValue(availableCash);
});

test.describe('a new sign-up with no club', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('AUTH-004 sees the approval screen on any path and cannot publish a brand page', async ({ page, context }) => {
    await context.addCookies([englishCookie]);
    await page.goto('/login?next=/daily-cash');
    await page.locator('#login-email').fill(pendingAccount.email);
    await page.locator('#login-password').fill(pendingAccount.password);
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for owner approval', level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/daily-cash$/);

    const brand = { owner_id: pendingAccount.id, slug: 'stolen-brand', name: 'Pixel Gaming', is_published: true };
    expect((await restAs(pendingAccount, 'POST', 'showcase_brands', brand)).status).toBe(403);
  });
});

test.describe('as an admin', () => {
  test.use({ storageState: storageStatePath('admin') });

  test('REP-012 an admin collects an entry\'s money from Entry details only once the owner grants Collection', async ({ page }) => {
    await page.goto('/reports');
    await page.getByText('E2E fixture').first().click();
    const details = page.getByRole('dialog', { name: 'Entry details' });
    await expect(details.getByRole('heading', { name: 'By payment method' })).toBeVisible();
    // An admin on role defaults may not collect, and nothing on the sheet puts money into the reserve.
    await expect(details.getByRole('button', { name: /^Collect / })).toHaveCount(0);
    await expect(details.getByRole('button', { name: /to reserve$/ })).toHaveCount(0);

    // The owner ticks Collection on Team (the same write the Team page makes).
    const defaults = ['dashboard', 'daily_cash', 'closing_stock', 'stock_purchase', 'expenses', 'reports', 'owner_profit', 'debts', 'inventory', 'settings'];
    const granted = await restAs(accounts.owner, 'PATCH', `club_memberships?club_id=eq.${clubs.arcade.id}&user_id=eq.${accounts.admin.id}`, { feature_access: [...defaults, 'collection'] });
    expect(granted.status).toBe(200);
    await page.reload();
    await page.getByText('E2E fixture').first().click();
    await details.getByRole('button', { name: 'Collect PlayStation' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Collected: PlayStation ${uzs(dailyCash.arcade.playstation_income)} UZS` })).toBeVisible();
    await expect(details.getByRole('img', { name: 'PlayStation collected' })).toBeVisible();
    await expect(details.getByRole('link', { name: /Collected on this day/ })).toContainText(uzs(dailyCash.arcade.playstation_income));

    const rows = await (await restAs(accounts.owner, 'GET', `money_collections?select=payment_method,amount,date,collected_by&club_id=eq.${clubs.arcade.id}`)).json();
    expect(rows).toEqual([{ payment_method: 'playstation', amount: dailyCash.arcade.playstation_income, date: today, collected_by: accounts.admin.id }]);
    const reserve = await (await restAs(accounts.owner, 'GET', `owner_reserve_entries?select=id&club_id=eq.${clubs.arcade.id}`)).json();
    expect(reserve).toEqual([]);
  });

  test('STOCK-009 an admin records and adds to a write-off on its own page but cannot reduce it, see its cost or charge it; the owner charges the shortage to an employee', async ({ page, browser }) => {
    // The owner writes off 2 colas: 62 counted becomes 60, 12 still sold.
    const saved = await restAs(accounts.owner, 'POST', 'rpc/save_closing_stock_counts', {
      p_club_id: clubs.arcade.id,
      p_date: today,
      p_counts: [{ product_id: products.cola.id, closing_stock: expected.colaStock - 2, sold_quantity: 12, adjustment_quantity: -2, adjustment_reason: 'shortage', giveaway_quantity: 0 }],
    });
    expect(saved.status).toBe(200);

    // Closing Stock keeps its button for admins too; the cost and badges stay owner-only.
    await page.goto('/closing-stock');
    await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Write-off' })).toBeVisible();
    expect(await pageText(page)).not.toContain('Shortage');

    // Write-offs is a tab of the bar section.
    await openTab(page, 'Write-offs');
    await expect(page).toHaveURL(/\/write-offs$/);
    // Today's table and the month ledger below it both list the owner's write-off.
    await expect(page.getByRole('heading', { name: 'Write-offs and corrections by month' })).toBeVisible();
    await expect(page.getByRole('cell', { name: products.cola.name })).toHaveCount(2);
    const writeOffsText = await pageText(page);
    // Money stays the owner's: an admin reads units only.
    expect(writeOffsText).not.toContain('Loss at cost');
    expect(writeOffsText).not.toContain('Value at cost');

    await page.getByRole('button', { name: 'Write off bar stock' }).click();
    const dialog = page.getByRole('dialog', { name: 'Write off bar stock' });
    await dialog.locator('#write-off-product').selectOption(products.cola.id);
    const counted = dialog.getByRole('textbox', { name: 'How many are there now (pcs)' });
    // What is recorded is shown and never filled in as the count.
    await expect(counted).toHaveValue('');
    await expect(dialog).toContainText('Recorded on this day: 2 pcs missing. The stock in the app already counts it.');
    const shown = expected.colaStock - 2;
    // The day's saved sales stand in their own field: with nothing new sold, the count says all there is.
    await expect(dialog.getByRole('textbox', { name: 'Sold today so far (pcs)' })).toHaveValue('12');
    await counted.fill(String(shown));
    await expect(dialog.getByRole('button', { name: 'Nothing to record' })).toBeDisabled();
    // A count that reduces the owner's write-off is refused before it reaches the database.
    await counted.fill(String(shown + 1));
    await expect(dialog.getByRole('button', { name: 'Record 1 extra' })).toBeDisabled();
    await expect(dialog).toContainText('the owner can reduce, replace or remove it');
    await expect(dialog.getByRole('button', { name: /^Remove write-off/ })).toHaveCount(0);
    await counted.fill(String(shown - 1));
    await expect(dialog).toContainText(`In the app ${shown}, counted ${shown - 1}: 1 missing`);
    await dialog.locator('#write-off-note').fill('E2E one more missing');
    await dialog.getByRole('button', { name: 'Record 1 missing' }).click();
    // It asks once more, with both numbers and the day's total.
    const question = page.getByRole('dialog', { name: 'Record 1 pcs missing?' });
    await expect(question).toContainText(`in the app ${shown} pcs, you counted ${shown - 1} pcs. Recorded for the day in total: 3 pcs missing.`);
    await question.getByRole('button', { name: 'Record 1 missing' }).click();
    await expect(page.getByText(`Count saved: ${shown - 1} pcs in stock`)).toBeVisible();

    const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=adjustment_quantity,adjustment_reason,closing_stock,sold_quantity,writeoff_cost&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.cola.id}&date=eq.${today}`)).json();
    expect({ ...count, adjustment_quantity: Number(count.adjustment_quantity), closing_stock: Number(count.closing_stock), sold_quantity: Number(count.sold_quantity), writeoff_cost: Number(count.writeoff_cost) }).toEqual({
      adjustment_quantity: -3, adjustment_reason: 'shortage: E2E one more missing', closing_stock: expected.colaStock - 3, sold_quantity: 12, writeoff_cost: 3 * products.cola.cost_price,
    });

    // The database refuses a reduction from an admin, whatever the browser sends.
    const reduced = await restAs(accounts.admin, 'POST', 'rpc/save_closing_stock_counts', {
      p_club_id: clubs.arcade.id,
      p_date: today,
      p_counts: [{ product_id: products.cola.id, closing_stock: expected.colaStock - 1, sold_quantity: 12, adjustment_quantity: -1, adjustment_reason: 'shortage', giveaway_quantity: 0 }],
    });
    expect(reduced.status).toBe(403);

    await page.goto('/reports?view=writeOffs');
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
    expect(await pageText(page)).not.toContain('Write-offs');

    // Who answers for a shortage is the owner's (215): the admin sees no status and no charge action.
    await page.goto('/write-offs');
    await expect(page.getByRole('heading', { name: 'Write-offs and corrections by month' })).toBeVisible();
    const adminText = await pageText(page);
    for (const text of ['Charge to employee', 'Not charged', 'Charged to staff']) expect(adminText).not.toContain(text);

    // The owner charges the 3 missing colas to an employee at sale price and sees the debt on the employee.
    const employee = crypto.randomUUID();
    expect((await restAs(accounts.owner, 'POST', 'rpc/save_salary_employee', {
      p_club_id: clubs.arcade.id, p_employee_id: employee, p_name: 'E2E Dilshod', p_job_title: 'Admin',
      p_effective_date: today, p_salary_type: 'daily', p_amount: 100000, p_kpi_percent: 0, p_active: true,
    })).ok).toBe(true);
    const charge = 3 * products.cola.sale_price;
    const ownerContext = await browser.newContext({ baseURL: appUrl, storageState: storageStatePath('owner'), locale: 'en-US', timezoneId: 'Asia/Tashkent', viewport: { width: 1280, height: 900 } });
    try {
      const owner = await ownerContext.newPage();
      await owner.goto('/write-offs');
      await expect(owner.getByRole('radio', { name: /^Not charged/ })).toBeVisible();
      await owner.getByRole('button', { name: 'Charge to employee' }).click();
      const sheet = owner.getByRole('dialog', { name: 'Charge the shortage to employees' });
      await expect(sheet).toContainText(`Sale price · ${uzs(charge)} UZS`);
      await expect(sheet).toContainText(`Cost price · ${uzs(3 * products.cola.cost_price)} UZS`);
      await sheet.getByRole('checkbox', { name: /E2E Dilshod/ }).check();
      await expect(sheet.getByRole('textbox', { name: 'Share of E2E Dilshod' })).toHaveValue(uzs(charge));
      await sheet.getByRole('button', { name: `Charge ${uzs(charge)} UZS` }).click();
      await expect(owner.getByText('Charged to 1 employee')).toBeVisible();
      await expect(owner.getByRole('radio', { name: /^Not charged/ })).toHaveCount(0);
      await expect.poll(async () => (await (await restAs(accounts.owner, 'GET', `salary_entries?select=kind,amount,date&employee_id=eq.${employee}&kind=eq.shortage_charge`)).json())
        .map(row => [row.kind, Number(row.amount), row.date])).toEqual([['shortage_charge', charge, today]]);
      // The charged shortage cannot be reduced under the charge any more.
      const reducedCharged = await restAs(accounts.owner, 'POST', 'rpc/save_closing_stock_counts', {
        p_club_id: clubs.arcade.id,
        p_date: today,
        p_counts: [{ product_id: products.cola.id, closing_stock: expected.colaStock - 1, sold_quantity: 12, adjustment_quantity: -1, adjustment_reason: 'shortage', giveaway_quantity: 0 }],
      });
      expect(reducedCharged.ok).toBe(false);

      // The charge takes its money, at most the write-off's cost, off the day's bar cost (228):
      // charged at sale price, the credit is the whole cost, so the row's bar cost loses it.
      const [credited] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=charge_credit,writeoff_cost&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.cola.id}&date=eq.${today}`)).json();
      expect(Number(credited.charge_credit)).toBe(Math.min(charge, Number(credited.writeoff_cost)));
      // The daily report names it under the cost of goods and opens Write-offs from it (DR-R33).
      await owner.goto(`/daily-report?date=${today}`);
      await expect(owner.getByRole('link', { name: /^Charged to staff \(shortages\)/ })).toHaveAttribute('href', '/write-offs');
      // Closing Stock's Bar profit is the saved one, credit included, and says so; the owner sees who (CLS-R57).
      // (The amount is left loose: other tests may charge shortages of the same day.)
      await owner.goto('/closing-stock');
      await expect.poll(() => pageText(owner)).toMatch(/Charged to staff \+[^\n]+ UZS: [^\n]*E2E Dilshod/);

      // Reports' Write-offs tab shows the charge read-only: status and names, no charge action.
      await owner.goto(`/reports?from=${today}&to=${today}&view=writeOffs`);
      await expect(owner.getByRole('cell', { name: products.cola.name }).first()).toBeVisible();
      await expect.poll(() => pageText(owner)).toMatch(/Charged\s+E2E Dilshod/);
      await expect(owner.getByRole('button', { name: 'Charge to employee' })).toHaveCount(0);

      // Owner Profit's write-offs card says what the charges took off bar cost, what is left in it
      // and what staff repaid so far (OWN-R58).
      await owner.goto('/money-taken');
      // (Amounts are left loose: other tests may charge shortages of the same month.)
      const chargedRow = owner.getByRole('region', { name: 'Shortages charged to staff' });
      await expect(chargedRow).toBeVisible();
      for (const label of ['Charged to staff', 'Left in bar cost', 'Repaid so far']) {
        await expect(chargedRow.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('href', '/write-offs');
      }

      await owner.goto(`/salaries/employees/${employee}`);
      const owes = owner.locator('#main-content').getByRole('button', { name: /Owes/ });
      await expect(owes).toContainText(uzs(charge));
      await expect(owes).toContainText(`Loans ${uzs(0)} UZS · Bar shortages ${uzs(charge)} UZS`);
    } finally {
      await ownerContext.close();
    }
  });
});

test('NAV-001 the bar, owner profit, reports and team sections each open from one sidebar item and switch by tabs; the reserve has its own item', async ({ page }) => {
  await page.goto('/dashboard');
  const nav = page.getByRole('navigation');
  // The pages inside a section are no longer separate sidebar items.
  for (const label of ['Closing Stock', 'Stock Purchase', 'Products', 'Promotions', 'Edit history']) {
    await expect(nav.getByRole('link', { name: label, exact: true })).toHaveCount(0);
  }
  await open(page, 'Bar', 'Closing Stock');
  await expect(nav.getByRole('link', { name: 'Bar', exact: true })).toHaveAttribute('aria-current', 'page');
  for (const tab of ['Stock Purchase', 'Products', 'Promotions']) {
    await openTab(page, tab);
    await expect(nav.getByRole('link', { name: 'Bar', exact: true })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page).toHaveURL(/\/promotions$/);

  // Owner Profit is the month on screen with its trend and history as a second tab (OWN-R01, OWN-R64);
  // the reserve is the next sidebar item, lit on its own (not Owner Profit, not Team).
  await open(page, 'Owner Profit');
  await expect(nav.getByRole('link', { name: 'Owner Profit', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'Month profit', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where the money is now' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Owner profit by month' })).toHaveCount(0);
  await openTab(page, 'History', 'Owner Profit');
  await expect(page).toHaveURL(/\/money-taken\/history$/);
  await expect(page.getByRole('heading', { name: 'Owner profit by month' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Withdrawal history' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Owner Profit', exact: true })).toHaveAttribute('aria-current', 'page');
  await open(page, 'Reserve');
  await expect(page).toHaveURL(/\/reserve$/);
  await expect(page.getByRole('radiogroup', { name: 'Section pages' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Reserve', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Owner Profit', exact: true })).not.toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: /^Team/ })).not.toHaveAttribute('aria-current', 'page');

  // The day and month profit reports are tabs of Reports, next to its own views.
  await open(page, 'Reports');
  const reportTabs = page.getByRole('radiogroup', { name: 'Reports view' });
  await reportTabs.getByRole('radio', { name: 'Day', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Daily Report', level: 1 })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Reports', exact: true })).toHaveAttribute('aria-current', 'page');
  await reportTabs.getByRole('radio', { name: 'Month', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Monthly Report', level: 1 })).toBeVisible();
  // Collected money is a page of its own in the same row; every tab opens on the period shown
  // (here the month report's month, through today).
  await reportTabs.getByRole('radio', { name: 'Collected', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/collected\\?from=${today.slice(0, 7)}-01&to=${today}$`));
  await expect(page.getByRole('heading', { name: 'Collected money', level: 1 })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Reports', exact: true })).toHaveAttribute('aria-current', 'page');

  // The Team item carries the count of open access requests, so match it by its start.
  const team = nav.getByRole('link', { name: /^Team/ });
  await team.click();
  await expect(page.getByRole('heading', { name: 'Team', level: 1 })).toBeVisible();
  await openTab(page, 'Edit history');
  await expect(page).toHaveURL(/\/history$/);
  await expect(team).toHaveAttribute('aria-current', 'page');
});

test.describe('as a viewer', () => {
  test.use({ storageState: storageStatePath('viewer') });

  test('AUTH-003 EXP-002 a viewer sees read-only pages and every write is refused by the server', async ({ page }) => {
    // Viewers get no write pages at all: the sidebar hides them and a direct visit is sent to an allowed page.
    await page.goto('/stock-purchase');
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    await expect(page).not.toHaveURL(/stock-purchase/);
    // The reserve is the owner's: its dashboard tile is not there for a viewer.
    await expect(page.locator('#main-content').getByText('In the reserve', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Daily Cash', exact: true })).toHaveCount(0);
    // Of the Bar section a viewer has the catalog only: the item opens it, with no tabs to the write pages.
    await open(page, 'Bar', 'Products');
    await expect(page.getByRole('radiogroup', { name: 'Section pages' })).toHaveCount(0);
    await open(page, 'Debts');
    await expect(page.locator('#main-content')).toContainText('E2E Alibek');
    await expect(page.getByRole('button', { name: 'Accept payment' })).toHaveCount(0);
    // The expense route runs as the viewer: RLS refuses the insert.
    const response = await page.request.post('/api/expenses', { data: { clubId: clubs.arcade.id, date: today, amount: 1000, category: 'cleaning', paymentMethod: 'cash', paymentSource: 'game_club', comment: 'Cleaning service for both halls' } });
    expect(response.status()).toBe(403);
    // Straight to the database API with the viewer's own token: RLS, not the UI, is the boundary.
    expect((await restAs(accounts.viewer, 'POST', 'new_debts', { club_id: clubs.arcade.id, person_name: 'E2E Intruder', amount: 1, remaining_amount: 1, date: today, category: 'other', status: 'unpaid', comment: 'Played four hours, pays tomorrow', created_by: accounts.viewer.id })).status).toBe(403);
    expect((await restAs(accounts.viewer, 'POST', 'rpc/record_stock_purchase', { p_club_id: clubs.arcade.id, p_date: today, p_product_id: products.cola.id, p_quantity: 1, p_cost_price: 1 })).status).toBe(403);
    // A member of E2E Arcade only: the other club's ledgers are invisible, not just empty on screen.
    expect(await (await restAs(accounts.viewer, 'GET', `products?select=id&club_id=eq.${clubs.arena.id}`)).json()).toEqual([]);
    const rows = await (await restAs(accounts.owner, 'GET', `expenses?select=id&club_id=eq.${clubs.arcade.id}`)).json();
    // The owner-only health check is refused to a member, not reported as missing migrations.
    expect((await restAs(accounts.viewer, 'POST', 'rpc/get_migration_health', { p_club_id: clubs.arcade.id })).status).toBe(403);
    // The edit history is a tab of the owner-only Team section: no nav link, and RLS returns no rows to a member.
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Team', exact: true })).toHaveCount(0);
    // The reserve is the owner's too: no sidebar item.
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Reserve', exact: true })).toHaveCount(0);
    expect(await (await restAs(accounts.viewer, 'GET', `entry_audit_logs?select=id&club_id=eq.${clubs.arcade.id}`)).json()).toEqual([]);
    expect(rows).toHaveLength(expenses.length);
  });
});

test('I18N-003 switching language keeps the figures and formats money as 1 000 000', async ({ page }) => {
  await page.goto('/');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);
  await page.getByRole('group', { name: 'Language / Язык / Til' }).getByRole('button', { name: 'Русский' }).click();
  await expect(page.getByRole('heading', { name: 'Панель управления', level: 1 })).toBeVisible();
  await expectDashboardAmount(page, 'Доход клуба', expected.gameClubIncome);
  expect(uzs(expected.gameClubIncome)).toBe('3 450 000');
  await page.getByRole('group', { name: 'Language / Язык / Til' }).getByRole('button', { name: "O'zbekcha" }).click();
  await expect(page.getByRole('heading', { name: 'Boshqaruv paneli', level: 1 })).toBeVisible();
  await expectDashboardAmount(page, 'Klub daromadi', expected.gameClubIncome);
  expect(await pageText(page)).not.toMatch(/\b(dashboard|common|nav)\.[a-zA-Z]+\b/);
});

test('DASH-010 the month picker shows an earlier month', async ({ page }) => {
  await page.goto('/dashboard');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);

  const [year, month] = today.split('-').map(Number);
  const label = date => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
  // Exact: the month's calendar days are buttons named "2 November 2026: …" too.
  await page.getByRole('button', { name: label(new Date(Date.UTC(year, month - 1, 1))), exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Select month' });
  // Next month cannot be picked; January looks back a year.
  await expect(picker.getByRole('button', { name: label(new Date(Date.UTC(year, month, 1))) })).toHaveCount(month === 12 ? 0 : 1);
  if (month < 12) await expect(picker.getByRole('button', { name: label(new Date(Date.UTC(year, month, 1))) })).toBeDisabled();
  if (month === 1) await picker.getByRole('button', { name: 'Previous year' }).click();
  await picker.getByRole('button', { name: label(new Date(Date.UTC(year, month - 2, 1))) }).click();

  // The fixture has nothing before this month: the figures are that month's.
  await expectDashboardAmount(page, 'Game Club Income', 0);
  await expect(page.getByRole('button', { name: label(new Date(Date.UTC(year, month - 2, 1))), exact: true })).toBeVisible();

  // The month is in the link, and a reload opens it again (DASH-R27).
  const earlier = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  await expect(page).toHaveURL(new RegExp(`[?&]month=${earlier}(&|$)`));
  await page.reload();
  await expectDashboardAmount(page, 'Game Club Income', 0);
  await expect(page.getByRole('button', { name: label(new Date(Date.UTC(year, month - 2, 1))), exact: true })).toBeVisible();
});

test('DASH-012 the bar\'s money left and its till line each open one dialog with both lists, which the card no longer carries', async ({ page }) => {
  const barLeft = expected.barSales - expected.stockPurchaseCost; // 48 000, all of it still in the till
  const main = page.locator('#main-content');
  await page.goto('/dashboard');
  const tile = main.getByRole('button', { name: /^Bar left for / });
  // The till is its own read in the browser: once its line is there, the page answers taps.
  const tillLine = main.getByRole('button', { name: `In the bar till now: ${uzs(barLeft)} UZS` });
  await expect(tillLine).toBeVisible();
  await expect(tile).toHaveCount(1);
  await expect(main).not.toContainText('From profit to money left');
  await expect(main).not.toContainText('to the till now');

  const dialog = page.getByRole('dialog', { name: /^Bar left for / });
  for (const opener of [tile, tillLine]) {
    await opener.click();
    await expect(dialog).toContainText('From profit to money left');
    await expect(dialog.getByTestId('bar-till-bridge')).toContainText(`In the bar till now${uzs(barLeft)} UZS`);
    // What the tile and the line opened before is on their figures in the dialog.
    const moneyLeft = dialog.getByRole('link', { name: /^Bar left for / });
    await expect(moneyLeft).toHaveCount(2);
    for (const link of await moneyLeft.all()) await expect(link).toHaveAttribute('href', new RegExp(`^/bar-money-details\\?from=${month}-01&to=`));
    await expect(dialog.getByRole('link', { name: /^In the bar till now: / })).toHaveAttribute('href', new RegExp(`^/reports\\?from=${month}-01&to=`));
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(dialog).toHaveCount(0);
  }

  // Leaving the page with a "?" open over the dialog unmounts both at once, and the page left to still scrolls.
  await page.goto('/debts');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await open(page, 'Dashboard');
  await expect(tillLine).toBeVisible();
  await page.evaluate(() => { window.sameDocument = true; });
  await tile.click();
  await dialog.getByRole('button', { name: 'About From profit to money left' }).click();
  await expect(page.getByRole('dialog', { name: 'From profit to money left' })).toBeVisible();
  const bodyOverflow = () => page.evaluate(() => document.body.style.overflow);
  expect(await bodyOverflow()).toBe('hidden');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(bodyOverflow).toBe('');
  // Back was a move inside the app, not a reload, which would have cleared the style by itself.
  expect(await page.evaluate(() => window.sameDocument)).toBe(true);
});

test('STOCK-019 a chart whose file does not load leaves a note in its place, and Closing Stock works', async ({ page }) => {
  // The donut's own file: the one of its files that no page loads from the start (`<id>.<hash>.js`).
  const manifest = JSON.parse(await readFile('.next/react-loadable-manifest.json', 'utf8'));
  const { files } = manifest['app/(dashboard)/closing-stock/StockGlance.tsx -> @/components/charts/DonutBreakdown'];
  const donut = files.find(file => /\/\d+\.[0-9a-f]+\.js$/.test(file)).split('/').pop();
  let asked = 0;
  await page.route(`**/${donut}*`, route => { asked += 1; return route.abort(); });
  const recorded = page.waitForResponse(response => response.url().endsWith('/rest/v1/rpc/record_browser_error'));

  await page.goto('/closing-stock');
  await expect(page.getByText('The chart did not load. Reload the page to try again.')).toBeVisible();
  expect(asked).toBe(2);
  await expect(page.getByRole('button', { name: `Open ${products.cola.name}` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Open ${products.snickers.name}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Stock Counts' }).first()).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);

  // The database took the record: the file, and nothing of who or where beyond the page.
  const response = await recorded;
  expect(response.status()).toBe(204);
  expect(response.request().postDataJSON()).toMatchObject({ p_source: 'chart', p_page: '/closing-stock', p_name: 'ChunkLoadError', p_digest: null, p_chunk: donut, p_section: null });
});

// An extension's id: code that changed the page's own functions and calls itself for ever when the picture cards arrive.
const extension = 'bmnlcjabgnpnenekpadlanbbkooimhnj';
/** Runs `patch` in the page before the app, as that extension's script; it calls wrapAgain() to go round for ever. */
const patchPage = (page, patch) => page.addInitScript(source => { (0, eval)(source); }, `
  function wrapAgain(...args) { return wrapAgain(...args) + 1; }
  const holds = (node, selector) => node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector) !== null);
  /** The function \`name\` of every node, going round when \`when\` is true of a node already on the page and its child. */
  const wrapInsert = (selector) => {
    for (const name of ['appendChild', 'insertBefore']) {
      const original = Node.prototype[name];
      Node.prototype[name] = function (child, ...rest) {
        if (this.isConnected && holds(child, selector)) wrapAgain(child);
        return original.call(this, child, ...rest);
      };
    }
  };
  ${patch}
  //# sourceURL=chrome-extension://${extension}/content.js`);
const insertCards = `wrapInsert('[data-view="cards"]');`;
// The cards' skeleton, and the cards: both are in the products card, a <section>.
const removeCards = `
  const remove = Node.prototype.removeChild;
  Node.prototype.removeChild = function (child) {
    if (this.isConnected && child.nodeType === 1 && this.closest('section') && (child.matches('[data-view="cards"]') || (child.matches('[role="status"]') && child.querySelector('.aspect-square')))) wrapAgain(child);
    return remove.call(this, child);
  };`;
const cardsNote = 'The picture cards could not be shown, so this is the table. Anything you entered is kept.';

for (const [when, patch] of [
  ['drawing them', `
    const original = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (name === 'data-view' && value === 'cards') wrapAgain(name, value);
      return original.call(this, name, value);
    };`],
  ['putting them into the page', insertCards],
  ['taking their skeleton out of the page', removeCards],
  ['putting them in and taking anything of theirs out', insertCards + removeCards],
  // The products' own box as well, so it stays on the page with the skeleton in it.
  ['taking out their skeleton or anything that holds it', `
    const remove = Node.prototype.removeChild;
    Node.prototype.removeChild = function (child) {
      if (this.isConnected && this.closest('section') && holds(child, '.aspect-square')) wrapAgain(child);
      return remove.call(this, child);
    };`],
]) {
  test(`STOCK-020 code from outside the app that breaks the picture cards when ${when} leaves the count table, and the day saves`, async ({ page }) => {
    await patchPage(page, patch);
    const sent = [];
    page.on('request', request => { if (request.url().endsWith('/rest/v1/rpc/record_browser_error')) sent.push(request.postDataJSON()); });
    const recorded = page.waitForResponse(response => response.url().endsWith('/rest/v1/rpc/record_browser_error'));
    const announced = page.waitForResponse(response => response.url().endsWith('/api/page-failures'));

    await page.goto('/closing-stock');
    await expect(page.getByText(cardsNote)).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    expect((await recorded).status()).toBe(204);
    // None of our files are in the stack: the record says whose code it was. One failure is one record.
    expect(sent).toEqual([expect.objectContaining({
      p_source: 'page', p_page: '/closing-stock', p_name: 'RangeError', p_frames: [],
      p_section: 'cards', p_reason: 'stack_overflow', p_outside: Array(10).fill(`extension ${extension} wrapAgain()`),
    })]);
    // The owners are to be told that a part of this club's page failed (SHELL-R69); no bot is set up here, so nobody is.
    expect((await announced).status()).toBe(200);
    expect((await announced).request().postDataJSON()).toEqual({ clubId: clubs.arcade.id, page: '/closing-stock', part: true });

    const table = page.getByRole('table');
    await expect(table.getByText(products.cola.name)).toBeVisible();
    await expect(table.locator('[data-product-image]')).toHaveCount(0);
    // Nothing of the cards is left beside it.
    await expect(page.locator('[data-view="cards"], section .aspect-square')).toHaveCount(0);
    // The fixture counted 18 of 30: one more sold.
    await table.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` }).fill('17');
    await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
    await expect(page.getByText('Stock counts saved')).toBeVisible();
    const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=closing_stock,sold_quantity&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.snickers.id}&date=eq.${today}`)).json();
    expect([Number(count.closing_stock), Number(count.sold_quantity)]).toEqual([17, 13]);
  });
}

test('STOCK-020 when the count table cannot be put into the page either, the header and Save stay with a note to reload', async ({ page }) => {
  await patchPage(page, `wrapInsert('[data-view="cards"], .stack-table');`);
  await page.goto('/closing-stock');
  await expect(page.getByText('The products could not be shown. If you entered counts, save them first, then reload the page.')).toBeVisible();
  await expect(page.getByText(cardsNote)).toHaveCount(0);
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
  // Nothing was typed and nobody can see the products, so there is nothing to save.
  await expect(page.getByRole('button', { name: 'Save Stock Counts' }).first()).toBeDisabled();
  await expect(page.getByText('Best sellers today')).toBeVisible();
});

test('STOCK-025 when the date picker, the search box and the category chips cannot be shown, the day stays in sight and the count saves', async ({ page }) => {
  await patchPage(page, `wrapInsert('button[aria-label="Date"], input[type="search"], [role="radiogroup"][aria-label="Category"]');`);
  const sent = [];
  page.on('request', request => { if (request.url().endsWith('/rest/v1/rpc/record_browser_error')) sent.push(request.postDataJSON()); });
  await page.goto('/closing-stock');
  await expect(page.locator('[data-view="cards"]')).toBeVisible();
  await expect(page.getByText(/^Date: \d/)).toBeVisible();
  await expect(page.getByText('This part could not be shown. The rest of the page works.')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Date', exact: true })).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'Category' })).toHaveCount(0);
  // A product looked up from the glance hides no other: the search that would bring them back is not there.
  await page.locator('ol').getByRole('button', { name: products.cola.name }).click();
  await expect(page.getByRole('button', { name: `Open ${products.snickers.name}` })).toBeVisible();
  await page.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` }).fill('17');
  await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  expect(sent).toEqual([expect.objectContaining({ p_source: 'page', p_page: '/closing-stock', p_section: null, p_reason: 'stack_overflow' })]);
});

test('CMD-002 a command palette that cannot be shown closes and leaves the page with its count, and opens once it can', async ({ page }) => {
  await patchPage(page, `
    for (const name of ['appendChild', 'insertBefore']) {
      const original = Node.prototype[name];
      Node.prototype[name] = function (child, ...rest) {
        if (window.breakPalette && this.isConnected && holds(child, '[role="combobox"]')) wrapAgain(child);
        return original.call(this, child, ...rest);
      };
    }`);
  await page.goto('/closing-stock');
  const count = page.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` });
  await count.fill('17');
  // The shortcut works by now; then it is broken.
  await openCommandPalette(page);
  await page.keyboard.press('Escape');
  const palette = page.getByRole('dialog', { name: 'Search and commands' });
  await expect(palette).toHaveCount(0);
  await page.evaluate(() => { window.breakPalette = true; });
  const recorded = page.waitForRequest(request => request.url().endsWith('/rest/v1/rpc/record_browser_error'));
  await page.keyboard.press('Control+k');
  expect((await recorded).postDataJSON()).toMatchObject({ p_source: 'page', p_page: '/closing-stock', p_section: null, p_reason: 'stack_overflow' });
  await page.keyboard.press('Control+k');
  await expect(palette).toHaveCount(0);
  await expect(count).toHaveValue('17');
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.getByText('Unsaved changes').first()).toBeVisible();
  await page.evaluate(() => { window.breakPalette = false; });
  await openCommandPalette(page);
});

test('SYS-003 when the shell itself fails, the page says so in three languages, reloads and leads to the dashboard', async ({ page }) => {
  // The shell asks for the width of the screen while it is drawn, outside every page's own error card.
  await page.addInitScript(() => {
    const original = window.matchMedia;
    window.matchMedia = query => { if (query === '(min-width: 1024px)' && !sessionStorage.getItem('mended')) throw new TypeError('broken'); return original.call(window, query); };
  });
  const recorded = page.waitForRequest(request => request.url().endsWith('/rest/v1/rpc/record_browser_error'));
  await page.goto('/closing-stock');
  const alert = page.getByRole('alert').filter({ hasText: 'The page did not open. Reload it.' });
  await expect(alert).toContainText('Страница не открылась. Обновите её.');
  await expect(alert).toContainText('Sahifa ochilmadi. Uni yangilang.');
  expect((await recorded).postDataJSON()).toMatchObject({ p_source: 'page', p_page: '/closing-stock', p_name: 'TypeError', p_section: null });
  await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
  await page.evaluate(() => sessionStorage.setItem('mended', '1'));
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test('STOCK-021 changing the view keeps the scroll position, also when the cards fail', async ({ page }) => {
  await patchPage(page, `
    for (const name of ['appendChild', 'insertBefore']) {
      const original = Node.prototype[name];
      Node.prototype[name] = function (child, ...rest) {
        if (window.breakCards && this.isConnected && holds(child, '[data-view="cards"]')) wrapAgain(child);
        return original.call(this, child, ...rest);
      };
    }`);
  await page.goto('/closing-stock');
  const view = page.getByRole('radiogroup', { name: 'View' });
  await expect(page.locator('[data-view="cards"]')).toBeVisible();
  // The day's rows, the glance and its chart have all come and the page has stopped moving.
  let height = 0;
  await expect.poll(async () => { const before = height; height = await page.evaluate(() => document.documentElement.scrollHeight); return height === before; }, { intervals: [700] }).toBe(true);
  // Without the products the page is no taller than the window, so a browser that measures it then goes back to the top.
  // Safari does so as soon as the page is shorter than where it is scrolled to.
  const scrolled = 120;
  await page.evaluate(y => window.scrollTo(0, y), scrolled);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  const pick = async name => { await view.getByRole('radio', { name, exact: true }).click(); await page.waitForTimeout(300); };

  await pick('Table');
  await expect(page.getByRole('table')).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await pick('Cards');
  await expect(page.locator('[data-view="cards"]')).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await pick('Table');
  await page.evaluate(() => { window.breakCards = true; });
  await pick('Cards');
  await expect(page.getByText(cardsNote)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

// What the error records of a club's computer showed on 1 January 2027: an extension or antivirus had replaced
// Object.getOwnPropertyDescriptor, which React calls for every input, with calls of its own inside one another
// until the browser stopped them. First the endless kind, then the kind that is put on again whenever the page changes.
for (const [when, patch] of [
  ['before the app starts', `
    const loop = function getOwnPropertyDescriptor(target, key) { return loop(target, key); };
    Object.getOwnPropertyDescriptor = loop;
    window.replaced = 1;`],
  ['before the app starts, on Object and Reflect and hidden as native code', `
    const loop = { getOwnPropertyDescriptor(target, key) { return loop.getOwnPropertyDescriptor(target, key); } };
    Object.getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor = loop.getOwnPropertyDescriptor;
    const source = Function.prototype.toString;
    Function.prototype.toString = function () { return this === loop.getOwnPropertyDescriptor ? 'function getOwnPropertyDescriptor() { [native code] }' : source.call(this); };
    window.replaced = 1;`],
  ['before the app starts, in the page but not in its frames', `
    if (window === top) {
      const loop = function getOwnPropertyDescriptor(target, key) { return loop(target, key); };
      Object.getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor = loop;
      window.replaced = 1;
    }`],
  ['again and again while the page is open', `
    const hidden = ['webdriver'];
    window.replaced = 0;
    new MutationObserver(() => {
      for (let times = 0; times < 2000; times += 1) {
        const before = Object.getOwnPropertyDescriptor;
        Object.getOwnPropertyDescriptor = function getOwnPropertyDescriptor(target, key) { return hidden.includes(key) ? undefined : before(target, key); };
      }
      window.replaced += 1;
    }).observe(document, { childList: true, subtree: true });`],
]) {
  test(`STOCK-022 code from outside that breaks a browser function ${when} breaks nothing on the page, and the day saves`, async ({ page }) => {
    await page.addInitScript(`(() => { ${patch} })();`);
    const records = [];
    page.on('request', request => { if (request.url().endsWith('/rest/v1/rpc/record_browser_error')) records.push(request.postData()); });
    await page.goto('/closing-stock');
    await expect(page.locator('[data-view="cards"]')).toBeVisible();
    // The fixture counted 18 of 30: one more sold.
    await page.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` }).fill('17');
    await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
    await expect(page.getByText('Stock counts saved')).toBeVisible();
    const [count] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=closing_stock&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.snickers.id}&date=eq.${today}`)).json();
    expect(Number(count.closing_stock)).toBe(17);
    expect(await page.evaluate(() => window.replaced)).toBeGreaterThan(0);
    expect(records).toEqual([]);
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('STOCK-020 cards that break while a count is typed leave the count, and the Save bar comes back', async ({ page }) => {
    // The patch waits for the count: the next time a card changes, it goes round.
    await patchPage(page, `
      const original = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, value) {
        if (window.breakCards && this.closest('[data-view="cards"]')) wrapAgain(name, value);
        return original.call(this, name, value);
      };
      // Safari says nothing when the field that has focus is taken off the page.
      document.addEventListener('focusout', event => { if (window.breakCards) event.stopImmediatePropagation(); }, true);`);
    await page.goto('/closing-stock');
    const count = page.getByRole('textbox', { name: `Closing Stock · ${products.snickers.name}` });
    const save = page.getByRole('button', { name: 'Save Stock Counts' });
    await count.fill('17');
    // The bar steps aside while a field is typed in; the header's button is not on a phone.
    await expect(save).toHaveCount(0);
    await page.evaluate(() => { window.breakCards = true; });
    await count.fill('0');
    await expect(page.getByText(cardsNote)).toBeVisible();
    await expect(count).toHaveValue('0');
    await expect(save).toBeVisible();
  });
});

test('NET-001 losing the connection is said on the page, and the notice leaves when it returns', async ({ page, context }) => {
  await page.goto('/debts');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await expect(page.getByText('You are offline')).toHaveCount(0);
  // The debts are on screen before the connection goes, or the first load itself would fail.
  await expect(page.locator('#main-content')).toContainText('E2E Alibek');
  await context.setOffline(true);
  await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
  // The page already loaded stays on screen under the notice.
  await expect(page.locator('#main-content')).toContainText('E2E Alibek');
  await context.setOffline(false);
  await expect(page.getByText('You are offline')).toHaveCount(0);
});

test('DEBT-007 the daily report\'s debt income opens the debts added that day, and Show all debts clears it', async ({ page }) => {
  await page.goto(`/daily-report?date=${today}`);
  await expect(page.getByRole('heading', { name: 'Daily Report', level: 1 })).toBeVisible();
  await page.locator('#main-content').getByRole('link', { name: /^Debt Income/ }).click();
  await expect(page).toHaveURL(new RegExp(`/debts\\?from=${today}&to=${today}$`));
  // The card's total is the figure that was tapped: the principal of the debts added that day.
  const added = page.getByRole('region', { name: /^Added / });
  await expect(added).toContainText(`${debts.length} debts added, ${uzs(debts.reduce((sum, debt) => sum + debt.amount, 0))}`);
  for (const debt of debts) await expect(added).toContainText(debt.person_name);
  await added.getByRole('link', { name: 'Show all debts' }).click();
  await expect(page).toHaveURL(/\/debts$/);
  await expect(page.getByRole('region', { name: /^Added / })).toHaveCount(0);
  await expect(page.locator('#main-content')).toContainText('E2E Alibek');
});

test('DEBT-008 Debts export downloads the list as a spreadsheet file', async ({ page }) => {
  await page.goto('/debts');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`debts-${today}.xlsx`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await download.path());
  const sheet = workbook.worksheets[0];
  const row = number => sheet.getRow(number).values.slice(1);
  // A title block (title, club and date, export note, a gap), the header, one row per debt, then the totals.
  expect(sheet.getCell('A1').value).toBe('Debts');
  expect(row(5)).toEqual(['Person Name', 'Date', 'Amount (UZS)', 'Paid Amount (UZS)', 'Remaining (UZS)', 'Status', 'Comment']);
  expect(sheet.rowCount).toBe(5 + debts.length + 1);
  const people = Array.from({ length: debts.length }, (_, index) => sheet.getCell(6 + index, 1).value);
  expect(people).toContain('E2E Alibek');
  // Amounts are real numbers a spreadsheet can add up.
  expect(typeof sheet.getCell(6, 3).value).toBe('number');
  expect(sheet.getCell(6 + debts.length, 1).value).toBe('Total');
});

test('CMD-001 the command palette finds pages and actions from the keyboard', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  const palette = page.getByRole('dialog', { name: 'Search and commands' });
  const search = palette.getByRole('combobox');
  // The heading is server-rendered, so it can show before the shortcut listener
  // is attached; a press in that gap is lost. Press again until the palette opens.
  await expect(async () => {
    if (!(await palette.isVisible())) await page.keyboard.press('Control+k');
    await expect(search).toBeFocused({ timeout: 2000 });
  }).toPass({ timeout: 15000 });
  // Nothing typed: the quick actions, then every page.
  await expect(palette.getByRole('option').first()).toHaveText('Add an expense');
  await expect(palette.getByRole('option', { name: 'Edit history' })).toHaveCount(1);

  await search.fill('month');
  await expect(palette.getByRole('option')).toHaveText(['Monthly Report']);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Monthly Report', level: 1 })).toBeVisible();
  await expect(palette).toHaveCount(0);

  // The button in the top bar opens it too; arrows move, Enter runs the action and its form opens.
  await page.getByRole('button', { name: 'Search and commands' }).click();
  await expect(search).toHaveValue('');
  await search.fill('deb');
  await expect(palette.getByRole('option')).toHaveText(['Add a debt', 'Debts']);
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('option', { name: 'Debts' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Add Debt' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Names too: a person who owes, a product. The list opens narrowed to the one picked.
  await page.keyboard.press('Control+k');
  await search.fill('alibek');
  await expect(palette.getByRole('group', { name: 'People who owe' }).getByRole('option')).toHaveText([/E2E Alibek/]);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveValue('E2E Alibek');
  await expect(page.locator('#main-content')).not.toContainText('E2E Sardor');
  await page.keyboard.press('Control+k');
  await search.fill(products.cola.name);
  await palette.getByRole('group', { name: 'Products' }).getByRole('option', { name: products.cola.name }).first().click();
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();
  await expect(page.locator('#main-content')).toContainText(products.cola.name);
  await expect(page.locator('#main-content')).not.toContainText(products.snickers.name);

  await page.keyboard.press('Control+k');
  await search.fill('zzzz');
  await expect(palette.getByRole('status')).toHaveText('Nothing matches. Try another word.');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('UI-001 every core page fits 375 px with no horizontal scroll', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const [path, heading] of [['/', 'Dashboard'], ['/showcase/brand', 'Public page'], ['/daily-cash', 'Daily Cash Entry'], ['/closing-stock', 'Closing Stock'], ['/stock-purchase', 'Stock Purchase'], ['/reports', 'Reports'], ['/collected', 'Collected money'], ['/debts', 'Debts'], ['/history', 'Edit history'], ['/products', 'Products'], ['/salaries/history', 'History'], ['/daily-report', 'Daily Report'], ['/monthly-report', 'Monthly Report']]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${path} overflows` }).toBe(0);
    }
    expect(errors).toEqual([]);
  });

  test('NAV-002 the bottom bar opens the everyday screens, hands the rest to the menu and stays clear of the Save bar', async ({ page }) => {
    await page.goto('/dashboard');
    const bar = page.getByRole('navigation', { name: 'Quick navigation' });
    // Three screens around the quick-add button; Reports and the rest are in the menu.
    await expect(bar.getByRole('link')).toHaveText(['Dashboard', 'Daily Cash', 'Bar']);
    await expect(bar.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');

    await bar.getByRole('link', { name: 'Daily Cash' }).click();
    await expect(page.getByRole('heading', { name: 'Daily Cash Entry', level: 1 })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Daily Cash' })).toHaveAttribute('aria-current', 'page');

    // The bar steps aside while a field is typed in, and returns afterwards.
    const field = page.locator('#main-content input:not([type="hidden"]):visible').first();
    await field.focus();
    await expect(bar).toHaveCount(0);
    await field.blur();
    await expect(bar).toBeVisible();

    await bar.getByRole('link', { name: 'Bar' }).click();
    await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
    // A section item stays lit on the section's other tabs.
    await openTab(page, 'Products');
    await expect(bar.getByRole('link', { name: 'Bar' })).toHaveAttribute('aria-current', 'page');

    // The Save bar of Closing Stock sits on top of the bottom bar, not under it.
    await openTab(page, 'Closing Stock');
    const save = page.getByRole('button', { name: 'Save Stock Counts' }).last();
    await save.scrollIntoViewIfNeeded();
    const [saveBox, barBox] = [await save.boundingBox(), await bar.boundingBox()];
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(barBox.y + 1);
    expect(Math.round(barBox.y + barBox.height)).toBe(812);
    // While a count is typed in, the Save bar steps aside so it never floats over the fields above the keyboard.
    const countField = page.locator('#main-content input:not([type="hidden"]):visible').first();
    await countField.focus();
    await expect(save).toBeHidden();
    await countField.blur();
    await expect(save).toBeVisible();

    // Everything else is in the menu; while it is open there is one set of links.
    await bar.getByRole('button', { name: 'More' }).click();
    const menu = page.getByRole('dialog', { name: 'Main navigation' });
    await expect(bar).toHaveCount(0);
    await menu.getByRole('link', { name: 'Debts', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Debts', level: 1 })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current', 'page');
  });

  test('NAV-003 the quick-add button opens a form from anywhere', async ({ page }) => {
    await page.goto('/dashboard');
    const bar = page.getByRole('navigation', { name: 'Quick navigation' });
    await bar.getByRole('button', { name: 'Quick add' }).click();
    const sheet = page.getByRole('dialog', { name: 'Quick add' });
    await expect(sheet.getByRole('button').filter({ hasText: /\S/ })).toHaveText(['Add an expense', "Enter today's cash", 'Count closing stock', 'Record a stock purchase', 'Add a debt']);
    await sheet.getByRole('button', { name: 'Add an expense' }).click();
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Register Expense' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Already on the page: the form still opens.
    await bar.getByRole('button', { name: 'Quick add' }).click();
    await page.getByRole('dialog', { name: 'Quick add' }).getByRole('button', { name: 'Add an expense' }).click();
    await expect(page.getByRole('dialog', { name: 'Register Expense' })).toBeVisible();
    await page.keyboard.press('Escape');

    // A later visit does not reopen it.
    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Register Expense' })).toHaveCount(0);
  });

  test('UI-002 tables are cards on a phone: no cell of a row is off to the side', async ({ page }) => {
    for (const [path, heading] of [['/products', 'Products'], ['/closing-stock', 'Closing Stock'], ['/stock-purchase', 'Stock Purchase'], ['/reports', 'Reports']]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
      // Closing Stock opens as picture cards (CLS-R58); its table is the other view.
      if (path === '/closing-stock') await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Table', exact: true }).click();
      await expect(page.locator('#main-content table td:visible').first()).toBeVisible();
      // Every cell that is shown ends inside the screen, so nothing is reached by scrolling a table sideways.
      const offScreen = await page.locator('#main-content table td').evaluateAll(cells => cells
        .filter(cell => cell.getClientRects().length > 0)
        .filter(cell => cell.getBoundingClientRect().right > window.innerWidth + 1 || cell.getBoundingClientRect().left < -1)
        .map(cell => cell.textContent.trim().slice(0, 40)));
      expect(offScreen, `${path} has cells off screen`).toEqual([]);
    }
    // The count a bartender types is on screen with the product it belongs to: in the table, which the
    // browser remembers as the chosen view...
    await page.goto('/closing-stock');
    const view = page.getByRole('radiogroup', { name: 'View' });
    await expect(view.getByRole('radio', { name: 'Table', exact: true })).toBeChecked();
    const count = page.getByRole('textbox', { name: `Closing Stock · ${products.cola.name}` });
    await count.scrollIntoViewIfNeeded();
    await expect(count).toBeInViewport({ ratio: 1 });
    // ...and, switched back, on the product's picture card, with nothing off to the side.
    await view.getByRole('radio', { name: 'Cards', exact: true }).click();
    await expect(page.locator('#main-content table')).toHaveCount(0);
    await expect(count).toHaveCount(1);
    await count.scrollIntoViewIfNeeded();
    await expect(count).toBeInViewport({ ratio: 1 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'the cards overflow' }).toBe(0);
  });
});

test('REP-010 a collector takes money from the admin, and a bill is paid from what was collected', async ({ page }) => {
  // Today's Arcade money left: cash 1 200 000 + 200 000 debt payment - 120 000 cleaning = 1 280 000,
  // terminal 850 000, card 350 000 - 80 000 = 270 000, PlayStation 250 000: 2 650 000 with the admin.
  // The three places follow the picked period: last month had no money, so it shows none of today's.
  const [year, monthNumber] = today.split('-').map(Number);
  const lastMonthEnd = new Date(Date.UTC(year, monthNumber - 1, 0)).toISOString().slice(0, 10);
  await page.goto(`/reports?from=${lastMonthEnd.slice(0, 8)}01&to=${lastMonthEnd}`);
  const lastMonthWhere = page.locator('section').filter({ hasText: 'Money still in the club’s kassa' }).first();
  await expect(lastMonthWhere).toContainText('At the end of');
  await expect(lastMonthWhere).not.toContainText(uzs(expected.gameClubMoneyLeft));

  await page.goto('/reports');
  const whereabouts = page.locator('section').filter({ hasText: 'Money still in the club’s kassa' }).first();
  await expect(whereabouts).toContainText(uzs(expected.gameClubMoneyLeft));

  await page.getByRole('button', { name: 'Collect money' }).click();
  const dialog = page.getByRole('dialog', { name: 'Collect money from the admin' });
  // The header counts Game Club money only; the bar till (48 000) stands under it, outside the figure.
  await expect(dialog).toContainText(uzs(2_650_000));
  await expect(dialog).toContainText('Bar money, not in the total above');
  await expect(dialog).not.toContainText(uzs(2_698_000));
  // Every method starts at everything the kassa holds.
  await expect(dialog.locator('#collect-cash')).toHaveValue(uzs(1_280_000));
  await expect(dialog.locator('#collect-terminal')).toHaveValue(uzs(850_000));
  // The bar's cash is a row of its own, filled with the bar till (sales 156 000 - stock bought 108 000 = 48 000): left for later here.
  await expect(dialog.locator('#collect-bar')).toHaveValue(uzs(expected.barSales - expected.stockPurchaseCost));
  await dialog.locator('#collect-bar').fill('');
  await dialog.locator('#collect-cash').fill('1000000');
  await dialog.getByRole('button', { name: 'Mark as collected' }).click();
  await expect(page.getByText('Money collected')).toBeVisible();

  // 280 000 cash stays with the admin; 1 000 000 + 850 000 + 270 000 + 250 000 is collected.
  await expect(whereabouts).toContainText(uzs(280_000));
  await expect(whereabouts).toContainText(uzs(2_370_000));
  const rows = await (await restAs(accounts.owner, 'GET', `money_collections?select=payment_method,amount&club_id=eq.${clubs.arcade.id}&order=payment_method.asc`)).json();
  expect(rows).toEqual([
    { payment_method: 'card', amount: 270000 },
    { payment_method: 'cash', amount: 1000000 },
    { payment_method: 'playstation', amount: 250000 },
    { payment_method: 'terminal', amount: 850000 },
  ]);

  // A bill paid from collected money cannot spend more than was collected, and leaves the admin's kassa alone.
  const bill = amount => page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount, category: 'repair',
    paymentMethod: 'cash', paymentSource: 'game_club', comment: 'Server bill for three days', fromCollected: true,
  } });
  expect((await (await bill(1_000_001)).json()).code).toBe('COLLECTED_INSUFFICIENT');
  expect((await bill(900_000)).status()).toBe(201);
  await page.reload();
  await expect(whereabouts).toContainText(uzs(280_000));
  await expect(whereabouts).toContainText(uzs(1_470_000));

  // The Collected page holds what the collector has now (the Reports card's figure), the collection and what it paid for.
  // It opens on the period Reports shows: this month, through its last day.
  await page.getByText('Taken by the collector, not yet in the reserve').click();
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  await expect(page).toHaveURL(new RegExp(`/collected\\?from=${today.slice(0, 7)}-01&to=${monthEnd}$`));
  const withCollector = page.locator('section').filter({ hasText: 'With the collector now' }).first();
  await expect(withCollector).toContainText(uzs(1_470_000));
  await expect(withCollector.getByRole('button', { name: 'Pay an expense' })).toBeEnabled();
  await expect(withCollector.getByRole('button', { name: 'Move to reserve' })).toBeEnabled();
  await expect(page.getByRole('table').filter({ hasText: 'Collected by' })).toContainText(uzs(2_370_000));
  // The bar's own card for the month: what it sold and the stock bought, as Reports shows them.
  const barCard = page.locator('section').filter({ hasText: 'Taken by the collector' }).first();
  await expect(barCard).toContainText(uzs(expected.barSales));
  await expect(barCard).toContainText(uzs(expected.stockPurchaseCost));
  await expect(barCard).toContainText('Closing a day collects that day’s bar cash.');
  // The card first, then the split bar's legend naming the same share.
  await expect(page.getByText('Paid from collected').first()).toBeVisible();

  // The bar's cash is collected on its own line (cash left with the admin): its tile shows it, the Game Club total does not.
  const barTill = expected.barSales - expected.stockPurchaseCost;
  await page.getByRole('button', { name: 'Collect money', exact: true }).click();
  const barDialog = page.getByRole('dialog', { name: 'Collect money from the admin' });
  await expect(barDialog.locator('#collect-bar')).toHaveValue(uzs(barTill));
  // Under the row the day is a sum: what the bar sold, the stock the admin bought from bar cash, what is left.
  await expect(barDialog).toContainText(`Sold that day${uzs(expected.barSales)}`);
  await expect(barDialog).toContainText(`Stock bought from bar cash− ${uzs(expected.stockPurchaseCost)}`);
  await expect(barDialog).toContainText(`Bar money that day${uzs(barTill)}`);
  await expect(barDialog.getByRole('link', { name: 'What was bought and paid' })).toHaveAttribute('href', `/bar-money-details?from=${today}&to=${today}`);
  await barDialog.locator('#collect-cash').fill('');
  await barDialog.getByRole('button', { name: 'Mark as collected' }).click();
  await expect(barDialog).toBeHidden();
  await expect(withCollector).toContainText(uzs(barTill));
  await expect(withCollector).toContainText(uzs(1_470_000));
  await expect(withCollector).not.toContainText(uzs(1_470_000 + barTill));
  // The bar card follows the collection: the till's cash is taken, so its note goes.
  await expect(barCard.getByRole('button').filter({ hasText: 'Taken by the collector' })).toContainText(uzs(barTill));
  await expect(barCard).not.toContainText('Closing a day collects that day’s bar cash.');
  const barRows = await (await restAs(accounts.owner, 'GET', `money_collections?select=amount&club_id=eq.${clubs.arcade.id}&payment_method=eq.bar`)).json();
  expect(barRows).toEqual([{ amount: barTill }]);

  // Reports shows the bar's money in a section of its own under the Game Club's, each with its own total.
  await page.goto('/reports');
  const barSection = whereabouts.getByRole('group', { name: 'Bar', exact: true });
  await expect(barSection).toContainText(`Total: ${uzs(barTill)} UZS`);
  await expect(barSection.getByRole('button', { name: /^With the admin/ })).toContainText('0 UZS');
  const barCollected = barSection.getByRole('link', { name: /^Collected/ });
  await expect(barCollected).toContainText(uzs(barTill));
  await expect(barCollected).toHaveAttribute('href', new RegExp(`^/collected\\?from=${today.slice(0, 7)}-01`));
  await expect(whereabouts).toContainText(uzs(1_470_000));
  await expect(whereabouts).not.toContainText(uzs(1_470_000 + barTill));

  // "Bar money now" is the same collected bar money and the empty till. No bar bill can be paid from that till (255).
  // One already in the books (written with nobody signed in) leaves it below zero: the card says how much is short,
  // never a bare 0, what it opens ends in the same sum, and collected bar money can pay only what is not short.
  const barMoneyNow = page.getByRole('button', { name: /^Bar money now/ });
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barTill)} UZSCollected: ${uzs(barTill)} UZSIn the till: 0 UZS`);
  const barBill = (amount, fromCollected = false) => page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount, category: 'cleaning',
    paymentMethod: 'cash', paymentSource: 'bar', comment: 'Cleaning supplies for the bar counter', fromCollected,
  } });
  expect((await (await barBill(20_000)).json()).code).toBe('INSUFFICIENT_BALANCE');
  const booked = await fetch(`${supabaseUrl}/rest/v1/expenses`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    body: JSON.stringify({ club_id: clubs.arcade.id, date: today, amount: 20_000, category: 'cleaning', payment_method: 'cash', payment_source: 'bar', comment: 'Cleaning supplies for the bar counter', created_by: accounts.owner.id }),
  });
  expect(booked.status).toBe(201);
  expect((await (await barBill(barTill - 20_000 + 1, true)).json()).code).toBe('COLLECTED_INSUFFICIENT');
  await page.reload();
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barTill - 20_000)} UZSCollected: ${uzs(barTill)} UZSIn the till: short by ${uzs(20_000)} UZS`);
  await barMoneyNow.click();
  const barMoney = page.getByRole('dialog', { name: 'Bar money now' });
  await expect(barMoney).toContainText(`Collected from the bar−${uzs(barTill)}In the tillshort by ${uzs(20_000)} UZS`);
  await expect(barMoney.getByTestId('bar-till-bridge')).toContainText(`In the bar till nowshort by ${uzs(20_000)} UZS`);
  await expect(barMoney).not.toContainText('never below zero');
  await barMoney.getByRole('button', { name: 'Close' }).first().click();

  // Last month's period shows what the collector held on its last day (nothing), and today's money
  // cannot be moved from there.
  await page.goto(`/collected?from=${lastMonthEnd.slice(0, 8)}01&to=${lastMonthEnd}`);
  const heldThen = page.locator('section').filter({ hasText: 'With the collector on' }).first();
  await expect(heldThen).not.toContainText(uzs(1_470_000));
  await expect(heldThen.getByRole('button', { name: 'Pay an expense' })).toBeDisabled();

  // The old Reports view still leads here.
  await page.goto('/reports?view=collected');
  await expect(page).toHaveURL(/\/collected$/);
  await expect(page.getByRole('heading', { name: 'Collected money', level: 1 })).toBeVisible();
});

test('REP-019 closing a day names and collects the Game Club money and the bar\'s cash, and reopening gives both back', async ({ page }) => {
  const barTill = expected.barSales - expected.stockPurchaseCost; // 48 000
  const collections = async () => (await (await restAs(accounts.owner, 'GET', `money_collections?select=request_id,payment_method,amount,date&club_id=eq.${clubs.arcade.id}&order=payment_method.asc`)).json());
  await page.goto('/reports');
  const whereabouts = page.locator('section').filter({ hasText: 'Money still in the club’s kassa' }).first();
  await expect(whereabouts).toContainText(uzs(expected.gameClubMoneyLeft));
  const barMoneyNow = page.getByRole('button', { name: /^Bar money now/ });
  await expect(barMoneyNow).toContainText(`Collected: 0 UZSIn the till: ${uzs(barTill)} UZS`);

  // The dialog names both sums before anything is collected, each on its own line, never added together.
  await page.getByRole('button', { name: /^Close the day: / }).click();
  const closing = page.getByRole('dialog', { name: 'Close the day' });
  await expect(closing).toContainText(`Game Club${uzs(expected.gameClubMoneyLeft)} UZS`);
  await expect(closing).toContainText(`Bar (cash)${uzs(barTill)} UZS`);
  await expect(closing).not.toContainText(uzs(expected.gameClubMoneyLeft + barTill));
  // The fixture's stock is counted today, so nothing is said to be missing from the sum.
  await expect(closing).not.toContainText('isn’t saved');
  // One day of money: nothing stays behind.
  await expect(closing).not.toContainText('Not included, stays in the kassa');
  expect(await collections()).toEqual([]);
  await closing.getByRole('button', { name: 'Close the day' }).click();
  await expect(page.getByText(/^Day closed\. Collected: /)).toContainText(`Bar ${uzs(barTill)} UZS`);
  // The bar's cash went from the till to the collector: the same bar money now.
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barTill)} UZSCollected: ${uzs(barTill)} UZSIn the till: 0 UZS`);

  const rows = await collections();
  expect(rows.map(({ payment_method, amount, date }) => ({ payment_method, amount, date }))).toEqual([
    { payment_method: 'bar', amount: barTill, date: today },
    { payment_method: 'card', amount: 270_000, date: today },
    { payment_method: 'cash', amount: 1_280_000, date: today },
    { payment_method: 'playstation', amount: 250_000, date: today },
    { payment_method: 'terminal', amount: 850_000, date: today },
  ]);
  // Two collections: the bar's is its own.
  expect(new Set(rows.map(row => row.request_id)).size).toBe(2);
  expect(rows.filter(row => row.request_id === rows[0].request_id)).toHaveLength(1);

  // The closed day's till pays nothing more (the form opens where the money is, so the till is picked by hand);
  // collected money still pays on it, and that row alone can be deleted there (REP-R69, REP-R103).
  await page.getByRole('button', { name: 'Register Expense' }).click();
  const expenseForm = page.getByRole('dialog', { name: 'Register Expense' });
  await expenseForm.getByRole('radio', { name: 'Game Club money' }).click();
  await expect(expenseForm.getByText('This day is closed: its Game Club and Bar money has been collected.')).toBeVisible();
  await expect(expenseForm.getByRole('button', { name: 'Save Expense' })).toBeDisabled();
  await expenseForm.getByRole('radio', { name: 'Collected money', exact: true }).click();
  await expect(expenseForm.getByText('This day is closed')).toHaveCount(0);
  await expenseForm.locator('#expense-amount').fill('600000');
  await expenseForm.locator('#expense-category').selectOption('repair');
  await expenseForm.locator('#expense-comment').fill('Repaired the broken chairs');
  await expenseForm.getByRole('button', { name: 'Save Expense' }).click();
  await expect(page.getByText('Expense registered successfully.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Delete: / })).toHaveCount(1);
  await page.getByRole('button', { name: /^Delete: Repair/ }).click();
  await page.getByRole('dialog', { name: 'Delete' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(/entry deleted/i)).toBeVisible();
  // Its money went back to the collector, not into the till: nothing was collected again.
  expect(await collections()).toEqual(rows);

  await page.getByRole('button', { name: /Reopen the day: / }).click();
  const reopening = page.getByRole('dialog', { name: 'Reopen the day' });
  await expect(reopening).toContainText('Game Club’s and the bar’s');
  await reopening.getByRole('button', { name: 'Reopen the day' }).click();
  await expect(page.getByText(/^Day reopened\. Back in the kassa: /)).toContainText(`Bar ${uzs(barTill)} UZS`);
  expect(await collections()).toEqual([]);
  await expect(whereabouts).toContainText(uzs(expected.gameClubMoneyLeft));
});

test('REP-020 bar profit carried over from November is in the bar till, named on its own line, and closing a day leaves it there', async ({ page }) => {
  const carried = 500_000;
  const barLeft = expected.barSales - expected.stockPurchaseCost; // 48 000
  const barTill = barLeft + carried; // 548 000
  // Only the app's RPC writes this ledger, against November's profit, which the fixture's club does not have: the row itself.
  const insert = await fetch(`${supabaseUrl}/rest/v1/owner_profit_carryovers`, {
    method: 'POST', headers: { 'content-type': 'application/json', prefer: 'return=representation', apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    body: JSON.stringify({ club_id: clubs.arcade.id, from_month: '2026-11-01', source: 'bar', amount: carried, created_by: accounts.owner.id }),
  });
  expect(insert.status).toBe(201);
  const [{ id: carryoverId }] = await insert.json();

  // From 1 December 2026, so the period has the till's first day in it whatever month the test runs in.
  await page.goto(`/reports?from=2026-12-01&to=${today}`);
  const barMoneyNow = page.getByRole('button', { name: /^Bar money now/ });
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barTill)} UZSCollected: 0 UZSIn the till: ${uzs(barTill)} UZS`);
  await barMoneyNow.click();
  const barMoney = page.getByRole('dialog', { name: 'Bar money now' });
  await expect(barMoney).toContainText('with any money carried over to that day');
  // The bridge: the period's bar left without it, then the carried money, then the till. No "Other".
  const bridge = barMoney.getByTestId('bar-till-bridge');
  await expect(bridge).toContainText(uzs(barLeft));
  await expect(bridge).toContainText(`Carried over from November 2026+${uzs(carried)}`);
  await expect(bridge).toContainText(`In the bar till now${uzs(barTill)}`);
  await expect(barMoney).not.toContainText('never below zero');
  // The list since the first day starts with it, and it opens Owner Profit's history.
  await expect(barMoney).toContainText(`Carried over from November 2026+${uzs(carried)}Bar sales+${uzs(expected.barSales)}`);
  for (const link of await barMoney.getByRole('link', { name: /^Carried over from November 2026/ }).all()) await expect(link).toHaveAttribute('href', '/money-taken/history');
  await expect(barMoney.getByRole('link', { name: /^Carried over from November 2026/ })).toHaveCount(2);
  await barMoney.getByRole('button', { name: 'Close' }).first().click();

  // Closing the day collects the day's own bar cash. The carried cash is no day's: the dialog says it stays, and it does.
  await page.getByRole('button', { name: /^Close the day: / }).click();
  const closing = page.getByRole('dialog', { name: 'Close the day' });
  await expect(closing).toContainText(`Bar (cash)${uzs(barLeft)} UZS`);
  await expect(closing).toContainText('Not included, stays in the kassa');
  await expect(closing).toContainText(`Other bar money, from before${uzs(carried)} UZS`);
  await closing.getByRole('button', { name: 'Close the day' }).click();
  await expect(page.getByText(/^Day closed\. Collected: /)).toContainText(`Bar ${uzs(barLeft)} UZS`);
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barTill)} UZSCollected: ${uzs(barLeft)} UZSIn the till: ${uzs(carried)} UZS`);
  // Still in the till, so the move can be undone.
  const undo = await restAs(accounts.owner, 'POST', 'rpc/delete_owner_profit_carryover', { p_club_id: clubs.arcade.id, p_carryover_id: carryoverId });
  expect(undo.ok).toBe(true);
  await page.reload();
  await expect(barMoneyNow).toContainText(`Bar money now${uzs(barLeft)} UZSCollected: ${uzs(barLeft)} UZSIn the till: 0 UZS`);
});

// The reserve (/reserve) is the home of everything done with reserve money: paying from it and returning it to profit.
const month = today.slice(0, 7);
const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
/** Puts or returns reserve money through /api/reserve, as the Owner Profit and Reserve pages do. Bar money has no method. */
async function moveReserve(page, kind, source, amount, method = source === 'bar' ? null : 'cash') {
  const response = await page.request.post('/api/reserve', { data: { clubId: clubs.arcade.id, kind, month, source, comment: '', parts: [{ id: crypto.randomUUID(), method, amount }] } });
  expect(response.status(), `${kind} of ${amount} from ${source}`).toBe(200);
}

/** The accessible name of a tile or card on the Reserve page: its label, then the figure and the unit. Read by name,
 * because the figure rolls to its value and the rolling digits are in the element's text. */
const tileName = (label, amount) => new RegExp(`^${label}\\s${uzs(amount).replace(/ /g, '\\s')}\\sUZS$`);

test('RES-001 money returned from the reserve leaves it and is back in the month\'s owner profit', async ({ page }) => {
  await page.goto('/reserve');
  await expect(page.getByRole('heading', { name: 'Reserve', level: 1 })).toBeVisible();
  // 500 000 of the month's cash (1 280 000 left) and the Bar's whole 48 000 go into the reserve.
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  await moveReserve(page, 'deposit', 'bar', expected.barSales - expected.stockPurchaseCost);
  await page.reload();
  const held = page.getByRole('region', { name: 'In the reserve now' });
  await expect(held.getByRole('button', { name: tileName('UZS account', 548_000) })).toBeVisible();

  await page.getByRole('button', { name: 'Return to profit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Return to profit' });
  // The reserve has no month of its own: the month the money goes back to is chosen here, this month first.
  await expect(dialog.getByRole('button', { name: monthLabel })).toBeVisible();
  await expect(dialog).toContainText(`The money joins owner profit for ${monthLabel}`);
  const side = dialog.getByRole('radiogroup', { name: 'Profit source' });
  await expect(side.getByRole('radio')).toHaveText(['Game Club', 'Bar']);
  await expect(side.getByRole('radio', { name: 'Game Club' })).toBeChecked();
  await side.getByRole('radio', { name: 'Bar' }).click();
  await expect(dialog.getByText(`Bar: up to ${uzs(48_000)} UZS`)).toBeVisible();
  await side.getByRole('radio', { name: 'Game Club' }).click();
  await expect(dialog.getByRole('radio', { name: /^Cash/ })).toBeChecked();
  await expect(dialog.getByText(`Cash: up to ${uzs(500_000)} UZS`)).toBeVisible();

  // More than the method holds is refused before any request.
  const amount = dialog.locator('#reserve-return-amount');
  await amount.fill('600000');
  await expect(dialog.getByText(`Enter at most ${uzs(500_000)}.`)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Return', exact: true })).toBeDisabled();
  await amount.fill('200000');
  await expect(amount).toHaveValue(uzs(200_000));
  await dialog.getByRole('button', { name: 'Return', exact: true }).click();
  await expect(dialog).toBeHidden();

  // 548 000 − 200 000 stays in the reserve.
  await expect(held.getByRole('button', { name: tileName('UZS account', 348_000) })).toBeVisible();
  await expect(held.getByRole('button', { name: tileName('Returned to profit', 200_000) })).toBeVisible();

  // The month has it back: cash left to take is 1 280 000 − 500 000 + 200 000.
  await open(page, 'Owner Profit');
  await expect(await ownerMethodRow(page, 'Cash')).toContainText(uzs(980_000));
  await expect(page.getByRole('region', { name: 'Reserve', exact: true }).getByRole('link', { name: /UZS account/ })).toContainText(uzs(348_000));
});

test('RES-002 a purchase paid on the Reserve page lowers the reserve and leaves the month\'s profit alone', async ({ page }) => {
  await page.goto('/reserve');
  await expect(page.getByRole('heading', { name: 'Reserve', level: 1 })).toBeVisible();
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  await page.reload();
  const held = page.getByRole('region', { name: 'In the reserve now' });
  await expect(held.getByRole('button', { name: tileName('UZS account', 500_000) })).toBeVisible();

  await page.getByRole('button', { name: 'Pay from reserve' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pay from reserve' });
  // The expense form opens already paying from the reserve's sums.
  await expect(dialog.getByRole('radio', { name: 'Reserve', exact: true })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /^UZS/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /^UZS/ })).toContainText(`${uzs(500_000)} UZS`);
  await dialog.locator('#expense-amount').fill('300000');
  await dialog.locator('#expense-category').selectOption('equipment');
  await dialog.locator('#expense-comment').fill('New gaming mouse and keyboards for hall');
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/expenses')) posts.push(request.postDataJSON()); });
  await dialog.getByRole('button', { name: 'Save Expense' }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ amount: 300000, category: 'equipment', fromReserve: true });

  // 500 000 − 300 000 is left, and the purchase is in the reserve's own history.
  await expect(held.getByRole('button', { name: tileName('UZS account', 200_000) })).toBeVisible();
  await expect(held.getByRole('button', { name: tileName('Paid from reserve', 300_000) })).toBeVisible();
  await page.getByRole('radio', { name: /^History · 2$/ }).click();
  const history = page.getByRole('list', { name: 'Reserve history' });
  await expect(history).toContainText('Paid from reserve');
  await expect(history).toContainText(uzs(300_000));

  // It is an expense, but the month keeps its profit: cash left to take is still 1 280 000 − 500 000.
  await open(page, 'Owner Profit');
  await expect(await ownerMethodRow(page, 'Cash')).toContainText(uzs(780_000));
  await expect(page.getByRole('region', { name: 'Reserve', exact: true }).getByRole('link', { name: /UZS account/ })).toContainText(uzs(200_000));
});

test('RES-003 the Put in, Returned and Paid tiles each open the history narrowed to that kind', async ({ page }) => {
  await page.goto('/reserve');
  await expect(page.getByRole('heading', { name: 'Reserve', level: 1 })).toBeVisible();
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  await moveReserve(page, 'return', 'game_club', 100_000);
  const bought = await page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount: 150_000, category: 'equipment',
    paymentMethod: 'cash', paymentSource: 'game_club', comment: 'New gaming mouse and keyboards for hall', fromReserve: true,
  } });
  expect(bought.status()).toBe(201);
  await page.reload();

  const held = page.getByRole('region', { name: 'In the reserve now' });
  const history = page.getByRole('list', { name: 'Reserve history' });
  const filter = page.getByRole('radiogroup', { name: 'Show' });
  for (const [tile, amount, kind, label] of [
    ['Put in', 500_000, 'Put in', 'Put into reserve'],
    ['Returned to profit', 100_000, 'Returned', 'Returned to profit'],
    ['Paid from reserve', 150_000, 'Paid', 'Paid from reserve'],
  ]) {
    await held.getByRole('button', { name: tileName(tile, amount) }).click();
    await expect(page).toHaveURL(/\/reserve\?view=history$/);
    await expect(filter.getByRole('radio', { name: kind, exact: true })).toBeChecked();
    // One entry of that kind, and nothing of the other two.
    await expect(history.getByRole('button', { name: /^Delete: / })).toHaveCount(1);
    await expect(history).toContainText(label);
    await expect(history).toContainText(uzs(amount));
    await page.getByRole('radio', { name: 'Overview' }).click();
    await expect(page).toHaveURL(/\/reserve$/);
  }
  // The filter itself shows all three again.
  await page.getByRole('radio', { name: /^History · 3$/ }).click();
  await filter.getByRole('radio', { name: 'All' }).click();
  await expect(history.getByRole('button', { name: /^Delete: / })).toHaveCount(3);
});

test('RES-004 the Reserve page confirms a return with a toast', async ({ page }) => {
  await page.goto('/reserve');
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  await page.reload();
  await page.getByRole('button', { name: 'Return to profit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Return to profit' });
  await dialog.locator('#reserve-return-amount').fill('200000');
  await dialog.getByRole('button', { name: 'Return', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Money returned to owner profit.' })).toBeVisible();
});

test('RES-007 the reserve charts follow one period, a selected day opens its entries and a category opens its purchases', async ({ page }) => {
  await page.goto('/reserve');
  await expect(page.getByRole('heading', { name: 'Reserve', level: 1 })).toBeVisible();
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  const bought = await page.request.post('/api/expenses', { data: {
    id: crypto.randomUUID(), clubId: clubs.arcade.id, date: today, amount: 150_000, category: 'equipment',
    paymentMethod: 'cash', paymentSource: 'game_club', comment: 'New gaming mouse and keyboards for hall', fromReserve: true,
  } });
  expect(bought.status()).toBe(201);
  await page.reload();

  // One period control for the charts; the old separate "Money in and out" card is gone.
  const periods = page.getByRole('radiogroup', { name: 'Period' });
  await expect(periods.getByRole('radio', { name: '90 d' })).toBeChecked();
  await periods.getByRole('radio', { name: '30 d' }).click();
  await expect(page.getByRole('heading', { name: 'Reserve over time' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Money in and out' })).toHaveCount(0);
  const chart = page.getByRole('group', { name: /^Last 30 days: held / });
  await expect(chart).toBeVisible();

  // The keyboard selects the latest day; Escape lets it go.
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  const clear = page.getByRole('button', { name: 'Clear selection' });
  await expect(clear).toBeVisible();
  // At the latest day Next stays focusable but does nothing.
  const next = page.getByRole('button', { name: 'Next' });
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await expect(clear).toBeVisible();
  // Clearing hands focus back to the chart.
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(chart).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(clear).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(clear).toHaveCount(0);

  // The selected day's entries open in the history, narrowed to that day.
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: 'Show 2 entries' }).click();
  await expect(page).toHaveURL(/\/reserve\?view=history$/);
  const history = page.getByRole('list', { name: 'Reserve history' });
  await expect(history.getByRole('button', { name: /^Delete: / })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Clear filter' })).toBeVisible();

  // A category of the donut opens only its purchases in the period.
  await page.getByRole('radio', { name: 'Overview' }).click();
  await page.getByRole('button', { name: new RegExp(`^Equipment: ${uzs(150_000).replace(/ /g, '\\s')}\\sUZS`) }).click();
  await expect(page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Paid', exact: true })).toBeChecked();
  await expect(page.getByText(/· Equipment$/)).toBeVisible();
  await expect(history.getByRole('button', { name: /^Delete: / })).toHaveCount(1);
  await expect(history).toContainText(uzs(150_000));
  await page.getByRole('button', { name: 'Clear filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear filter' })).toHaveCount(0);
});

test('RES-005 an owner puts Game Club money into the reserve from Reports, by method, out of what the till holds', async ({ page }) => {
  await page.goto('/reports');
  const whereabouts = page.locator('section').filter({ hasText: 'Money still in the club’s kassa' }).first();
  await whereabouts.getByRole('button', { name: 'Put in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Put into the reserve' });
  // Each method starts at everything the till holds today (as on the collect form), and says how much that is.
  await expect(dialog.locator('#reserve-deposit-cash')).toHaveValue(uzs(1_280_000));
  await expect(dialog.getByText(`In the kassa: ${uzs(850_000)} UZS`)).toBeVisible();
  await dialog.locator('#reserve-deposit-cash').fill('300000');
  for (const method of ['terminal', 'card', 'playstation']) {
    const field = dialog.locator(`#reserve-deposit-${method}`);
    if (await field.count()) await field.fill('');
  }
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/reserve')) posts.push(request.postDataJSON()); });
  await dialog.getByRole('button', { name: 'Put into reserve' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Money put into the reserve.' })).toBeVisible();
  await expect(dialog).toBeHidden();

  // One Game Club deposit, cash only, on today in today's month.
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ kind: 'deposit', source: 'game_club', month: today.slice(0, 7), date: today });
  expect(posts[0].parts.map(part => [part.method, part.amount])).toEqual([['cash', 300_000]]);
  const rows = await (await restAs(accounts.owner, 'GET', `owner_reserve_entries?select=kind,source,payment_method,amount,entry_date&club_id=eq.${clubs.arcade.id}`)).json();
  expect(rows).toEqual([{ kind: 'deposit', source: 'game_club', payment_method: 'cash', amount: 300_000, entry_date: today }]);

  // The reserve page opens the same form.
  await page.goto('/reserve');
  // The page action, not the chart's "Put in" legend pill further down.
  await page.getByRole('button', { name: 'Put in', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Put into the reserve' }).locator('#reserve-deposit-cash')).toBeVisible();
});

test('REP-011 an owner collects an income entry\'s money from its Entry details with one tap, one method or all', async ({ page }) => {
  await page.goto('/reports');
  await page.getByText('E2E fixture').first().click();
  const details = page.getByRole('dialog', { name: 'Entry details' });
  // The day's income is listed by method, each with its own collect action; none puts money into the reserve.
  await expect(details.getByRole('heading', { name: 'By payment method' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Collect Cash' })).toBeVisible();
  await expect(details.getByRole('button', { name: /to reserve$/ })).toHaveCount(0);
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/money-collections')) posts.push(request.postDataJSON()); });

  // One tap collects one method at once: no form, no confirm. While it is sent, every collect action waits.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/money-collections', async route => { await held; await route.continue(); });
  await details.getByRole('button', { name: 'Collect Terminal' }).click();
  await expect(details.getByRole('button', { name: 'Collect Terminal' })).toBeDisabled();
  await expect(details.getByRole('button', { name: 'Collect Cash' })).toBeDisabled();
  await expect(details.getByRole('button', { name: 'Collect money', exact: true })).toBeDisabled();
  release();
  await expect(page.getByRole('status').filter({ hasText: `Collected: Terminal ${uzs(dailyCash.arcade.terminal_income)} UZS` })).toBeVisible();
  await page.unroute('**/api/money-collections');
  // The sheet stays open; the method is done, and the day shows what was collected, linked to the Collected page.
  await expect(details).toBeVisible();
  await expect(details.getByRole('img', { name: 'Terminal collected' })).toContainText('Collected');
  await expect(details.getByRole('button', { name: 'Collect Terminal' })).toHaveCount(0);
  await expect(details.getByRole('link', { name: /Collected on this day/ })).toContainText(uzs(dailyCash.arcade.terminal_income));
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ clubId: clubs.arcade.id, date: today });
  expect(posts[0].parts.map(part => [part.method, part.amount])).toEqual([['terminal', dailyCash.arcade.terminal_income]]);

  // The done state is stored, not remembered by the page: after a reload the closeout row says the entry is
  // partly collected, and its sheet shows Terminal done with no action to tap twice.
  await page.reload();
  await expect(page.getByText('Partly collected').filter({ visible: true }).first()).toBeVisible();
  await page.getByText('E2E fixture').first().click();
  await expect(details.getByRole('img', { name: 'Terminal collected' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Collect Terminal' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Collect Cash' })).toBeEnabled();
  expect(posts).toHaveLength(1);

  // "Collect money" sends every method not yet collected in one request, collected one by one, each capped by the
  // day's net left for the method and by what the till can still give from that day on. The card paid an 80 000 bill
  // today, so the day's card money is only 270 000 of its 350 000: the card row says so, and that is what is taken.
  await expect(details.getByText(`To collect: ${uzs(270_000)} UZS`)).toBeVisible();
  posts.length = 0;
  await details.getByRole('button', { name: 'Collect money', exact: true }).click();
  await expect(page.getByRole('status').filter({
    hasText: `Collected: Cash ${uzs(dailyCash.arcade.cash_income)} UZS, Card ${uzs(270_000)} UZS, PlayStation ${uzs(dailyCash.arcade.playstation_income)} UZS`,
  })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].parts.map(part => [part.method, part.amount])).toEqual([
    ['cash', dailyCash.arcade.cash_income],
    ['card', 270_000],
    ['playstation', dailyCash.arcade.playstation_income],
  ]);
  await expect(details.getByRole('img', { name: 'Cash collected' })).toBeVisible();
  await expect(details.getByRole('img', { name: 'PlayStation collected' })).toBeVisible();
  // The day's card net (270 000) is all collected, so the card is collected too, with nothing left to tap.
  await expect(details.getByRole('img', { name: 'Card collected' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Collect Card' })).toHaveCount(0);
  await expect(details.getByText(/^To collect:/)).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Collect money', exact: true })).toBeDisabled();

  const rows = await (await restAs(accounts.owner, 'GET', `money_collections?select=payment_method,amount,date&club_id=eq.${clubs.arcade.id}&order=amount.desc`)).json();
  expect(rows).toEqual([
    { payment_method: 'cash', amount: dailyCash.arcade.cash_income, date: today },
    { payment_method: 'terminal', amount: dailyCash.arcade.terminal_income, date: today },
    { payment_method: 'card', amount: 270_000, date: today },
    { payment_method: 'playstation', amount: dailyCash.arcade.playstation_income, date: today },
  ]);
  // Nothing went into the reserve.
  expect(await (await restAs(accounts.owner, 'GET', `owner_reserve_entries?select=id&club_id=eq.${clubs.arcade.id}`)).json()).toEqual([]);

  // What was collected that day opens the Collected page on that day.
  await details.getByRole('link', { name: /Collected on this day/ }).click();
  await expect(page).toHaveURL(new RegExp(`/collected\\?from=${today}&to=${today}$`));
});

test('SYS-001 the owner opens System sanity checks from the command palette and all seven pass', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  const palette = await openCommandPalette(page);
  await palette.getByRole('combobox').fill('sanity');
  await expect(palette.getByRole('option')).toHaveText(['System sanity checks']);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/test-checklist$/);
  await expect(page.getByRole('heading', { name: 'System sanity checks', level: 1 })).toBeVisible();
  const checks = page.getByRole('list', { name: 'System sanity checks' });
  await expect(checks.getByRole('listitem')).toHaveCount(7);
  // The fixture's day is consistent, so every check passes on its own figures.
  await expect(page.getByRole('status').filter({ hasText: 'All 7 checks passed' })).toBeVisible();
  await expect(checks.getByText('Passed', { exact: true })).toHaveCount(7);
  await expect(checks.getByRole('listitem').first()).toContainText(`Total ${uzs(expected.gameClubIncome - debts.reduce((sum, debt) => sum + debt.amount, 0))} UZS`);
});

test('MD-001 the dashboard\'s income card opens its entries, money left opens the month\'s money details, and Best day jumps to that day', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const [year, monthNumber] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const range = `from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`;
  const main = page.locator('#main-content');
  const collected = dailyCash.arcade.cash_income + dailyCash.arcade.terminal_income + dailyCash.arcade.card_income + dailyCash.arcade.playstation_income
    + debts.reduce((sum, debt) => sum + (debt.payment?.amount ?? 0), 0); // 2 850 000

  await page.goto('/dashboard');
  await expectDashboardAmount(page, 'Game Club Income', expected.gameClubIncome);
  // Income opens the month's income entries in Reports, as the daily report's income does; the card
  // names both its parts, so the list's total (the daily cash) is on it.
  const newDebts = debts.reduce((sum, debt) => sum + debt.amount, 0);
  await expect.poll(() => pageText(page)).toContain(`Daily cash ${uzs(expected.gameClubIncome - newDebts)} UZS · New debts ${uzs(newDebts)} UZS`);
  await main.getByRole('link', { name: /^Game Club Income/ }).click();
  await expect(page).toHaveURL(new RegExp(`/reports\\?${range}&category=income$`));
  await page.goto('/dashboard');
  await main.getByRole('link', { name: /^Total Money Left/ }).click();
  await expect(page).toHaveURL(new RegExp(`/game-club-money-details\\?${range}$`));
  await expect(page.getByRole('heading', { name: 'Total Money Left calculation', level: 1 })).toBeVisible();
  // The headline: what was collected, less what the game club paid and moved to the reserve, is the money left.
  await expectDashboardAmount(page, 'Total Money Left', expected.gameClubMoneyLeft);
  await expectDashboardAmount(page, 'Total collected', collected);
  await expectDashboardAmount(page, 'Expenses and reserve moves', expected.gameClubExpenses);
  // The fixture has one business day, closed until it is asked for.
  const day = main.getByRole('button', { name: /Left for day/ });
  await expect(day).toHaveCount(1);
  await expect(day).toContainText(`${uzs(expected.gameClubMoneyLeft)} UZS`);
  await expect(day).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('region', { name: 'Day by day' }).getByRole('button', { name: /^Best day · / }).click();
  await expect(day).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`#money-day-${today}-panel`);
  await expect(panel.getByRole('link', { name: /^Cash/ })).toContainText(`${uzs(dailyCash.arcade.cash_income)} UZS`);
  // Money taken away prints with a real minus sign.
  await expect(panel.getByRole('listitem').filter({ hasText: expenses[0].comment })).toContainText(`− ${uzs(expenses[0].amount)} UZS`);
  await expect(page.locator(`#money-day-${today}`)).toBeInViewport();

  // The bar has the same page of its own.
  await page.goto('/dashboard');
  await expectDashboardAmount(page, 'Bar Sales', expected.barSales);
  await main.getByRole('link', { name: /^Bar Sales/ }).click();
  await expect(page).toHaveURL(new RegExp(`/bar-money-details\\?${range}$`));
  await expect(page.getByRole('heading', { name: 'Bar left calculation', level: 1 })).toBeVisible();
  await expectDashboardAmount(page, /Bar left for [^\n]+/, expected.barSales - expected.stockPurchaseCost);
  await expectDashboardAmount(page, 'Total deductions', expected.stockPurchaseCost);
  await page.getByRole('region', { name: 'Day by day' }).getByRole('button', { name: /^Best day · / }).click();
  await expect(page.locator(`#money-day-${today}-panel`)).toContainText(`${products[purchase.product].name} × ${purchase.quantity}`);
  expect(errors).toEqual([]);
});

test('SAL-010 a history row opens its details with a link to the employee, an advance above the balance is labelled Advance, a loan and a bar shortage are owed and repaid, and a KPI of 12,5 saves as 12.5', async ({ page }) => {
  const employee = crypto.randomUUID();
  expect((await restAs(accounts.owner, 'POST', 'rpc/save_salary_employee', {
    p_club_id: clubs.arcade.id, p_employee_id: employee, p_name: 'E2E Izzat', p_job_title: 'Admin',
    p_effective_date: today, p_salary_type: 'daily', p_amount: 100000, p_kpi_percent: 0, p_active: true,
  })).ok).toBe(true);
  expect((await restAs(accounts.owner, 'POST', 'rpc/record_salary_entry_with_status', {
    p_club_id: clubs.arcade.id, p_employee_id: employee, p_request_id: crypto.randomUUID(), p_date: today,
    p_kind: 'payment', p_amount: 50000, p_comment: '', p_payment_method: 'cash', p_payment_source: 'game_club',
  })).ok).toBe(true);

  await page.goto('/salaries/history');
  await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
  const row = page.locator('#main-content').getByRole('button', { name: /^Payment E2E Izzat/ });
  // A payment takes from what the employee is owed: a real minus sign, and a space before the unit.
  await expect(row).toContainText(`−${uzs(50_000)} UZS`);
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Payment' });
  await expect(dialog).toContainText('E2E Izzat');
  await expect(dialog).toContainText(`${uzs(50_000)} UZS`);
  await expect(dialog).toContainText('Entry type');
  await expect(dialog).toContainText('Cash');
  await expect(dialog.getByRole('link', { name: 'Open the employee' })).toHaveAttribute('href', `/salaries/employees/${employee}`);
  await dialog.getByRole('link', { name: 'Open the employee' }).click();
  await expect(page).toHaveURL(new RegExp(`/salaries/employees/${employee}$`));
  await expect(page.getByRole('heading', { name: 'E2E Izzat' })).toBeVisible();

  // A payment never goes above what is owed (100 000 earned today - 50 000 paid = 50 000): typing more takes
  // the balance, and the form offers the same amount as an advance, which may go above it and is labelled Advance.
  await page.goto('/salaries/operations');
  const entryForm = page.locator('#salary-entry-form');
  await entryForm.getByRole('radio', { name: 'Payment', exact: true }).click();
  await page.locator('#salary-entry-employee').selectOption(employee);
  await page.locator('#salary-entry-amount').fill('300000');
  await expect(page.locator('#salary-entry-amount')).toHaveValue(uzs(50_000));
  await expect(entryForm).toContainText(`At most the balance: ${uzs(50_000)} UZS. For more, record an advance.`);
  await entryForm.getByRole('button', { name: 'Record as advance' }).click();
  await expect(entryForm.getByRole('radio', { name: 'Advance', exact: true })).toBeChecked();
  await expect(page.locator('#salary-entry-amount')).toHaveValue(uzs(300_000));
  await expect(entryForm).toContainText(`Balance after: Advance ${uzs(250_000)} UZS`);
  await entryForm.getByRole('button', { name: 'Record advance' }).click();
  await expect.poll(async () => (await (await restAs(accounts.owner, 'GET', `salary_entries?select=kind,amount,is_advance&employee_id=eq.${employee}&is_advance=is.true`)).json())
    .map(row => [row.kind, Number(row.amount)])).toEqual([['payment', 300000]]);
  await page.goto('/salaries/history');
  const advanceRow = page.locator('#main-content').getByRole('button', { name: /^Advance E2E Izzat/ });
  await expect(advanceRow).toContainText(`−${uzs(300_000)} UZS`);
  // The server refuses a payment above the balance too (the balance is now an advance: nothing can be paid).
  const aboveBalance = await page.request.post('/api/salaries', { data: {
    clubId: clubs.arcade.id, employeeId: employee, action: 'record_entry', requestId: crypto.randomUUID(), date: today,
    kind: 'payment', amount: 1000, comment: '', paymentMethod: 'cash', paymentSource: 'game_club',
  } });
  expect(aboveBalance.status()).toBe(409);
  expect(await aboveBalance.json()).toMatchObject({ code: 'PAYMENT_ABOVE_BALANCE', max: 0 });

  // A loan is money lent, not salary: it leaves the salary balance alone and stays on the employee until paid back.
  await page.goto('/salaries/operations');
  await entryForm.getByRole('radio', { name: 'Loan', exact: true }).click();
  await page.locator('#salary-entry-employee').selectOption(employee);
  await expect(entryForm).toContainText('Owes');
  await page.locator('#salary-entry-amount').fill('200000');
  await entryForm.getByRole('button', { name: 'Record loan' }).click();
  const loanRows = async () => (await (await restAs(accounts.owner, 'GET', `salary_entries?select=kind,amount,is_loan,loan_repaid_from&employee_id=eq.${employee}&or=(is_loan.is.true,kind.eq.loan_repayment)&order=created_at`)).json())
    .map(row => [row.kind, Number(row.amount), row.loan_repaid_from]);
  await expect.poll(loanRows).toEqual([['payment', 200000, null]]);
  // A repayment cannot be taken from salary that is not owed (the balance is an advance here), nor be above what is owed.
  await entryForm.getByRole('radio', { name: 'Debt repayment', exact: true }).click();
  await expect(entryForm).toContainText(`${uzs(200_000)}`);
  await page.locator('#salary-entry-amount').fill('50000');
  await expect(page.locator('#salary-entry-amount')).toHaveValue('0');
  await page.locator('#salary-entry-repaid-from').selectOption('owner');
  await page.locator('#salary-entry-amount').fill('250000');
  await expect(page.locator('#salary-entry-amount')).toHaveValue(uzs(200_000));
  await page.locator('#salary-entry-amount').fill('50000');
  await entryForm.getByRole('button', { name: 'Record repayment' }).click();
  await expect.poll(loanRows).toEqual([['payment', 200000, null], ['loan_repayment', 50000, 'owner']]);
  // The employee's card and page show what is still owed; the card's salary figures do not count the loan.
  await page.goto('/salaries/employees');
  const loanCard = page.locator('article').filter({ hasText: 'E2E Izzat' });
  await expect(loanCard).toContainText('Owes');
  await expect(loanCard).toContainText(`${uzs(150_000)} UZS`);
  await page.goto(`/salaries/employees/${employee}`);
  const loanTile = page.locator('#main-content').getByRole('button', { name: /Owes/ });
  await expect(loanTile).toContainText(uzs(150_000));
  await expect(loanTile).toContainText(`Lent in total: ${uzs(200_000)} UZS`);
  await loanTile.click();
  await expect(page.locator('#salary-transactions').getByRole('button', { name: /^Loan E2E|^Loan \d/ })).toContainText(`−${uzs(200_000)} UZS`);
  await expect(page.locator('#salary-transactions').getByRole('button', { name: /^Debt repayment/ })).toContainText(`+${uzs(50_000)} UZS`);
  await expect(page.locator('#salary-transactions').getByRole('button', { name: /^Debt repayment/ })).toContainText('Handed to the owner');
  await expect(page.locator('#salary-transactions').getByRole('button', { name: /^Advance/ })).toHaveCount(0);

  // A bar shortage charged to the employee (215) joins what they owe, in the same pot as the loan.
  expect((await restAs(accounts.owner, 'POST', 'rpc/save_closing_stock_counts', {
    p_club_id: clubs.arcade.id,
    p_date: today,
    p_counts: [{ product_id: products.cola.id, closing_stock: expected.colaStock - 2, sold_quantity: 12, adjustment_quantity: -2, adjustment_reason: 'shortage', giveaway_quantity: 0 }],
  })).ok).toBe(true);
  expect((await restAs(accounts.owner, 'POST', 'rpc/charge_stock_shortage', {
    p_club_id: clubs.arcade.id, p_request_id: crypto.randomUUID(), p_basis: 'sale',
    p_lines: [{ date: today, product_id: products.cola.id, units: 2 }],
    p_shares: [{ employee_id: employee, amount: 2 * products.cola.sale_price }], p_comment: '',
  })).ok).toBe(true);
  // The charge takes its money, at most the shortage's cost, off the day's bar cost (228).
  const [credited] = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=charge_credit,writeoff_cost&club_id=eq.${clubs.arcade.id}&product_id=eq.${products.cola.id}&date=eq.${today}`)).json();
  expect(Number(credited.charge_credit)).toBeGreaterThan(0);
  expect(Number(credited.charge_credit)).toBeLessThanOrEqual(Number(credited.writeoff_cost));
  await page.goto(`/salaries/employees/${employee}`);
  const owesTile = page.locator('#main-content').getByRole('button', { name: /Owes/ });
  await expect(owesTile).toContainText(uzs(166_000));
  // The repayment went to the older debt, the loan: the shortage is still owed whole.
  await expect(owesTile).toContainText(`Loans ${uzs(150_000)} UZS · Bar shortages ${uzs(16_000)} UZS`);
  await owesTile.click();
  const shortageRow = page.locator('#salary-transactions').getByRole('button', { name: /^Bar shortage/ });
  await expect(shortageRow).toContainText(`−${uzs(16_000)} UZS`);
  await shortageRow.click();
  // The owner sees what the charge covers and reaches the write-offs of its day.
  const shortageDialog = page.getByRole('dialog', { name: 'Bar shortage' });
  await expect(shortageDialog).toContainText('Sale price');
  await expect(shortageDialog).toContainText(products.cola.name);
  await expect(shortageDialog.getByRole('link', { name: 'Open the write-offs of that day' })).toHaveAttribute('href', `/reports?from=${today}&to=${today}&view=writeOffs`);
  // It is repaid the way a loan is: a debt repayment, here handed to the owner.
  await page.goto('/salaries/operations');
  await entryForm.getByRole('radio', { name: 'Debt repayment', exact: true }).click();
  await page.locator('#salary-entry-employee').selectOption(employee);
  await expect(entryForm).toContainText(uzs(166_000));
  await page.locator('#salary-entry-amount').fill('16000');
  await page.locator('#salary-entry-repaid-from').selectOption('owner');
  await entryForm.getByRole('button', { name: 'Record repayment' }).click();
  await expect.poll(loanRows).toEqual([['payment', 200000, null], ['loan_repayment', 50000, 'owner'], ['loan_repayment', 16000, 'owner']]);
  // Handed to the owner, a repayment is no salary: no row names a part of it as shortages repaid from salary (SAL-R83).
  await page.goto(`/salaries/employees/${employee}`);
  await page.locator('#main-content').getByRole('button', { name: /Owes/ }).click();
  await expect(page.locator('#salary-transactions').getByRole('button', { name: /^Debt repayment/ }).first()).toBeVisible();
  expect(await pageText(page)).not.toContain('Of which bar shortages');
  await page.goto('/salaries/employees');
  await expect(loanCard).toContainText(`${uzs(150_000)} UZS`);
  await expect(loanCard).toContainText(`Loans ${uzs(134_000)} UZS · Bar shortages ${uzs(16_000)} UZS`);

  // Daily operations: the KPI percent is typed the way it is written here, with a comma.
  await page.goto('/salaries/operations');
  await expect(page.getByRole('heading', { name: 'Daily operations', level: 1 })).toBeVisible();
  await page.locator('#salary-employee-name').fill('E2E Kamola');
  await page.locator('#salary-employee-role').selectOption('Admin');
  await page.locator('#salary-amount').fill('90000');
  await page.locator('#salary-kpi').fill('12,5');
  await expect(page.locator('#salary-kpi')).toHaveValue('12,5');
  await page.locator('#main-content').getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => {
    const [saved] = await (await restAs(accounts.owner, 'GET', `salary_employees?select=id&club_id=eq.${clubs.arcade.id}&name=eq.E2E%20Kamola`)).json();
    if (!saved) return [];
    const rates = await (await restAs(accounts.owner, 'GET', `salary_rates?select=amount,kpi_percent&employee_id=eq.${saved.id}`)).json();
    return rates.map(rate => [Number(rate.amount), Number(rate.kpi_percent)]);
  }).toEqual([[90000, 12.5]]);
});

test('SAL-011 a salary payment can be paid from collected money and an advance from the reserve, lowering each by the amount', async ({ page }) => {
  const employee = crypto.randomUUID();
  expect((await restAs(accounts.owner, 'POST', 'rpc/save_salary_employee', {
    p_club_id: clubs.arcade.id, p_employee_id: employee, p_name: 'E2E Rustam', p_job_title: 'Admin',
    p_effective_date: today, p_salary_type: 'daily', p_amount: 100000, p_kpi_percent: 0, p_active: true,
  })).ok).toBe(true);
  // 500 000 of today's cash (1 280 000) goes into the reserve, and 700 000 of the rest is collected.
  await moveReserve(page, 'deposit', 'game_club', 500_000);
  const collect = await page.request.post('/api/money-collections', { data: {
    clubId: clubs.arcade.id, date: today, parts: [{ requestId: crypto.randomUUID(), method: 'cash', amount: 700_000 }],
  } });
  expect(collect.ok()).toBe(true);
  const collectedCash = async () => (await (await restAs(accounts.owner, 'POST', 'rpc/get_collection_balances', { p_club_id: clubs.arcade.id, p_date: today })).json()).cash.collected;
  expect(Number(await collectedCash())).toBe(700_000);
  const salaryExpenses = async () => (await (await restAs(accounts.owner, 'GET', `expenses?select=amount,payment_method,payment_source,paid_from_reserve,paid_from_collected&club_id=eq.${clubs.arcade.id}&category=eq.salary&order=created_at`)).json())
    .map(row => [Number(row.amount), row.payment_method, row.payment_source, row.paid_from_reserve, row.paid_from_collected]);

  // A payment of 50 000 (100 000 is owed today) from collected money: the till is left alone.
  await page.goto('/salaries/operations');
  const entryForm = page.locator('#salary-entry-form');
  await entryForm.getByRole('radio', { name: 'Payment', exact: true }).click();
  await page.locator('#salary-entry-employee').selectOption(employee);
  await page.locator('#salary-entry-amount').fill('50000');
  const source = page.locator('#salary-entry-source');
  await expect(source.locator('option')).toHaveText(['Game Club money', 'Collected money', 'Bar money', 'Reserve']);
  await source.selectOption('collected');
  await page.locator('#salary-entry-method').selectOption('cash');
  await entryForm.getByRole('button', { name: 'Record payment' }).click();
  await expect.poll(salaryExpenses).toEqual([[50000, 'cash', 'game_club', false, true]]);
  expect(Number(await collectedCash())).toBe(650_000);

  // An advance of 120 000 from the reserve: the reserve pays in sums, so there is no method to pick.
  await entryForm.getByRole('radio', { name: 'Advance', exact: true }).click();
  await page.locator('#salary-entry-employee').selectOption(employee);
  await page.locator('#salary-entry-amount').fill('120000');
  await source.selectOption('reserve');
  await expect(page.locator('#salary-entry-method')).toHaveCount(0);
  await entryForm.getByRole('button', { name: 'Record advance' }).click();
  await expect.poll(salaryExpenses).toEqual([[50000, 'cash', 'game_club', false, true], [120000, 'cash', 'game_club', true, false]]);
  expect(Number(await collectedCash())).toBe(650_000);

  await page.goto('/reserve');
  const held = page.getByRole('region', { name: 'In the reserve now' });
  await expect(held.getByRole('button', { name: tileName('UZS account', 380_000) })).toBeVisible();

  // History names where each was paid from.
  await page.goto('/salaries/history');
  const advanceRow = page.locator('#main-content').getByRole('button', { name: /^Advance E2E Rustam/ });
  await expect(advanceRow).toContainText('Reserve');
  const paymentRow = page.locator('#main-content').getByRole('button', { name: /^Payment E2E Rustam/ });
  await expect(paymentRow).toContainText('Collected money');
});

test('NAV-004 the assistant, daily operations, game library and Google Maps pages each open with one title and no error', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const [path, heading] of [['/assistant', 'AI Assistant'], ['/salaries/operations', 'Daily operations'], ['/showcase/games', 'Public page'], ['/showcase/google', 'Public page']]) {
    const response = await page.goto(path);
    expect(response.status(), path).toBe(200);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    // Past its loading state: the skeleton is gone and the page's own content is there.
    await expect(page.locator('#main-content [aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 }), `${path} has one title`).toHaveCount(1);
    // The route announcer is an empty alert; anything with words in it is an error shown to the user.
    await expect(page.getByRole('alert').filter({ hasText: /\S/ }), `${path} shows an error`).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('STOCK-010 the Closing Stock "More actions" menu works from the keyboard', async ({ page }) => {
  await page.goto('/closing-stock');
  await expect(page.getByRole('heading', { name: 'Closing Stock', level: 1 })).toBeVisible();
  // The header keeps the two everyday actions; the rest are behind "More actions".
  await expect(page.getByRole('button', { name: 'Save Stock Counts' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write-off' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bulk Update' })).toHaveCount(0);
  const more = page.getByRole('button', { name: 'More actions' });
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // Enter opens it with the first action focused; Escape closes it and gives the focus back.
  await expect(async () => {
    await more.focus();
    if (!(await menu.isVisible())) await page.keyboard.press('Enter');
    await expect(menu).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15000 });
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const bulk = menu.getByRole('menuitem', { name: 'Bulk Update' });
  await expect(bulk).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // Arrow down opens it too, and the arrows stay inside the menu.
  await page.keyboard.press('ArrowDown');
  await expect(bulk).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').and(page.locator(':focus'))).toHaveCount(1);
  await page.keyboard.press('Home');
  await expect(bulk).toBeFocused();
  // Enter on the action runs it: the bulk update form opens.
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('STOCK-011 leaving Closing Stock inside the app with unsaved counts asks first; staying keeps them', async ({ page }) => {
  await page.goto('/closing-stock');
  const count = page.getByRole('textbox', { name: `Closing Stock · ${products.cola.name}` });
  await count.fill('40');
  await expect(page.getByText('Unsaved changes').first()).toBeVisible();
  const dashboardLink = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Dashboard', exact: true });
  const ask = page.getByRole('dialog', { name: 'Discard unsaved changes?' });

  // A card's picture and name open the product over the sheet, with the count as typed (CLS-R62).
  await page.getByRole('button', { name: `Open ${products.cola.name}`, exact: true }).click();
  const product = page.getByRole('dialog', { name: products.cola.name, exact: true });
  await expect(product).toContainText('40 pcs');
  // Its link to Products leaves the page, so it asks as well; Cancel stays with the product.
  await product.getByRole('link', { name: 'Open in Products' }).click();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await product.getByRole('button', { name: 'Close' }).click();
  await expect(product).toHaveCount(0);
  await expect(count).toHaveValue('40');
  await expect(page.getByText('Unsaved changes').first()).toBeVisible();

  // An in-app link asks; Cancel stays on the page with the count as typed.
  await dashboardLink.click();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page).toHaveURL(/\/closing-stock$/);
  await expect(count).toHaveValue('40');

  // Discarding leaves for the page the link opens.
  await dashboardLink.click();
  await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
});

test('STOCK-023 counts typed on a saved day survive a reload: they are offered back, restored and saved', async ({ page }) => {
  const count = name => page.getByRole('textbox', { name: `Closing Stock · ${name}` });
  const offer = page.getByRole('status').filter({ hasText: 'typed but not saved' });
  // The browser asks before a page with unsaved counts is reloaded.
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/closing-stock');
  // The fixture's saved counts.
  await expect(count(products.cola.name)).toHaveValue('62');
  await expect(offer).toHaveCount(0);
  await count(products.cola.name).fill('60');
  await count(products.snickers.name).fill('17');
  await page.reload();

  // Offered, not applied: the sheet shows what is saved.
  await expect(offer).toContainText('2 products have counts that were typed but not saved');
  await expect(count(products.cola.name)).toHaveValue('62');
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  // Nothing is saved until they are answered.
  const answerFirst = page.getByText('First choose Restore or Discard for the counts typed last time');
  const saves = [];
  page.on('request', request => { if (request.url().endsWith('/rest/v1/rpc/save_closing_stock_counts')) saves.push(request.url()); });
  await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
  await expect(answerFirst.first()).toBeVisible();
  // From the phone's Save bar, at the end of the list, the question comes into view.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(offer).not.toBeInViewport();
  await page.getByRole('button', { name: 'Save Stock Counts' }).filter({ visible: true }).click();
  await expect(offer.getByRole('button', { name: 'Restore' })).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 900 });
  expect(saves).toEqual([]);
  await offer.getByRole('button', { name: 'Restore' }).click();
  await expect(offer).toHaveCount(0);
  await expect(count(products.cola.name)).toHaveValue('60');
  await expect(count(products.snickers.name)).toHaveValue('17');
  await expect(page.getByText('Unsaved changes').first()).toBeVisible();

  await page.getByRole('button', { name: 'Save Stock Counts' }).first().click();
  await expect(page.getByText('Stock counts saved')).toBeVisible();
  const counts = await (await restAs(accounts.owner, 'GET', `daily_stock_counts?select=product_id,closing_stock&club_id=eq.${clubs.arcade.id}&date=eq.${today}`)).json();
  expect(Object.fromEntries(counts.map(row => [row.product_id, Number(row.closing_stock)]))).toEqual({ [products.cola.id]: 60, [products.snickers.id]: 17 });

  // Saved, so there is nothing to offer any more.
  await page.reload();
  await expect(count(products.cola.name)).toHaveValue('60');
  await expect(offer).toHaveCount(0);
});

test.describe('as a viewer', () => {
  test.use({ storageState: storageStatePath('viewer') });

  test('SYS-002 a viewer who opens /test-checklist is sent to the dashboard', async ({ page }) => {
    await page.goto('/test-checklist');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    await expect(page.getByRole('list', { name: 'System sanity checks' })).toHaveCount(0);
    // Nor is it offered: the palette has no such page for a member.
    const palette = await openCommandPalette(page);
    await palette.getByRole('combobox').fill('sanity');
    await expect(palette.getByRole('status')).toHaveText('Nothing matches. Try another word.');
  });
});

test.describe('a visitor of the public site', () => {
  test.use({ storageState: { cookies: [{ name: englishCookie.name, value: englishCookie.value, domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] } });

  /** Public reads are cached for a minute; an owner's save clears them (POST /api/showcase/refresh). */
  async function refreshPublicPages(playwright) {
    const owner = await playwright.request.newContext({ baseURL: appUrl, storageState: storageStatePath('owner') });
    try { expect((await owner.post('/api/showcase/refresh')).status()).toBe(204); } finally { await owner.dispose(); }
  }

  test('PUB-001 an unknown club page is a 404 in the public site\'s look, with a way home and no admin link', async ({ page }) => {
    const response = await page.goto('/club/no-such-club');
    expect(response.status()).toBe(404);
    await expect(page).toHaveURL(/\/club\/no-such-club$/);
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'To the home page' })).toHaveAttribute('href', '/');
    // A visitor is never pointed at the admin app.
    await expect(page.getByRole('link', { name: 'Back to dashboard' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /login|sign in/i })).toHaveCount(0);
  });

  test('PUB-006 a public page whose root fails says so with a reload button, and nothing of the admin app', async ({ page }) => {
    // The root reads the page's language while it is drawn, outside the public site's own error card.
    await page.addInitScript(() => {
      const original = Array.prototype.includes;
      Array.prototype.includes = function (...args) {
        if (this.length === 3 && ['ru', 'uz', 'en'].every(locale => original.call(this, locale))) throw new TypeError('broken');
        return original.apply(this, args);
      };
    });
    const sent = [];
    page.on('request', request => { if (request.url().includes('record_browser_error')) sent.push(request.url()); });
    await page.goto('/privacy');
    await expect(page.getByRole('alert').filter({ hasText: 'The page did not open. Reload it.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
    await expect(page.getByRole('link')).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

    test('PUB-002 the Sections menu button opens the section links of a club page', async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      // Public reads are cached for a minute by slug, so each run publishes under a slug of its own.
      const slug = `e2e-arcade-${Date.now().toString(36)}`;
      expect((await restAs(accounts.owner, 'POST', 'club_showcases', {
        club_id: clubs.arcade.id, slug, is_published: true, headline: 'E2E Arcade', phone: '+998901234567', address: 'E2E street 1',
      })).status).toBe(201);
      const response = await page.goto(`/club/${slug}`);
      expect(response.status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'E2E Arcade', level: 1 })).toBeVisible();
      // The heading and the title say what a search asks for: the club name with "gaming club" (and its branch when it has one).
      await expect(page.getByRole('heading', { level: 1 })).toContainText('E2E Arcade gaming club');
      await expect(page).toHaveTitle(/^E2E Arcade (— gaming club in Tashkent|gaming club · .+, Tashkent)$/);

      // At this width the section links are not in the bar: they are behind the menu button.
      const bar = page.getByRole('banner');
      const menu = bar.getByRole('button', { name: 'Sections menu' });
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(bar.getByRole('link', { name: 'Contacts' })).toHaveCount(0);
      await expect(async () => {
        if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
        await expect(menu).toHaveAttribute('aria-expanded', 'true', { timeout: 2000 });
      }).toPass({ timeout: 15000 });
      const contacts = bar.getByRole('link', { name: 'Contacts' });
      await expect(contacts).toBeVisible();
      await expect(contacts).toHaveAttribute('href', '#contacts');
      await expect(bar.getByRole('link', { name: 'Call us' })).toHaveAttribute('href', 'tel:+998901234567');
      // A link takes the visitor to its section and puts the menu away.
      await contacts.click();
      await expect(page).toHaveURL(/#contacts$/);
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(bar.getByRole('link', { name: 'Contacts' })).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      expect(errors).toEqual([]);
    });

    test('PUB-003 a club page lists prices by zone, what the club offers, and writes the booking request for Telegram', async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      // A fresh slug reads past the minute-long public cache. The club's page exists already when PUB-002 ran first.
      const slug = `e2e-prices-${Date.now().toString(36)}`;
      const settings = {
        slug, is_published: true, telegram_url: 'https://t.me/e2e_arcade', address: 'E2E street 1', amenities: ['wifi', 'parking'],
        yandex_maps_url: 'https://yandex.uz/maps/org/e2e_arcade/1234567890/',
        translations: { branch: { en: 'Centre' }, landmark: { en: 'Next to the fountain' } },
      };
      const updated = await restAs(accounts.owner, 'PATCH', `club_showcases?club_id=eq.${clubs.arcade.id}`, settings);
      expect(updated.status).toBe(200);
      if ((await updated.json()).length === 0) {
        expect((await restAs(accounts.owner, 'POST', 'club_showcases', { club_id: clubs.arcade.id, ...settings })).status).toBe(201);
      }
      const offerIds = [];
      for (const offer of [
        { title: 'VIP · 1 hour', price: 20000, sort_order: 1 },
        { title: 'VIP · 2+1 hours', badge: '2+1', price: 40000, sort_order: 2 },
        { title: 'Combo: pizza night', badge: 'COMBO', price: 90000, sort_order: 3 },
        { title: 'Standard · 1 hour', price: 10000, time_window: '06:00 – 18:00', sort_order: 4 },
        { title: 'Standard · 1 hour', price: 15000, time_window: '18:00 – 06:00', sort_order: 5 },
        { title: 'Standard · Night package', price: 50000, time_window: '23:00 – 06:00', sort_order: 6 },
      ]) {
        const created = await restAs(accounts.owner, 'POST', 'showcase_offers', { club_id: clubs.arcade.id, ...offer });
        expect(created.status).toBe(201);
        offerIds.push((await created.json())[0].id);
      }

      // Each package has a public price card for the club's Yandex Maps list: a PNG named by its YML offer id.
      // An address without the card's version is sent on to the versioned one, which is drawn and cached for good.
      const cardId = `o${offerIds[5].replace(/-/g, '').slice(0, 19)}`;
      const redirect = await page.request.get(`/api/showcase/price-card/${slug}/${cardId}.png`, { maxRedirects: 0 });
      expect(redirect.status()).toBe(307);
      const versioned = redirect.headers()['location'];
      expect(versioned).toMatch(new RegExp(`/api/showcase/price-card/${slug}/${cardId}\\.png\\?v=[0-9a-f]{8}$`));
      const card = await page.request.get(versioned, { maxRedirects: 0 });
      expect(card.status()).toBe(200);
      expect(card.headers()['content-type']).toBe('image/png');
      expect(card.headers()['cache-control']).toContain('immutable');
      expect((await page.request.get(`/api/showcase/price-card/${slug}/o0000000000000000000.png`)).status()).toBe(404);

      // The same list as a public YML feed that 2GIS reads from a link: every package available, its card as picture.
      const feed = await page.request.get(`/api/showcase/price-feed/${slug}.yml`, { maxRedirects: 0 });
      expect(feed.status()).toBe(200);
      expect(feed.headers()['content-type']).toBe('application/xml; charset=utf-8');
      const feedXml = await feed.text();
      expect(feedXml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<yml_catalog date="\d{4}-\d{2}-\d{2} \d{2}:\d{2}">/);
      expect(feedXml).toContain('<currency id="UZS" rate="1"/>');
      expect(feedXml).toContain(`<offer id="${cardId}" available="true">`);
      expect(feedXml).toMatch(new RegExp(`<picture>[^<]*/api/showcase/price-card/${slug}/${cardId}\\.png\\?v=[0-9a-f]{8}</picture>`));
      expect(feedXml).toContain(`/club/${slug}</url>`);
      expect((await page.request.get(`/api/showcase/price-feed/e2e-missing-${Date.now().toString(36)}.yml`)).status()).toBe(404);

      expect((await page.goto(`/club/${slug}`)).status()).toBe(200);
      const prices = page.locator('#prices');
      // On a phone the price list is one small table per zone: the hour rate, then each package with what it saves.
      // (The same figures are also one table for the whole club, shown from tablet width up.)
      await expect(prices.getByText('VIP', { exact: true }).locator('visible=true')).toBeVisible();
      await expect(prices.getByText('save 20 000').locator('visible=true')).toBeVisible();
      // A zone with a day and a night rate reads across: a column per time of day, a package sold at
      // other hours keeping its own time.
      const standard = prices.getByRole('table', { name: 'Standard' });
      await expect(standard.getByRole('columnheader', { name: '18:00 – 06:00' })).toBeVisible();
      const hour = standard.getByRole('row').filter({ hasText: 'One hour' });
      await expect(hour.getByRole('cell')).toHaveText([/10 000/, /15 000/]);
      await expect(standard.getByRole('row').filter({ hasText: 'Night package' })).toContainText('23:00 – 06:00');
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await expect(prices.getByRole('heading', { name: 'Combo: pizza night' })).toBeVisible();
      await expect(page.locator('#amenities').getByText('Free Wi-Fi')).toBeVisible();
      await expect(page.locator('#contacts').getByText('Next to the fountain')).toBeVisible();
      // The club's place on the map is framed once the page runs, behind a placeholder until the map has drawn.
      await expect(page.locator('#contacts iframe')).toHaveAttribute('src', 'https://yandex.uz/map-widget/v1/?oid=1234567890&ol=biz&z=16');

      // The bottom bar's booking button opens the form; the link carries the request as a Telegram draft.
      await page.getByRole('navigation', { name: 'Quick actions' }).getByRole('button', { name: 'Book a seat' }).click();
      const form = page.getByRole('dialog', { name: 'Book a seat' });
      await form.getByRole('radio', { name: 'VIP' }).click();
      await form.getByRole('radio', { name: 'Tomorrow' }).click();
      await form.getByRole('button', { name: 'More people' }).click();
      await expect(form.getByText('Zone: VIP')).toBeVisible();
      await expect(form.getByText('People: 2')).toBeVisible();
      const send = form.getByRole('link', { name: 'Send in Telegram' });
      const href = await send.getAttribute('href');
      expect(href.startsWith('https://t.me/e2e_arcade?text=')).toBe(true);
      expect(decodeURIComponent(href)).toContain('Zone: VIP');
      await page.keyboard.press('Escape');
      await expect(form).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test('PUB-004 the prices page lists each club\'s prices under one heading, and the home and club pages link to it', async ({ page, playwright }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const slug = `e2e-list-${Date.now().toString(36)}`;
      const settings = { slug, is_published: true, address: 'E2E street 1', opening_hours: '24/7', telegram_url: 'https://t.me/e2e_arcade' };
      const updated = await restAs(accounts.owner, 'PATCH', `club_showcases?club_id=eq.${clubs.arcade.id}`, settings);
      expect(updated.status).toBe(200);
      if ((await updated.json()).length === 0) {
        expect((await restAs(accounts.owner, 'POST', 'club_showcases', { club_id: clubs.arcade.id, ...settings })).status).toBe(201);
      }
      expect((await restAs(accounts.owner, 'POST', 'showcase_pc_zones', { club_id: clubs.arcade.id, name: 'Standard', pc_count: 20, price_per_hour: 10000 })).status).toBe(201);
      expect((await restAs(accounts.owner, 'POST', 'showcase_offers', { club_id: clubs.arcade.id, title: 'Standard · 3 hours', price: 25000, sort_order: 1 })).status).toBe(201);
      // The landing brand (PUBLIC_SITE_BRAND_SLUG, by default pixel-gaming) lists the owner's published clubs.
      expect((await restAs(accounts.owner, 'POST', 'showcase_brands', { owner_id: accounts.owner.id, slug: 'pixel-gaming', name: 'E2E Pixel', is_published: true })).status).toBe(201);
      // Public reads are cached for a minute and earlier visits found no landing brand; an owner's save clears them.
      await refreshPublicPages(playwright);
      try {
        const response = await page.goto('/prices');
        expect(response.status()).toBe(200);
        // One heading says what a search asks for; the title adds what is priced.
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Prices at the E2E Pixel gaming club in Tashkent');
        await expect(page).toHaveTitle('Prices — E2E Pixel gaming club, Tashkent: hourly rates and packages');
        await expect(page.getByText('An hour of play from 10 000 UZS. Open 24/7.')).toBeVisible();
        // Each club: its name, then the same price list its own page shows (a small table per zone on a phone).
        const club = page.locator(`#prices-${slug}`);
        await expect(club.getByRole('heading', { level: 2 })).toHaveText(clubs.arcade.name);
        const standard = club.getByRole('table', { name: 'Standard' });
        await expect(standard.getByRole('row').filter({ hasText: 'One hour' })).toContainText('10 000');
        await expect(standard.getByRole('row').filter({ hasText: '3 hours' })).toContainText('save 5 000');
        await expect(club.getByRole('link', { name: `About the club: ${clubs.arcade.name}` })).toHaveAttribute('href', `/club/${slug}`);
        await expect(club.getByRole('button', { name: `Book a seat: ${clubs.arcade.name}` })).toBeVisible();
        // The name in the bar goes home; the page fits the phone.
        await expect(page.getByRole('banner').getByRole('link', { name: 'E2E Pixel' })).toHaveAttribute('href', '/');
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

        // The brand page's and the club page's footers lead here.
        expect((await page.goto('/')).status()).toBe(200);
        await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Price list' })).toHaveAttribute('href', '/prices');
        expect((await page.goto(`/club/${slug}`)).status()).toBe(200);
        await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Price list' })).toHaveAttribute('href', '/prices');
        expect(errors).toEqual([]);
      } finally {
        // Later tests must not find this landing brand in the minute-long public cache.
        await restAs(accounts.owner, 'DELETE', `showcase_brands?owner_id=eq.${accounts.owner.id}&slug=eq.pixel-gaming`);
        await refreshPublicPages(playwright);
      }
    });

    test('PUB-005 the prices page is a real 404 when the landing brand is not published or no club has a price list', async ({ page, playwright }) => {
      // No landing brand at all.
      await refreshPublicPages(playwright);
      expect((await page.goto('/prices')).status()).toBe(404);
      await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();

      const slug = `e2e-noprice-${Date.now().toString(36)}`;
      const settings = { slug, is_published: true, address: 'E2E street 1' };
      const updated = await restAs(accounts.owner, 'PATCH', `club_showcases?club_id=eq.${clubs.arcade.id}`, settings);
      expect(updated.status).toBe(200);
      if ((await updated.json()).length === 0) {
        expect((await restAs(accounts.owner, 'POST', 'club_showcases', { club_id: clubs.arcade.id, ...settings })).status).toBe(201);
      }
      try {
        // The brand is not published yet.
        expect((await restAs(accounts.owner, 'POST', 'showcase_brands', { owner_id: accounts.owner.id, slug: 'pixel-gaming', name: 'E2E Pixel', is_published: false })).status).toBe(201);
        await refreshPublicPages(playwright);
        expect((await page.goto('/prices')).status()).toBe(404);
        // Published, with a published club that has no price list.
        expect((await restAs(accounts.owner, 'PATCH', `showcase_brands?owner_id=eq.${accounts.owner.id}&slug=eq.pixel-gaming`, { is_published: true })).status).toBe(200);
        await refreshPublicPages(playwright);
        expect((await page.goto('/')).status()).toBe(200);
        await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Price list' })).toHaveCount(0);
        expect((await page.goto('/prices')).status()).toBe(404);
        await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
      } finally {
        await restAs(accounts.owner, 'DELETE', `showcase_brands?owner_id=eq.${accounts.owner.id}&slug=eq.pixel-gaming`);
        await refreshPublicPages(playwright);
      }
    });
  });
});
