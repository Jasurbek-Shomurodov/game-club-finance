# QA regression catalog (Game Club Finance)

Severity if failed (`review-core` section 2): **S0** wrong money or data, a
leak across clubs, a crash, or a core flow that cannot be completed (the
`smoke` set); **S1** a broken flow or a misleading UI; **S2** cosmetic.
"Expect" is the pass condition; anything else is a FAIL. IDs are stable;
append new cases at the end of their area, never renumber. `[qa YYYY-MM-DD]`
marks a case added from a finding in that run. `[e2e]` marks a case the
Playwright P0 suite (`e2e/p0.spec.mjs`, run by `npm run test:e2e:full`) covers
on the fixed fixture before every live run; a reproducible S0 finding gets a
test there with its fix.

Writes happen only on a club the user has named as a test club, each one
approved in chat first. Saving an expense or salary also posts to the club's
Telegram group if one is set up.

## Run log (newest first; `retest` starts from the top row)

| Date | Commit | Scope | Findings (S0/S1/S2) | Checks run | Not run |
|---|---|---|---|---|---|
| 2026-12-12 | e133ff9 | full | 0/13/22 (`docs/plans/qa-2026-12-12-fixes.md`); slice 1 fixes 2026-12-13 | full pass; slice 1: related unit tests, typecheck, lint, `npm test`, browser suite | live writes beyond the approved test club |

## AUTH — sign-in, clubs and roles

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| AUTH-001 | S0 | Signed-out visitor is redirected [e2e] | Open `/` and `/expenses` in a fresh incognito tab | Lands on `/login`; no club data in the HTML or network responses |
| AUTH-002 | S0 | Another club's data is never visible [e2e] | Sign in as a member of club A, open every dashboard page, then switch to club B | Every figure and list changes; no row from the other club in `read_network_requests` |
| AUTH-003 | S0 | Viewer cannot write [e2e] | As a viewer, open Income, Expenses, Salaries | Save and delete controls hidden; a direct POST to `/api/expenses` returns 403 |
| AUTH-004 | S1 | Pending team member sees the waiting state | Sign in with an unapproved account | Pending screen, no club pages, no data requests |
| AUTH-005 | S1 | Club switch keeps the page and resets the range | On Reports, switch club in the top bar | Same page, data reloads for the new club, no stale flash |
| AUTH-006 | S1 | Team approval and rejection are club scoped | On Team, approve a `QA` request (test club, approved) | The member appears in this club only; `usePendingTeamCount` badge drops by one |
| AUTH-007 | S2 | Session expiry is handled | Clear the auth cookie, then click any nav item | Redirect to `/login` with no console error |
| AUTH-008 | S2 | The public landing never answers from another database's cache [qa 2026-12-12] | On a Mac whose `.next/cache` holds the real brand page, run the browser suite (AUTH-001) | `/` still sends the signed-out visitor to `/login`: the public pages' cache is keyed by the database URL. Fixed 2026-12-13; guarded by `src/lib/supabase/publicShowcase.test.ts` and `e2e: AUTH-001` |

## DASH — dashboard

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| DASH-001 | S0 | Headline totals match the ledgers [e2e] | Hand-compute each side's income, expenses, profit and money left for today from the Income and Expenses pages | Game Club and Bar cards each equal their own sums per `dashboardMetrics.ts`; no card adds the two sides together |
| DASH-002 | S0 | Cash left and profit are different numbers | Compare the cash-left card with the profit card after an owner withdrawal exists | Cash left excludes withdrawn money; profit does not change |
| DASH-003 | S1 | Range picker drives every card and chart | Switch today → this month → last month | All cards and the chart update together; no card keeps the old range |
| DASH-004 | S1 | Fast range switching: last selection wins | Click three ranges quickly | Final cards match the last range; `read_network_requests` shows no out-of-order response applied |
| DASH-005 | S1 | Empty range shows an empty state | Pick a month with no entries | `EmptyState` copy, zero totals, no NaN |
| DASH-006 | S1 | Chart has no future days | View this month mid-month | Series ends at the business today |
| DASH-007 | S1 | Business-day boundary | Before `businessDayStartHour`, open the dashboard | "Today" is the previous business date in every card |
| DASH-008 | S2 | Loading shows skeletons | Throttle the network and reload | Content-shaped skeletons, no layout jump when data arrives |
| DASH-009 | S1 | A money-flow payment opens its details | Open a category from a money-flow Sankey; tap a payment in Payments, then a comment's flow in the chart | Each opens that payment's details (amount, date, category, paid from, method, comment) in the dialog, with Back to the category |
| DASH-011 | S2 | An earlier month stays in the link [qa 2026-12-12] [e2e] | Pick last month on the dashboard, then reload and press Back | URL has `?month=YYYY-MM`; the reload opens that month (server snapshot too); picking the current month removes it. Fixed 2026-12-13; guarded by `e2e: DASH-010` |
| DASH-012 | S1 | The bar's money left opens its two lists in a dialog [e2e] | On the dashboard tap Bar left for the month, then the In the bar till now line under it; open a "?" in the dialog and press Back | Each opens one dialog with From profit to money left and, this month, From bar left to the till now, both ending in the tile's and the line's figures; the card has no lists; after Back the page scrolls |

## INC — income

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| INC-001 | S0 | Save an income entry (test club, approved) [e2e] | Income → add `QA income` 150 000, cash, today | Row appears once; dashboard income rises by 150 000 |
| INC-002 | S0 | Double submit writes once | Double-click Save on the approved entry | Exactly one POST in `read_network_requests`; one row |
| INC-003 | S1 | Amount input formats while typing [e2e] | Type `1500000` | Shows `1 500 000`; saved value is 1500000 |
| INC-004 | S1 | Invalid amounts are refused | Enter 0, −5, empty, letters | Field error, no request sent |
| INC-005 | S1 | Payment methods match club settings | Disable `card` in Settings, open the form | Only the configured methods are offered; default is the first configured |
| INC-006 | S1 | Past-date entry lands in the right month | Save (approved) with last month's date | Appears in last month's range only |
| INC-007 | S2 | Cancel discards the draft | Fill the form and cancel | Nothing saved, form reset on reopen |

## EXP — expenses and categories

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| EXP-001 | S0 | Save an expense (test club, approved) [e2e] | Expenses → add `QA expense` 25 000, cash, today | Row once; dashboard expenses rise by 25 000; Telegram post noted under data left behind |
| EXP-002 | S0 | Expense API rejects another club [e2e] | POST `/api/expenses` with a foreign `club_id` | 403 or 404; no row created |
| EXP-003 | S1 | Categories are club scoped | Add a `QA` category (approved); switch club | Category absent in the other club |
| EXP-004 | S1 | Category totals equal the row sums | Compare the per-category summary with the rows filtered to that category | Equal for every category |
| EXP-005 | S1 | Decimal and large amounts | Enter 1 000 000 000 and 12.5 | Large value saved and formatted; decimals rejected where the field is whole UZS |
| EXP-006 | S1 | Error state has retry | Block the expenses request in devtools and open the page | `InlineAlert` with a retry button that reloads |
| EXP-007 | S2 | Long category names do not overflow | Add a 40-character RU name (approved) | Wraps or truncates with a title; no clipped text at 375 px |
| EXP-008 | S1 | Planned expense: plan vs actual [e2e] | Settings → add planned expense `iCafe`, equipment, 500 000 a month; record 650 000 against it from the expense form; Financial analysis for this month | Category and money source locked to the plan; Game Club plan shows 650 000 of 500 000 and +150 000 over |

## STOCK — products, purchases and closing stock

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| STOCK-001 | S0 | A purchase updates stock and expenses once [e2e] | Stock purchase → `QA item` 10 units at 5 000 (approved) | Product stock +10; purchase total 50 000 in expenses; one RPC call |
| STOCK-002 | S0 | Closing stock saves a snapshot [e2e] | Closing stock → save today's count (approved) | Snapshot stored; later editing the purchase price does not change the saved count value |
| STOCK-003 | S0 | Stock value math [e2e] | Hand-compute units × unit price for a product | Products page value equals `src/lib/calculations/stock.ts` output |
| STOCK-004 | S1 | Fractional unit prices survive | Purchase at 1 250.5 per unit (approved) | Stored and shown with the fraction via `formatUnitCurrency` |
| STOCK-005 | S1 | Zero stock product | View a product with 0 units | Shows 0, no NaN or negative value |
| STOCK-006 | S1 | Cost prices hidden from non-privileged roles | Open Products as a viewer | No cost price column; the network payload carries no cost field |
| STOCK-007 | S2 | Product search filters the table | Type part of a name | Table filters client-side with no extra request |
| STOCK-008 | S1 | A write-off is a loss, not a sale [e2e] | Closing stock → Write-off → 3 units Expired (approved) | Closing stock −3, sold and bar income unchanged, bar cost +3 × cost (bar profit falls); Reports → Write-offs shows the product at 3 × cost |
| STOCK-009 | S1 | Write-offs are owner-only [e2e] | As an admin, open Closing Stock and Reports on a day with a write-off | No Write-off button, Write-offs KPI, row badge or Reports → Write-offs tab |
| STOCK-011 | S1 | Unsaved counts are not lost by leaving inside the app [qa 2026-12-12] [e2e] | On Closing Stock edit a count, then tap a sidebar link, a section tab, a palette page and switch the club | Each asks "Discard unsaved changes?"; Cancel keeps the page, the club and the count; Discard leaves. Fixed 2026-12-13; guarded by `e2e: STOCK-011` |
| STOCK-012 | S2 | Re-saving an unchanged write-off sends no second notice [qa 2026-12-12] | Save a write-off, then open it and save it again without a change | One Telegram notice only; a real change still sends one. Fixed 2026-12-13; guarded by `src/app/api/stock-write-offs/route.test.ts`, `src/lib/stockWriteOffs.test.ts` |
| STOCK-013 | S2 | Purchase comment and write-off note grow with the text [qa 2026-12-12] | Type three lines in Stock Purchase's comment and the write-off note | Both are auto-growing text areas with the same length limits (250, 200), autocorrect and spellcheck off. Fixed 2026-12-13; guarded by `e2e: STOCK-008` (fills the note) |
| STOCK-014 | S1 | Only who has Stock Purchase can record or delete one, also through the API [qa 2026-12-12] | As an admin whose Team access leaves Stock Purchase out, call `rpc/record_stock_purchase` (with and without a request id) and `rpc/delete_stock_purchase` with the browser's session; repeat as a signed-in non-member of the club | Each is refused (403, 42501) and stock, cost and the bar till do not move; the owner and an admin granted Stock Purchase still record and delete. Fixed 2026-12-13; guarded by `src/lib/supabase/stockPurchaseFeatureCheckMigration.test.ts` (migration 220) |
| STOCK-015 | S0 | A past change never rewrites later reported bar sales in a sold-entry club [qa 2026-12-12] | In a test club with `stock_entry_mode = 'sold'` and three saved days (sold 5, 4, 3), record a 2-unit shortage on the first day from Closing Stock; then a shortage larger than the third day's closing | First: the later days keep sold 4 and 3 and their bar income, cost and profit; their opening and closing drop by 2 and Products' stock follows the last one. Second: refused with "would leave <product> below zero on <date>" naming the later day; nothing saved. A `closing` club keeps its later counts and recomputes their sales as before. Fixed 2026-12-13; guarded by `src/lib/supabase/stockEntryModeMigration.test.ts` (migration 223), `src/lib/stockWriteErrors.test.ts` |
| STOCK-016 | S1 | Deleting a purchase gives back the cost price from before it [qa 2026-12-12] | Product with 10 at 1 000; buy 10 at 2 000 today (cost 1 500), save today's count with 5 sold, delete the purchase; repeat with 10 sold; repeat saving the count (5 sold) before buying (cost 1 666.67) | Stock goes down by 10 and the cost price returns to 1 000 every time (not 500, not 0, not 1 500 or 1 666.67). With a second purchase on top, deleting the first gives a positive cost (10 at 1 000 + 10 at 3 000 left: 2 000), never 0. With 10 at 2 000 then 10 at 3 000 (cost 2 000), deleting the first keeps 2 000 and deleting the second then gives 1 000, not 1 500; deleting the newest first and then the one before it (5 sold) gives 1 500, then 1 000. When the owner set the cost in the catalog after buying (1 800), the delete keeps that edit by value (1 600), not 1 000. Fixed 2026-12-13; guarded by `src/lib/supabase/stockPurchaseDeleteCostMigration.test.ts` (migration 224) |
| STOCK-017 | S0 | A purchase never takes more than the bar till holds [e2e] | In a test club with nothing sold today and an empty bar till, fill a purchase; then save today's closing stock with some units sold and buy for less than they brought | First: "In the bar till: 0", the form says to save the closing stock first and does not save; the RPC refuses it too (INSUFFICIENT_BALANCE). Then the purchase is recorded and the till's line drops by it |
| STOCK-019 | S0 | A chart whose file does not load does not take the page down [e2e] | Block the donut's script file in the browser, then open Closing Stock | The products and the Save button are there; "The chart did not load" stands in the donut's place; no "Something went wrong" card |
| STOCK-020 | S0 | Code from outside the app that breaks the picture cards does not stop the count [e2e] | Run a script in the page that calls itself for ever when the cards are drawn, put into the page (`appendChild`, `insertBefore`) or their skeleton is taken out (`removeChild`); open Closing Stock, enter a count and save. Repeat with the count table hit too, and on a phone with the cards breaking while a count is typed | The count table stands in the cards' place with a note, without pictures and with nothing of the cards beside it; the count saves; `client_errors` has one record with the section `cards`, the reason `stack_overflow` and the outside code. With the table hit too: the header and Save stay, with a note to save and reload; Save and Save draft are disabled until a count is on the sheet. On the phone: the typed count is kept and the Save bar comes back. No "Something went wrong" card |
| STOCK-021 | S1 | Changing between Cards and Table keeps the scroll position [e2e] | Scroll Closing Stock until the view switch is near the top, press Table, then Cards; repeat with cards that fail to be put into the page. Also in Safari, which clamps the scroll sooner | The page does not jump: the scroll position is the same after each press |
| STOCK-022 | S0 | Code from outside the app that replaces a browser function breaks nothing [e2e] | Before the app starts, and again on every change of the page, replace `Object.getOwnPropertyDescriptor` with a function that calls itself for ever; open Closing Stock, enter a count and save | The page opens with its cards, the count saves, and no browser error is recorded |
| STOCK-023 | S0 | Counts typed and not saved survive a reload or a crash [e2e] | On a day with saved counts change two products, reload the page and accept the browser's question; press Save, Save draft, Bulk Update and Write-off; then press Restore, save, and reload again. Repeat with Discard, and with one of the products counted on another device before Restore | After the reload the sheet shows the saved counts and an alert says 2 products have counts that were typed but not saved, and when. Until it is answered nothing saves or opens, and a toast and an alert say to restore or discard first. Restore puts both back as unsaved and they save; after that, and after Discard, nothing is offered. The product counted elsewhere keeps its saved count and is named |
| STOCK-024 | S0 | A day with nothing sold is not saved by accident | On a day with no saved counts press Save with nothing typed; Cancel; press Save again and confirm. Repeat with a double tap on the phone's Save bar, and with one unit sold or given away, and after a write-off alone was saved that day | "Save a day with no sales?" names the date. Cancel sends nothing and keeps the sheet; "Save anyway" saves the whole day once. A double tap only brings the question up. After a write-off alone it asks too. With a unit sold or given away, on a day whose products were all saved, and from Write-off or Bulk Update nothing is asked. Guarded by `ClosingStockPage.test.tsx` |
| STOCK-025 | S0 | The date picker, search box, category chips or command palette breaking does not stop the count [e2e] | Run a script in the page that refuses the date picker, the search box and the chips; open Closing Stock, tap a best seller, enter a count and save. Then, with a count typed, refuse the command palette and press Ctrl+K twice | The date stays as text, a one-line note stands for the search box, every product stays in view and the count saves. The palette closes by itself, the typed count stays, and it opens again once nothing refuses it (CMD-002) |
| STOCK-026 | S0 | A shelf count takes the day's sales with it [e2e] | In a test club, on the open day, sell some units without entering them; Write-offs → Write off bar stock → Counted stock: enter what is on the shelf and "Sold today so far". Then save the evening's count on Closing Stock. Repeat with one unit really missing, with more sold than the app had, with the sales saved on another device while the dialog is open, and for an ingredient and a past day | The sold field holds the saved number, or is empty and keeps the save off until filled, 0 included; a number below the saved one is refused. The dialog says what should be left and what is missing or extra, the button and the question name the sales and the difference, and one RPC saves both: no shortage for units that were sold, sales and bar cost as if entered on Closing Stock. The evening's count takes off only what was sold since. Saved elsewhere meanwhile: nothing is saved and the new numbers are shown. An ingredient and a past day have no sold field |

## DEBT — debts and payments

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| DEBT-001 | S0 | Payment reduces the balance through the ledger [e2e] | Add a `QA debt` 100 000, then a payment 40 000 (both approved) | Balance 60 000; two ledger rows; parent updated by the database, not a second client write |
| DEBT-002 | S0 | History cannot be edited or erased [e2e] | Look for edit or delete on a payment row | None offered; no update or delete request possible from the UI |
| DEBT-003 | S1 | Overpayment is refused | Pay 70 000 on a 60 000 balance | Validation error, no request |
| DEBT-004 | S1 | Settled debts move out of the open list | Pay the remaining 60 000 (approved) | Listed under settled; open total excludes it |
| DEBT-005 | S1 | Debt totals agree with the dashboard | Compare open debt total with the dashboard debt card | Equal |
| DEBT-006 | S2 | Creditor names localize nothing | Enter a Cyrillic name (approved) | Shown identically in EN, RU, UZ |
| DEBT-007 | S1 | A dated figure opens the debts behind it [e2e] | Tap the daily report's Debt income; on the dashboard of a past month, tap Active debts on its last day | `/debts?from&to` lists that day's new debts with the same total; `/debts?asOf` lists what was open then with the same total; "Show all debts" clears it |
| DEBT-009 | S2 | "Over 30 days" means older than 30 days [qa 2026-12-12] | Have an open debt exactly 30 days old and one 31 days old | The glance counts only the 31-day debt; the badge and age text agree. Fixed 2026-12-13; guarded by `src/lib/calculations/debt.test.ts` (`isOverdueDebtAge`) |

## OWN — owner money and balance

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| OWN-001 | S0 | Owner withdrawal uses the RPC and lowers cash left | Money taken → withdraw 50 000 (approved) | One `.rpc` call; cash left −50 000; profit unchanged |
| OWN-002 | S0 | Balance page equals ledgers | Hand-compute available money from income, expenses, salaries, withdrawals | Equals `availableMoney.ts` output shown on Balance |
| OWN-003 | S1 | Withdrawal over available money is refused | Enter more than cash left | Validation error, no request |
| OWN-004 | S1 | Owner profit snapshot matches the month report | Compare Money taken summary with the Monthly report profit | Equal for the same month |
| OWN-005 | S2 | Notes field keeps line breaks | Enter two lines (approved) | Rendered on two lines |
| OWN-006 | S1 | Unspent dollars are shown on Money taken | Exchange cash into dollars (approved), open Money taken | Dollars row under the methods shows the UZS moved and dollars held; methods plus dollars equal Game Club profit; dollars are not withdrawable |
| OWN-009 | S0 | Owner withdrawal from collected money [e2e] | Collect cash, then Owner Profit → Taken from: Collected money, withdraw part of it (approved) | Collecting moves the sum from the Month profit card to the Collected money card (never shown in both); one RPC; collected money drops by the withdrawal and the month's withdrawn rises, while month profit outside collected money and the till do not move; history says "From: Collected money"; deleting it gives it back |
| OWN-010 | S0 | Owner withdrawal from the reserve [e2e] | Put money into the reserve, then Taken from: Reserve, withdraw part (approved) | The reserve drops; no month's left or withdrawn changes; the month card shows "From reserve"; deleting it gives it back |
| OWN-011 | S0 | "Put all in" never offers collected money [qa 2026-12-12] | In a month with money in collected money, open the reserve deposit form and tap Put all in | Each method and the bar offer only month profit outside collected money; 0 while that is unknown. Fixed 2026-12-13; guarded by manual check (component) |
| OWN-012 | S1 | A withdrawal limit is never guessed while collected money loads [qa 2026-12-12] | Throttle the network, open Owner Profit, pick Taken from: Collected money | The limit reads as unknown (no figure, save disabled) until the balances arrive or fail; no line is auto-picked from stale figures. Fixed 2026-12-13; guarded by manual check (component) |
| OWN-013 | S2 | A past month's Collected card says what its figures are [qa 2026-12-12] | Pick last month on Owner Profit | The Collected money card reads "At the end of <date> · can still be taken for <month>" in en, ru and uz. Fixed 2026-12-13; guarded by `src/app/(dashboard)/money-taken/OwnerMoneyPools.test.tsx` |
| OWN-014 | S0 | A withdrawal saved once even when Save is pressed again after a lost answer [qa 2026-12-12] | Owner Profit: fill a withdrawal (by method, All, Collected money and Reserve in turn), cut the network as Save is pressed so the answer is lost, restore it and press Save again without changing the form (approved) | One withdrawal row per save (both presses send the same `p_request_id`; the second answers as saved); changing the amount then saving sends a new id. Fixed 2026-12-13; guarded by `src/lib/supabase/ownerWithdrawalRequestIdsMigration.test.ts` (migration 222), `src/lib/supabase/ownerWithdrawals.test.ts` |
| OWN-015 | S1 | Collected bar money is counted once across months [qa 2026-12-12] | In a test club with October 2 000 000, November 1 000 000 and December 3 000 000 of bar profit left, collect 3 000 000 of bar cash on 10 December; open Owner Profit for October, November and December in turn, and Taken from: Collected money → Bar | October and November show their 2 000 000 and 1 000 000 as Month profit (Bar card, breakdown Bar row, Month profit bar part) with nothing in collected money, since their days held nothing collected yet; December shows 0 of Month profit with 3 000 000 in collected money; the collected Bar line offers 3 000 000 for December and 0 for October and November; nothing is shown twice and nothing hidden (Month profit across the months plus collected money is 6 000 000). After December takes the 3 000 000 from Collected, October and November still offer 2 000 000 and 1 000 000 from month profit and December 0 from either pool. Fixed 2026-12-13; guarded by `src/lib/calculations/ownerWithdrawalPools.test.ts` (`barCollectedShareForMonth`, `collectedHeldForMonth`, `barShareReadDates`, `collectedWithdrawalLimit`) |
| OWN-016 | S1 | Month profit and the Game Club card agree with an overdrawn method [qa 2026-12-12] | In a test club month with cash 3 000 000, terminal 2 000 000 and card −2 000 000 left, collect 1 000 000 of cash; then a month with cash 3 000 000 and card −2 000 000, collect 2 000 000 of cash | First: the Month profit card's Game Club part, the Game Club card and the breakdown's Game Club row all read 2 000 000 and no method offers more; second: all read 0, never a negative left. Fixed 2026-12-13; guarded by `src/lib/calculations/ownerWithdrawalPools.test.ts` (`gameClubCollectedPart`, `monthProfitOutsideCollected`, `collectedBreakdown`) |
| OWN-017 | S0 | A closed month takes no entry until the owner reopens it [e2e] | In a test club with an entry last month: Owner Profit, pick last month, Close month (approved), then try an expense dated in it from every source; take some of its profit; Reopen month and save the expense | The question names the club, the days not closed and the days without income; an admin sees the month closed and no button; every source is refused, naming the month; the withdrawal works; after reopening the expense is saved; both actions are in the history |

## SAL — salaries and team

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| SAL-001 | S0 | Salary payment saved once | Salaries → pay `QA staff` 300 000 (approved) | One row; expenses include it; Telegram post noted |
| SAL-002 | S0 | Deactivated staff excluded from total due | Deactivate a `QA staff` member (approved) | Total due drops by their amount; history kept |
| SAL-003 | S1 | Partial payments accumulate | Two payments 100 000 + 50 000 (approved) | Due shows remaining 150 000 of 300 000 |
| SAL-004 | S1 | Month switch changes the due list | Open last month | Last month's payments and due only |
| SAL-005 | S1 | Salary API checks the club | POST `/api/salaries` with a foreign `club_id` | 403 or 404 |
| SAL-006 | S2 | Team roles display translated | Switch to UZ on Team | Role names in Uzbek, no raw keys |
| SAL-007 | S1 | Employee history is its own page [e2e] | Salaries → an employee card → History, then ← Employees; then the History tab, reload, Back | Employee page shows their name and status, ← Employees, no section tabs; each tab has its own address (`/salaries/employees`, `/salaries/operations`, `/salaries/history`) and survives reload and Back |
| SAL-008 | S0 | Only the owner changes or deletes payroll | As an admin with the salaries grant, open an employee's history and Operations | Payments, bonuses and fines can be recorded; no Delete, pencil or Deactivate; a direct `delete_record` call is refused |
| SAL-009 | S1 | Owner edits an employee from the card [e2e] | Salaries → Employees → pencil beside the role; change role, salary and KPI; Save | One dialog holds role, salary type/amount and KPI %/basis/pools; Save is disabled until something changes; the card shows the new role, salary and KPI, applied from today |
| SAL-011 | S0 | Salary paid from collected money or the reserve [e2e] | Collect cash and put money into the reserve; Salaries → Daily operations → a payment "Paid from" Collected money, then an advance "Paid from" Reserve (owner) | Collected money and the reserve each drop by the amount, the till is untouched; Reserve has no method field and is not offered to an admin; History shows the source |
| SAL-012 | S1 | No salary notice for a change that changed nothing [qa 2026-12-12] | Activate an employee who is already active; delete a salary record twice (two tabs) | No Telegram notice for the no-op activation or the second delete; the second delete of a till payment may re-collect its day again (idempotent). Fixed 2026-12-13; guarded by `src/app/api/salaries/route.test.ts` |
| SAL-013 | S1 | The shown balance can be paid exactly when the real one has a fraction [qa 2026-12-12] | Give a `QA staff` member a balance with a fraction (monthly salary or KPI, e.g. 1 234 567.6 shown as 1 234 568); record a payment of the shown amount; for another such member who owes at least that much on a loan, record a debt repayment from salary of the shown amount instead | Each is accepted (the cap is the balance in whole sums, as shown); one sum more is refused with the shown figure as the most; afterwards the card shows Balance 0 (not Advance, not 1), the balance modal says settled, the employee adds nothing to Total due, has no "Who is owed" slice, and a further payment of 1 is refused with 0 as the most; on Delete employee no unpaid or advance warning shows. Fixed 2026-12-13; guarded by `src/lib/calculations/salaries.test.ts` (`maxSalaryPayment`, `settledSalaryBalance`, `shownSalaryBalance`, `salaryOwed`) |

## REP — reports and analysis

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| REP-001 | S0 | Daily report equals the dashboard for the same day | Open Daily report and Dashboard for today | Every shared figure identical |
| REP-002 | S0 | Monthly report sums the daily reports | Sum a month's daily income manually | Monthly income equals the sum |
| REP-003 | S0 | Money details separate profit from cash left | Open Game club and Bar money details | Both show profit and cash left as different numbers; bar and game club split per `barMoney.ts` |
| REP-004 | S1 | Financial analysis respects the range | Switch range | Charts and tables reload; no future points |
| REP-008 | S1 | Each side's money flow, and a category's payments [e2e] | Read the Game Club and Bar Sankeys in Financial analysis, then tap a category | Game Club and Bar flows show their own figures from the ledgers and are never combined; a category opens a dialog with the money that paid it and its payments |
| REP-005 | S1 | Recent transactions page pages past 1,000 rows | Pick a range with many rows | Total matches the ledger sum; `fetchAllRows` evident in the request pattern |
| REP-006 | S1 | Reports export, if present, matches the screen | Export the month | File totals equal the page |
| REP-007 | S2 | Empty month | Pick a month with no data | Empty states, no NaN |
| REP-013 | S1 | The closeout export names exchanges and income methods [qa 2026-12-12] | Export the closeout of a period with an exchange to dollars and a multi-method income day | The exchange row has its UZS side in "Amount (UZS)" and "from → to" as method; the income row lists its methods as the screen does, not "Multiple methods". Fixed 2026-12-13; guarded by manual check (export) |
| REP-014 | S1 | Money-flow details open only where the member may go [qa 2026-12-12] | As a member without Reports, open a Sankey slice on the Dashboard and Financial analysis | The drill dialog has no Details button and plan rows are plain. Fixed 2026-12-13; guarded by manual check (component) |
| REP-015 | S2 | A money-details link with an impossible date falls back [qa 2026-12-12] | Open `/game-club-money-details?from=2026-02-31&to=2026-03-05` | The page uses its default range instead of a rolled-over date; the assistant refuses the same date. Fixed 2026-12-13; guarded by `src/lib/utils.test.ts`, `src/lib/assistant/ranges.test.ts` |
| REP-016 | S2 | Reports' loading shape follows the member [qa 2026-12-12] | As an admin, open Reports and Reports' Write-offs link on a slow network | Two whereabouts tiles, no reserve tile or "Put in", and the closeout's shape for the Write-offs link; an owner keeps three. Fixed 2026-12-13; guarded by `src/app/(dashboard)/reports/ReportsSkeleton.test.tsx`, `PaymentMethodSection.test.tsx` |
| REP-017 | S0 | Moving collected money to the reserve twice by a retry stores it once [qa 2026-12-12] | On Collected, Move to reserve, drop the network while saving, then save again | One reserve entry: the modal keeps its request id until the database surely refuses. Fixed 2026-12-13; guarded by manual check (the RPC replays a stored id, migration 201) |
| REP-018 | S2 | Largest payments name the money each came from [qa 2026-12-12] | On Financial analysis, look at a payment made from collected money and one from the reserve | They read "Collected money" and "Reserve" (as Reports), not Game Club. Fixed 2026-12-13; guarded by `src/lib/supabase/moneyCollections.test.ts`, `src/lib/calculations/expenseMoneySource.test.ts` |
| REP-019 | S0 | Closing a day collects the bar's cash too, and reopening gives it back [e2e] | On Reports close a day with money in both tills, then reopen it (approved) | The dialog names Game Club and Bar (cash) apart before confirming; two collections dated that day, the bar's its own (the lower of `bar.till` and `bar.shown_till`); reopening removes both; money already spent stays and is named |
| REP-020 | S0 | Bar profit carried over from November is in the bar till [e2e] | On Reports open "Bar money now" in a club that moved November's bar profit to December, then close a day (approved) | The till includes the carried sum; "Carried over from November 2026" is a line of its own in both lists, never "Other", and opens Owner Profit's History; the close collects it with the rest, and the move can then no longer be undone |

## CASH — daily cash

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| CASH-001 | S0 | Daily cash entries sum per method | Enter cash and terminal entries (approved) | Summary per method equals `dailyCashSummary.ts` output |
| CASH-002 | S0 | Day boundary | Before the business-day start hour | Entries attach to the previous business date |
| CASH-003 | S1 | Editing an entry replaces, not duplicates | Edit the approved entry | One row; summary updated |
| CASH-004 | S1 | Methods limited to club settings | Disable terminal in Settings | Terminal not offered on Daily cash |
| CASH-005 | S2 | Entry list ordered newest first | Add two entries | Newest at the top |
| CASH-006 | S1 | An Owner Profit-only member keeps the profit tiles on Daily Cash [qa 2026-12-12] | As a member with Owner Profit but not Dashboard or Reports, open Daily Cash | Profit tiles show figures read from the ledgers (the snapshot RPC is not called and refuses nothing). Fixed 2026-12-13; guarded by `src/lib/supabase/dailyCashSummary.test.ts` |
| CASH-007 | S1 | An impossible daily cash entry is refused; an all-zero one saves [qa 2026-12-12] | On Daily Cash save a day with every amount 0 (new and as a correction); PATCH `/api/daily-cash` with a negative amount or a 301-character comment; POST to `rest/v1/daily_cash_entries` with a negative amount or a 301-character comment | The all-zero entry saves (it closes a day with no Game Club income so the Telegram report goes out, TG-R56); the PATCH answers 400 `INVALID_REQUEST`; the table refuses the negative amount and the long comment (`daily_cash_entries_amounts_check`). Fixed 2026-12-13; guarded by `src/app/api/daily-cash/route.test.ts`, `src/lib/supabase/dailyCashEntryChecksMigration.test.ts` (migration 221) |

## SET — settings and promotions

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| SET-001 | S0 | Payment method subset saves and applies | Toggle a method (approved) | Every form offers only the configured subset; normalized via `paymentMethods.ts` |
| SET-002 | S1 | Business-day start hour saves | Change the hour (approved) | Dashboard "today" follows the new boundary |
| SET-003 | S1 | Telegram settings never show the token | Open Settings | No bot token in the page or responses; chat id only |
| SET-004 | S1 | Promotions are club scoped | Add a `QA promo` (approved); switch club | Absent in the other club |
| SET-005 | S2 | Club logo upload states | Upload a PNG (approved) | Preview, then saved; error shown for a 10 MB file |
| SET-006 | S1 | Brand page has its own tab [e2e] | Public page → Brand page tab, as owner and as a member granted the Public page | Owner: the tab sits after Google Maps, opens /showcase/brand and survives a reload; the Page tab shows no brand form. Member: no tab, and a direct visit says only an owner can edit it |
| SET-007 | S1 | PlayStation zone is a console choice with presets [e2e] | Public page → Add PlayStation; pick PS3, PS4, PS5; then edit a zone with its own name and photo | Only PS3/PS4/PS5 are offered; new zones open with name, 2 controllers and picture filled, and these follow the choice; the club's own name and photo are never replaced |
| SET-010 | S1 | Only who may edit a public page can refresh it [qa 2026-12-12] | POST `/api/showcase/refresh` as a viewer without Showcase, as a member with it, and signed out | 403, 204, 401; a failed access check is 500, never a refresh. Fixed 2026-12-13; guarded by `src/app/api/showcase/refresh/route.test.ts` |
| SET-011 | S2 | The account badge shows the role in this club [qa 2026-12-12] | As an owner of club A and admin of club B, open Settings in each | The badge reads Owner in A and Admin in B. Fixed 2026-12-13; guarded by manual check (component) |
| SET-014 | S1 | Messages about failed pages are off until the owner turns them on | As an owner open Settings → Telegram before and after linking; turn "Tell me when a page fails" on, reload, unlink and link again | No switch before linking; then it is there and off; on survives the reload; after linking again it is off. Another owner's switch does not change |

## HIST — edit history

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| HIST-001 | S0 | A deleted or edited entry stays readable `[e2e]` | Delete or correct a `QA` entry (approved); open `/history` | The entry with its old values, who changed it and when; the history cannot be deleted through the API |
| HIST-002 | S0 | The history is owner-only | Sign in as an admin or viewer | No Edit history link; `/history` redirects; `entry_audit_logs` returns no rows |
| HIST-003 | S2 | Telegram and debt-total updates add no rows | Pay part of a debt; post an expense to Telegram | Only the payment's own entry changes, no history row for the debt or the message id |
| HIST-004 | S2 | The history month follows the club and the business month [qa 2026-12-12] | Pick last month on Edit history, then switch the club | The new club opens on its business month; an untouched page rolls into a new month by itself. Fixed 2026-12-13; guarded by manual check (component) |

## I18N — languages and formats

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| I18N-001 | S1 | No missing keys in any language | Switch EN → RU → UZ on every page | No raw `page.key` ids, no English fallback in RU/UZ |
| I18N-002 | S1 | Money and dates follow the language | Compare a date and a total in each language | `1 000 000` grouping; localized month names |
| I18N-003 | S1 | Language switch keeps state [e2e] | Switch language on Reports with a range selected | Range and page kept; no reload |
| I18N-004 | S2 | Long RU/UZ strings fit | Check nav, buttons and table headers in RU at 375 px | No clipped or overlapping text |
| I18N-005 | S2 | Uzbek copy has no English left [qa 2026-12-12] | In uz, open Showcase's PlayStation zone name and Reports' "Where the money is" | The placeholder is Uzbek and the Game Club line reads "O'yin klubi". Fixed 2026-12-13; guarded by manual check (copy) |

## UI — themes, widths, console

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| UI-001 | S0 | Phone width usable [e2e] | 375 px on every page | No horizontal scroll; tables scroll inside their card; controls reachable |
| UI-002 | S1 | Dark theme readable | Toggle dark on every page | No white-on-white; charts and tooltips themed |
| UI-003 | S1 | No console errors or hydration warnings | `read_console_messages` after each page load | Empty of errors and React warnings |
| UI-004 | S1 | Tablet and desktop widths | 768, 1280, 1920 px | Grids reflow; no stretched empty cards |
| UI-005 | S2 | Skeletons do not flash | Fast network reload | No visible flash shorter than a frame |
| UI-006 | S2 | Pickers know the club's today [qa 2026-12-12] | Before the business-day start hour, open any date or month picker | The ring, the Today / This month presets and an empty picker's month are the business date, not the device's. Fixed 2026-12-13; guarded by manual check (SHELL-R60 gap) |

## NET — network behaviour

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| NET-001 | S1 | First load request count | `read_network_requests` on Dashboard | One bootstrap RPC or a small fixed set; no per-card queries |
| NET-002 | S1 | No N+1 | Open Products and Debts | Request count independent of row count |
| NET-003 | S1 | No failed requests | Every page | No 4xx or 5xx |
| NET-004 | S1 | Slow responses noted | Every page | Nothing over 1 s except documented heavy reports |
| NET-005 | S2 | Payload size | Largest response per page | No column the page does not render |

## TG — Telegram report

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| TG-001 | S0 | Report figures equal the dashboard | Read the last delivered report in the club's group | Every figure equals the dashboard for that date |
| TG-002 | S0 | Cron endpoints refuse without the secret | `curl -i` the cron route without a header | 401, no report sent |
| TG-003 | S1 | Retry routes do not resend a delivered report | Read `sendDailyFinanceReport.ts` delivery tracking | A delivered date is skipped by retry 1 and 2 |
| TG-004 | S1 | Expense and salary posts render amounts formatted | Read a recent post | `1 000 000` grouping, category and note present |
| TG-005 | S2 | Report language follows the club | Club language UZ | Report in Uzbek |
| TG-006 | S2 | A salary notice dates "from" by the business date [qa 2026-12-12] | Before the business-day start hour, change a salary rate | The notice says "С <business date>", not the calendar date. Fixed 2026-12-13; guarded by `src/app/api/salaries/route.test.ts` |
| TG-007 | S2 | Instant notices write UZS like the daily report [qa 2026-12-12] | Save an expense, a collection and an exchange in a test club | Amounts read "1 200 000 UZS" (dollars as $), the words stay Russian. Fixed 2026-12-13; guarded by `src/lib/telegram/*Notification.test.ts`, `src/lib/telegram/ownerBot/texts.test.ts` |
| TG-008 | S1 | The owner hears once a day that a page failed | On a test club with the switch on (SET-014), make a page fail twice and another page once, as an admin; then with the switch off (approved: it writes to the owner's private chat) | One private message per page (two when a part of it failed first and then all of it) from the payments bot with the page's Russian name, all of it or a part, the club, the admin's name and role, the browser and Tashkent time; no amount and no error text; nothing in any group; nothing with the switch off |

## XAPP — cross-page consistency

| ID | Sev | Case | Check | Expect |
|---|---|---|---|---|
| XAPP-001 | S0 | After a money action, every surface agrees [e2e] | After INC-001, EXP-001, SAL-001 and OWN-001: Dashboard, Money details, Daily report, Monthly report, Financial analysis, Balance | Identical totals everywhere for the same range |
| XAPP-002 | S0 | Accounting profit never equals cash left when withdrawals exist | Any club with a withdrawal | The two figures differ by the withdrawals |
| XAPP-003 | S1 | Range and club selection persist across pages | Set a range, navigate | Same range on the next page |
| XAPP-004 | S2 | Number formatting identical across pages | Same amount on three pages | Same grouping and unit |
