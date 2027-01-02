# Database and authorization guide

Read this before changing Supabase queries, RPCs, RLS, membership behavior, or
migrations.

## Current application tables

| Table | Purpose | Important behavior |
|---|---|---|
| `profiles` | Global user identity/profile | Global role is not a substitute for club membership. |
| `clubs` | Club configuration | Holds business-day start, enabled payment methods, `logo_url` (107, http(s) only; uploads go to the `showcase` bucket) and `stock_entry_mode` (223: `sold`, `closing` or null = not chosen, how staff record the bar; null falls back to the name rule, "pixel" in the name = `sold`; read by `save_closing_stock_counts` and `usesSoldQuantityEntry`) and `qr_income_from` (243: the business date Daily Cash has the QR field from; null = off; set by maintenance only: the triggers `guard_qr_income_from_insert`/`_update` refuse it to every signed-in user with 42501, hint `qr_income_from_maintenance`; logged by the clubs' `record_activity_audit`) and `terminal_reports_from` (265: the business date from which Terminal comes from approved report photos; null = off, as for a new club; 267 set it for Square and Algoritm; guarded and logged the same way, hint `terminal_reports_from_maintenance`). |
| `club_memberships` | Per-club role/access | Holds role and optional `feature_access`. |
| `products` | Catalog/live balance | Soft deletion preserves ledger history. `name` is the main name; `name_uz`, `name_ru`, `name_en` (235) are optional and only the owner sets them (column grant plus trigger `enforce_product_language_names_owner`). `purchase_deleted_at` (224): set only by `delete_stock_purchase` when a delete does not restore its own `cost_before`; purchases recorded before it are not restored from their snapshot again. |
| `stock_purchases` | Inventory purchase ledger | Write through inventory RPCs. `payment_method` is cash for every new purchase (276, trigger `a_bar_money_only`, hint `bar_money_only`): bar money is cash and only it buys bar items. `paid_from_collected` (203): paid in cash from collected bar money instead of the bar till; fixed once saved, needs the `collection` feature or owner, checked against collected bar money (`stock_purchases_collected_guard`, `stock_purchases_never_negative`); any other purchase is checked against the bar till (255). `cost_before`/`stock_before` (224): the product's cost and stock just before the purchase was averaged in, filled on insert, null for older rows; `delete_stock_purchase` restores `cost_before` when deleting the latest purchase and no purchase of the product was deleted without restoring its own since (`products.purchase_deleted_at`). |
| `daily_stock_counts` | Daily bar/accounting snapshots | Save through closing RPC. `writeoff_cost` (141) is the write-off at cost; `charge_credit` (228, `numeric not null default 0`, checked `0 <= charge_credit <= writeoff_cost`) is what live shortage charges to staff brought back of it, and `bar_cost`/`bar_profit` are stored net of it, so readers never subtract it again. |
| `product_recipe_items`, `daily_recipe_usage` | Tech cards (263): what one unit of a made-to-order product takes of each ingredient, and the amounts a saved day was worked out with. Whole and positive. Read like `products` and like `daily_stock_counts`; no direct writes: `set_product_recipe` and `save_closing_stock_counts` only. `products.is_ingredient` and `products.unit` (`pcs`, `g`, `ml`) are set on insert and fixed; `daily_stock_counts.recipe_used_quantity` is what the day's sales used of an ingredient. |
| `daily_cash_entries` | Game-club collections | Owners/admins write under time/role rules. `daily_cash_entries_amounts_check` (221): the four incomes are >= 0 and the comment at most 300 characters; added NOT VALID and validated only when no old row breaks it. An all-zero entry is allowed everywhere: it closes a day with no Game Club income (TG-R56). QR payments (243): `qr_income`, `qr_kind` (`auto`, `manual`, null = no QR field that day) and what an automatic amount was made of (`qr_counted_from`, `qr_counted_until`, `qr_services`). The trigger `set_qr_income` decides the kind at the first save, and when the entry's club or date changes (245: a typed amount is refused on a date the app counts; `auto`: `qr_payments_known(club, date)`, the club has a payment group whose bot is known and every such group's `linked_at` is at or before the day's start, `payment_day_start`; CASH-R71), counts an automatic amount (`qr_payment_range`, `qr_payment_totals`, under the payment days' lock of the club, 3 s at most) and refuses with a hint what nobody may send: `qr_income_set_by_app`, `qr_income_automatic`, `qr_income_off` (42501), `qr_income_required` (23502), `qr_page_outdated` (23505: a member's first save of a counted day that does not name `qr_kind` 'auto', which says only that its page showed the field, 248). Terminal from reports (265): `terminal_kind` is `report` (the sum of the day's approved photos), `missing` (none was approved; `terminal_income` is 0), `maintenance` (written without a signed-in user, kept through every approval) or null (typed). The trigger `set_terminal_income` decides it at the first save and when the entry's club or date changes, and takes the amount again at every save of such a day; nobody signed in types it, the owner included. It refuses with a hint: `terminal_from_reports`, `terminal_kind_set_by_app`, `terminal_reports_off` (42501), `terminal_page_outdated` (23505: a member's first save that does not name `terminal_kind` 'report') and `day_collected` (55000, but for the fill of a day closed without a report, 275). |
| `expenses` | Current expense ledger | Includes `payment_source` and payment method; a `bar` expense but a salary or shortage is paid in cash, and `hotdog` never from `game_club` money, unless the reserve or its dollars pay (276, trigger `a_bar_money_only`, hint `bar_money_only`); `playstation` (114) and `usd` (124) are allowed only on `game_club` expenses. A `usd` expense is paid from the owner reserve's USD account (143) and also stores `usd_amount` and `usd_rate`, and `amount` = round(usd_amount × usd_rate). Since 184 `usd_rate` is the **cost per dollar**, not a typed rate: for a signed-in user the BEFORE INSERT trigger `expenses_at_dollar_cost` (`price_dollar_expense`) sets it to `dollar_cost_rate(club)` (the reserve's `'usd'` bucket over the dollars held, 2 decimals) and recomputes `amount`, whatever the client sent; service-role writes keep their values. With no dollars held the balance trigger refuses it as before; with no positive cost it is refused (`dollar_cost_unknown`). `dollar_cost_rate` is internal (revoked from client roles). |
| `new_debts` | Debt principal ledger | Append-only to application users. |
| `debt_payments` | Debt collection ledger | Append-only; trigger updates parent. |
| `owner_withdrawals` | Monthly/source withdrawals; Game Club rows may name a `payment_method` (066). 218: `paid_from_collected` + `taken_on` (from collected money, lowers it on that day) and `source = 'reserve'` (from the reserve's sums, no month, `taken_on` = the day; `owner_withdrawals_pool_check`) | Insert through `withdraw_owner_money_for_month`, `withdraw_owner_game_club_money_by_method`, `withdraw_owner_money_from_collected` or `withdraw_owner_money_from_reserve` (218). Rows are never updated. `request_id` (222): set only by the request-id overloads (trigger `trg_owner_withdrawal_request_id` copies the transaction-local `app.owner_withdrawal_request`, else null); unique per (club, request, source, method), since one "All" request stores several rows. |
| `owner_profit_carryovers` | Unwithdrawn profit moved from `from_month` to the next month (071) | Select only; write through `carry_owner_profit_to_next_month` and `delete_owner_profit_carryover`. Bar rows into 2026-12-01 are also what the bar till opens with (234), so undoing one is refused once the till has used its cash. |
| `promotions` | Owner-managed bonus rules (078) | Owner writes; members with inventory/stock/report access read. |
| `expense_presets` | Per-club planned (recurring) expenses with a monthly amount (091) | Owner inserts/updates, archived never deleted; expense readers read. `expenses.preset_id` links a payment; a trigger requires a live preset of the same club, category and `payment_source`. Once linked, a preset's category and source cannot change (093). An optional `payment_method` (094) is only preselected in the expense form. |
| `money_exchanges` | Game Club money moved between payment methods or into/out of US dollars (092) | Select only; write through `record_money_exchange` (expenses feature, idempotent id) and `delete_money_exchange` (owner). |
| `daily_cash_collections` | Business dates a collector ticked as collected (096) | Select only; write through `mark_daily_cash_collected` (`collection` feature) and owner-only `unmark_daily_cash_collected`. A ticked date is closed (097): `lock_collected_day` triggers refuse every insert, update and delete dated on it in `daily_cash_entries`, `expenses`, `debt_payments` and `money_exchanges`, and new `new_debts`, for every role and RPC (SQLSTATE 55000, hint `day_collected`, `isDayCollectedError`). Updates that change only Telegram message columns pass. An expense paid from the reserve (`paid_from_reserve` or method `usd`) before and after the write is not locked (199): the reserve is not the day's money. Nor is one paid from collected money (`paid_from_collected`, Game Club or bar, salary payments included; 277): it left the till when it was collected (`expense_outside_day_till` says which rows these are). `expenses_never_negative` checks a collected-paid expense moved to a later month against that month (277). Removing the tick reopens the day. `daily_cash_entries` has its own lock function since 275, `prevent_collected_entry_changes`: 097's with one exception, `terminal_report_fills_closed_day`, an update that takes the entry from `terminal_kind` 'missing' to 'report' and changes nothing but `terminal_income` (not lower), `terminal_kind` and `updated_at`, with no signed-in user, while the transaction-local setting `app.terminal_report_closed_day` holds that entry's id. Only `terminal_report_approve_photo` sets it, for its one update, and switches it off, also on an error; `set_terminal_income` checks the finished row by the same function, and `set_qr_income` is passed over for it, so a QR amount that was not counted stays so. A date whose entry is 'missing' can be ticked since 275 (265 refused it with the hint `terminal_missing`); the trigger `refuse_closing_without_terminal` keeps its name and only its locks. For every club it waits up to 3 s for an edit of the day's entry that is under way; from the club's start date on, a day without an entry waits for a first save under way through the photos' lock, and that save looks again whether the day was closed. |
| `month_closes` | Months an owner declared final (278, `docs/plans/close-month.md`): one row per club and month (its first day), `closed_by`, `closed_at` | Members of the club select; written only by the owner-only `close_month` and `reopen_month`, both logged by `record_activity_audit`. From then on every insert, update and delete of a row dated in the month is refused for every role and RPC (55000, hint `month_closed`, the month in the detail; `isMonthClosedError`) in `daily_cash_entries`, `expenses` (every source), `new_debts`, `debt_payments`, `money_exchanges`, `cash_shortages`, `salary_entries`, `stock_purchases`, `daily_stock_counts`, `stock_shortage_charges` and its lines, and for approving or withdrawing a `terminal_report_photos` row, by the triggers `a0_month_open` (first, before the day lock) and `zz_month_open` (the finished row of `daily_cash_entries`, `stock_purchases`, `daily_stock_counts`). Let through: Telegram ids, `updated_at`, a debt's paid and remaining totals, a link cleared because its promotion or shortage was deleted (`on delete set null`, nothing else of the row changed), and everything that only moves money (day closes, collections, the reserve, withdrawals, carryovers). `assert_month_open` holds the club's `month_close:` lock shared and a close takes it alone, so it must stay volatile. A new ledger that changes a month's result needs the trigger too. A maintenance fix of a closed month reopens it first (delete its `month_closes` row) and closes it again. |
| `club_showcases`, `showcase_games`, `showcase_pc_zones` | Public club page at `/club/<slug>`: settings, games and computer zones (098); editable with the `showcase` feature since 103; `sort_order` sets the club's place on the brand page (105); zones have a `kind` of `pc` or `playstation` (104, consoles in `pc_count`, plus `console`/`controllers`), and pages an optional email and YouTube link (104); zone names per language in `showcase_pc_zones.translations` (106); zones gained monitor size/Hz and mouse, keyboard, headset, chair and storage fields (100; `storage` left the anonymous payload in 117, the column stays for old rows); headline and tagline per language in `translations` (101); phone, email, opening hours and YouTube for the footer (104); `amenities` (keys from a fixed list), `gallery` (up to 12 photo links) and `google_maps_url`, plus a branch name, landmark and address per language in `translations` (178) | Owners and members granted `showcase` (103; before that owner-only). Anonymous visitors read only published, presentation-safe fields through `get_public_showcase`; no finance table is reachable. Images go to the public `showcase` storage bucket under `<club_id>/`, writable by the same people. |
| `showcase_offers` | Packages and offers on public club pages, e.g. 2+1 or night packages (102) | Owners and `showcase` grantees (103); title/description per language in `translations`. Only active offers are published. Unrelated to the bar `promotions` table. |
| `showcase_brands` | One owner's public brand page at `/brand/<slug>` (099); tagline per language in `translations` (101); optional Telegram channel and group links (116) | Each user reads and deletes only their own row; inserts and updates also need `current_user_owns_any_club()` (117), so an unapproved sign-up cannot publish a page. `get_public_brand` lists the published showcases of active clubs where that user is an owner, so another owner's club can never be attached. A brand with no published club reads as not found on the public site. |
| Required notes (108) | `require_entry_note` | Insert trigger on `expenses` (except payroll), `money_exchanges`, `new_debts`, `debt_payments` and `owner_withdrawals`: the `comment` needs 5+ words (`entry_note_word_count`), else SQLSTATE 23514 with hint `note_required`. Existing rows are untouched. |
| Terminal is the owner's to spend (262) | `guard_terminal_spending` | Trigger `a_terminal_owner_only` on `expenses` and `stock_purchases` (insert, or an update of `payment_method`) and `money_exchanges` (insert, on `from_method`): a signed-in user who is not an owner of the club cannot pay by Terminal or exchange out of it, SQLSTATE 42501 with hint `terminal_owner_only` (`isTerminalOwnerOnlyError`). Not checked: a write without a user, and an update that leaves the method as it was. |
| `money_collections` | Money a collector took out of the till (169): one row per method of one collect (`request_id`), date, whole positive amount, optional note; `own_day` (249) says it is that day's own money (a close, its recollect, an entry's one-tap collect) and not one by hand, set by the column's default from the transaction-local `app.collection_own_day`; rows created before 2026-12-26 12:52 UTC are unmarked and read as a day's own (250) | Read like `daily_cash_collections`; written only through `collect_money` and `collect_day_money` (`collection` feature or owner) and owner-only `delete_money_collection`. Triggers keep the till and collected money at zero or above on every day (`method_daily_balances`). `expenses.paid_from_collected` and `owner_reserve_entries.from_collected` (via `move_collected_to_reserve`) spend collected money instead of the till. Since 201 `payment_method` may also be `bar` (the bar's cash, its own line; bar expenses from collected are cash, bar deposits from collected carry `source = 'bar'`; since 203 `stock_purchases.paid_from_collected` also spends collected bar money). Audited (111). |
| `entry_audit_logs` | Edit and delete history of `daily_cash_entries`, `expenses`, `money_exchanges`, `stock_purchases`, `owner_withdrawals`, `owner_profit_carryovers`, `new_debts`, `debt_payments` and `daily_cash_collections` (111), plus the activity investors hear about (183): creations and settings changes of products, saved stock counts, promotions, team access, club settings, planned expenses, salary employees and payment methods, owner money, purchases, debts, shortage recoveries and collected money moved to the reserve | Written only by security-definer after-triggers. `record_entry_audit` (111, unchanged) keeps the old row (and new row for an update) of the money ledgers; updates touching only Telegram coordinates, `updated_at` or a debt's paid/remaining/status totals are skipped. `record_activity_audit(club column, row-id column, watched columns…)` (183) keeps inserts (`action = 'insert'`, `old_row` null), deletes, and updates that change a watched column, skipping changes another table's trigger makes (`pg_trigger_depth() > 1`). Both set `changed_by = auth.uid()` (null for service jobs) and `changed_on = club_business_date`. The before-insert `mark_audit_notice_pending` sets `notice_pending` for changes with no Telegram notice of their own (salary employee and payment-method rows are kept unmarked). Service-only RPCs serve `src/lib/telegram/activityDelivery.ts`: `claim_activity_notices(club, limit)` unmarks and returns the oldest rows younger than 3 days, `release_activity_notices(club, ids)` marks unsent claimed rows pending again, and `expire_activity_notices()` unmarks every club's rows older than 3 days (run by the daily report). Owners select (`current_user_member_clubs(['owner'])`); no role can insert, update or delete. The owner-only `/history` page leaves out inserts and the tables only 183 logs (`ACTIVITY_ONLY_TABLES` in `src/lib/supabase/entryHistory.ts`). Deleting a club drops its history. When a new ledger table is added, add the trigger to it in a new migration. |
| `cash_shortages` | Money missing from the till (135): date, side, method, amount, reason (`stolen`, `short_handover`, `unknown`), optional responsible salary employee, 5-word note | Owner-only read and write through `record_cash_shortage`, `recover_cash_shortage` and `delete_cash_shortage`. Each shortage writes one `shortage`-category expense (`expenses.cash_shortage_id`); the `expenses_cash_shortage_guard` trigger refuses editing or deleting it alone and any `shortage` expense without a shortage. Recovery is a salary fine with `salary_entries.cash_shortage_id`. Not limited by the method balance (125); a collected day (097) stays closed. Audited (111). |
| `stock_shortage_charges`, `stock_shortage_charge_lines` | Bar shortages charged to employees as a debt (215). A charge is one row per employee per save (`batch_id` = the request id): basis (`sale` or `cost` price), whole-UZS `amount` (that person's share), comment, and its `salary_entry_id`, a `salary_entries` row of kind `shortage_charge` with the same amount (no expense, no cash). Its lines name the `daily_stock_counts` row (`club_id`, `stock_date`, `product_id`, FK), the units it covers (three decimals; a row split between people is split by share, the largest share taking the rounding) and the saved count's `unit_price` with `amount` = units x price. | Owner-only select; no write grants; written only by `charge_stock_shortage`. Append-only (`protect_stock_shortage_charge_rows` refuses UPDATE and DELETE except the club's own cascade). A charge is live while its salary entry has `deleted_at` null: it is reversed by deleting that entry in Salaries (`delete_salary_record`, unchanged), which frees its units. The trigger `daily_stock_counts_charged_guard` refuses a stock edit that reduces, removes, moves or switches a shortage below its live charged units (hint `shortage_charged`); adding shortage units is allowed. Creation and reversal are logged in `entry_audit_logs` under `stock_shortage_charges` (not shown on /history, no activity notice). |
| `owner_reserve_entries` | Owner reserve (136): `deposit` takes profit out of a month into the reserve, `return` gives it back to a month | Read by `owner_profit` members; written only through `move_owner_profit_to_reserve`, `return_owner_reserve` and `delete_owner_reserve_entry` (owners). Migration 138 dropped the savings-goal table and function that 136 added. Game Club entries name a method, Bar none. `entry_date` (162) is the day the money moved, inside `period_month`; the RPCs take it as optional `p_date`, and a trigger fills the recorded day, kept in its month, when none is given. `expenses.paid_from_reserve` marks a purchase the reserve paid; the `expenses_reserve_guard` trigger makes it owner-only, never payroll, a shortage or dollars, capped by `owner_reserve_balance`, and fixes its amount, side and method. Since 155 the reserve pays as two accounts: the UZS account, a `paid_from_reserve` purchase capped by everything the reserve holds in sums (`owner_reserve_sums_held`, any side or method) and stored on the Game Club side in cash, which only says where the row lives; and the USD account, a `usd` expense capped by the dollars held (`expense_method_balance('usd')`) and priced at their cost (184). `paired_exchange_id` (170) marks the sums half of an exchange inside the reserve (buy dollars with its sums or sell its dollars for sums); it cascades with its exchange, and `delete_owner_reserve_entry` refuses it alone. Audited (111). |
| `telegram_report_deliveries` | Service-only delivery state | Never expose to browser roles. |
| `google_business_connections` | One club's Google Business Profile (Google Maps) connection (112): encrypted refresh token, chosen `accounts/*` and `locations/*`, `review_auto_reply` (152) | Service role only; no browser grants. `/api/google-business` routes authorize with the user's client (`current_user_club_role` for connect/choose/disconnect, the `showcase` feature for posts and photos), then use the service client. See `docs/runbooks/google-business-profile.md`. |
| `google_review_replies` | Replies the daily cron posted to the club's Google reviews (152), one row per review resource name | Service role only. Written by `/api/cron/google-review-replies`; read and the auto-reply switch changed by `/api/google-business/reviews` after the same access checks. |
| `owner_telegram_links` | One app user's Telegram account for the payments bot's private chat and the owner money bot (190, `docs/plans/owner-money-bot.md`): `user_id` (pk), `telegram_user_id` (unique), optional `telegram_username`, `linked_at`, `notify_page_failures` (messages about failed pages, off by default; migration `page_failure_notices`) | A user selects and deletes (unlinks) only their own row, and updates only its `notify_page_failures`; no browser insert. Created only by the service-role `owner_bot_redeem_link_code`. |
| `owner_telegram_link_codes` | One-time link codes (190): 8 characters from `A-Z`/`2-9` without I and O, 15 minutes, `used_at` once redeemed | No browser access at all; `create_owner_telegram_link_code` returns a new one. |
| `owner_bot_link_throttle` | Wrong `/link` codes per Telegram account (191): `telegram_user_id` (pk), `window_started_at`, `failures` | Service role only, no browser access and no policies; written only by `owner_bot_redeem_link_code_limited`. |
| `owner_money_handovers` | What an owner told the bot happened to a day's money (190): club, `business_date`, `side` (`game_club` with a method, `bar` without), whole `amount`, `action` (`collected` Game Club only, `reserve`, `withdrawn`, `left` bar only), the `request_id` of the ledger row it made (unique per club), the Telegram chat and message, `created_by`, `undone_at`, and since 193 `group_id` (the marks of one "Всё забрал / Всё в резерв" confirmation share it; undone together) | The money lives in the existing ledgers; this only remembers which button made which row, for the message state and undo. Owners of the club select (`current_user_member_clubs(['owner'])`); only the service role writes, through `owner_bot_confirm` and `owner_bot_undo` (192) and `owner_bot_confirm_any` and `owner_bot_undo_any` (193), with `created_by` and the audit's `changed_by` the owner. Audited by `record_activity_audit` (inserts and `undone_at`); it has no notice builder, so nothing is announced, and `/history` leaves it out. |
| `owner_bot_pending_actions` | What an owner bot button stands for (192), so callback data carries only a row id: line rows (`action` null) per Telegram account, club, `business_date` and method, 7 days, unique while open; choice rows with `action` (`collected`/`reserve`), the whole `amount` fixed when chosen and the `request_id` the ledger rows will get, 1 hour, `used_at`/`handover_id` once saved | Service role only, no browser access and no policies; written only by the 192 wrappers, which delete this account's rows a day after they expire. |
| `owner_bot_steps` | What the 193 owner bot buttons and questions stand for, so callback data still carries only a row id: `day` rows (one per Telegram account, club and `business_date`, 7 days, renewed like 192's lines: the bar line's button and the "Всё…" buttons), `bar_choice` (bar `reserve` or `left`, whole `amount`, `request_id`, 1 hour), `all_choice` (`collected`/`reserve` with `items`, one method, amount and request id each, 1 hour) and `amount_prompt` (✏️ Другая сумма: side, method, action, the ForceReply `prompt_message_id` the owner's reply is matched by, the day message it was asked from, 1 hour); `used_at`/`handover_id` once saved | Service role only: RLS with a `service_role` policy, no browser grants. Written only by the 193 wrappers, which delete this account's rows a day after they expire. |
| `owner_bot_day_messages` | The owner bot's morning message (193): one row per club, `business_date` and Telegram account, claimed before sending (`claimed_at`) and completed with `sent_at`, `chat_id`, `message_id` | Service role only (a `service_role` policy, no browser grants). A claim is taken once and never again, so the report's retry runs never send twice; only a definite send failure removes an unsent claim (`owner_bot_release_day_message`). |
| `payment_groups` | The payments bot's Telegram groups (238, `docs/runbooks/payments-bot.md`): `telegram_chat_id` (pk), club, `source` (the label), `service_id` (the one bot that counts there) or the `awaited_word` its name must contain, `linked_by`, `linked_at` | Owners of the club select; only the service role writes, through `payments_bot_link_group` (`/start <club> <source>`; since 243 another club or source sets `linked_at` anew, the same link repeated keeps it), `payments_bot_save` (an awaited bot's first readable payment) and `payments_bot_migrate_group`. |
| `payment_services` | Bots seen in those groups (238): `service_id` (the bot's Telegram id, pk), latest `name` and lower-case `search_name`, `approved_at`/`approved_by` (first time it became a group's source), `notice_due` (the admin is still to be told; `payment_groups` has one too, for an awaited bot that was found) | Service role only, no browser access and no policies. Whether a bot counts in a group is `payment_groups.service_id`, not `approved_at`. |
| `monitored_payments` | Online payments those bots announced (238), income only through a day's `qr_income` (243), otherwise for checking only: service, `payment_id`, amount, `paid_at`, optional `service_number`, club and `source` (both null while held), chat and message ids; unique per service and payment id; `imported_at` for one saved from an old export (241), null otherwise | Owners select their club's rows; written only through the `payments_bot_*` functions (`payments_bot_import`, 241, only adds rows). `get_online_payment_totals` (241, service role) sums a club's rows over any ranges as one JSON value. `keep_monitored_row` lets a row get its club and source once and nothing else (a held row's chat id follows a moved group). No customer data. |
| `payment_message_flags` | The other messages of payment bots (238; what any other bot writes is not stored): `reason` (`unparsed`, `not_successful`, `payment_conflict`, or `too_many`: the one flag of an unlinked group that reached its 1000 messages), the facts that were read and the masked `shape`; unique per message and edit | Like `monitored_payments`. `get_held_online_payments` (service role) totals the held payments. |
| `payment_day_counts` | Counts of a day's online payments (239): club, `date`, `counted_from`, `counted_until`, the totals per service, who, when, and `saved_at` once an entry was saved with it (at most one saved per club and date). `daily_cash_entries.payment_count_id` (nullable, no foreign key) names the count a save used | Owners select. Added by `record_payment_day_count` (service role) and made final by the `use_payment_day_count` triggers on `daily_cash_entries`, which run only for a save that names a count, a change of the entry's date or club, and a delete. Making a count and saving with one take one advisory lock per club (other saves, deletes and moves take none) and check that the count begins at the end of the date before (`payment_day_end`: a saved count, else the entry's `created_at` when it is a believable close, else the cutoff), ends at most 12 hours after its own cutoff, exactly where the next date's saved count began, and shares no moment with another date's (`payment_day_count_fits`). A save that changes `terminal_income` without a count sets `payment_count_id` to null (`forget_payment_count`); the saved count still ends the day. A count that is not the entry's to use refuses the save with hint `payment_count_invalid`. |
| `payment_day_messages` | Outbox of the club group's messages about a day's online payments, what the group was told and the time it covers (`counted_from`, `counted_until`) (240) | Service role only: rows come from the `queue_payment_day_message` triggers, which never fail the write they follow; claimed, settled, released, expired and asked for (`queue_late_payment_day`) through functions. |
| `payments_bot_group_replies` | How often the payments bot answered `/payments` in a Telegram group (242): one row per group with at most 6 answers of the last minute, a four-digit mark of each question, no person or text | No role reads or writes it; only `payments_bot_claim_group_reply` (service role), true when the bot may answer now. |
| `agent_gateway` | One row (253): the hash of the secret the MCP server sends with an outside agent's database requests. No role reads or writes it; `register_agent_gateway` (service role) sets it and `agent_gateway_accepts` compares. See "Outside agents' tokens" below. |
| `terminal_report_photos` | Photos of card terminal reports sent to a club's own group with `/terminal` (`docs/runbooks/payments-bot.md`), for checking only before the club's `terminal_reports_from` (265): club, chat and message ids (unique together, so a message is read once), sender, `business_date`, `status` (`read` waits for a person, `unsure` with its `unsure_reason`, `approved`, `denied`), `card_amount` (null only when unsure), `model`, the bot's reply and who decided when. The picture is not stored | Owners of the club select; only the service role inserts and updates, nobody deletes. Approved only through `terminal_report_approve_photo` (service role): under a lock per club it checks that no other approved photo of the club, not taken back, counts one of its reports: the same report and terminal number, or (272) the same closing read with its date, to the second, or to the minute under the same report number. It answers `unknown`, `already_decided`, `already_counted`, `needs_reread` (a report was left out of its amount, `counted` false, for a photo taken back since), `day_collected` (nothing changed; since 275 only for a closed day that has a report) or `approved`; from the club's `terminal_reports_from` on, `approved_filled` (the saved day has the amount now), `approved_filled_closed` (275: the same of a day closed without a report; the amount is not collected), `approved_waiting` (its first save takes it) or `approved_kept` (typed or maintenance amount). Taken back only through `terminal_report_withdraw_photo` (service role, 265; it checks no person, anyone in the group may): `withdrawn_at` and `withdrawn_by_*` are set, the status stays `approved`, and the saved day is counted again. It answers `unknown`, `not_approved`, `day_collected`, `money_spent` (nothing changed), `withdrawn` or `withdrawn_changed`; with `_others` (`withdrawn_others`, `withdrawn_others_changed`) when approved photos of the same date that had left a report to it were taken back with it. |
| `terminal_report_readings` | One row per report read from such a photo: terminal and report number, `kind`, times as on the screen, the seven figures, its `card_amount`, and `counted`, whether the photo's amount has it (false for a report an approved photo had already and on every unsure photo; only closed reports are counted, `shift_open` otherwise) | Owners of the club select; only the service role inserts, nobody updates or deletes. |
| `agent_purchase_access` | One row (259): this person lets this connected AI app (`client_id`) record bar purchases, since `allowed_at`. A person reads their own rows; only `set_agent_purchase_access` and `end_agent_access` write. A row counts only with a live consent in Supabase Auth no newer than it (`agent_may_record_purchases`). |
| `client_errors` | Errors in the admin app's browsers (270, 271, SHELL-R64): `source` (`page`, `chart`), `page` (path, ids masked), `name`, `digest`, `chunk`, `frames` (our script files with line and column), `browser`; since 271 also `section` (the part of the page that failed; null for the whole page or a part with no name of its own), `reason` (a fixed code for a browser's own message) and `outside` (stack places not in our files: kind, host, function name; empty together with `frames` means no readable stack, null a row of `record_client_error`). No message, person, club or amount | No policies and no browser access; written only by `record_browser_error` and `record_client_error`, read in the SQL editor (`select * from client_errors order by created_at desc`). Not club-owned: it has no club on purpose. |
| `page_failure_notices` | Which club's owners were told of which failed page on which business date (migration `page_failure_notices`, SHELL-R69): `club_id`, `page` (path, ids masked), `part` (the rest of it worked), `business_date`, `created_at`. No person, browser or error | No policies and no browser access; written only by `claim_page_failure_notice` and `release_page_failure_notice`, readable by the service role. Kept 30 days. |

Retired read-only ledgers: `income_transactions`, `expense_transactions`, and
`cash_movements`. `balances` is legacy and no longer seeded; the monthly average
income snapshot (042/043) was retired by migration 081.

## Authorization model

Authorization has three layers:

1. Authenticated Supabase user.
2. Membership and role for the specific `club_id`.
3. Optional per-membership feature access.

`src/lib/permissions.ts` controls navigation and client access behavior.
Migration 033 applies corresponding RLS policies to reads and writes. UI checks
improve UX; RLS and database constraints remain authoritative.

Migration 054 keeps the same read feature unions but obtains permitted club IDs
through `current_user_readable_clubs(text[])` once per statement. It delegates
to the existing membership feature helper and never accepts a caller-supplied
user ID. Keep the policy subquery uncorrelated: passing each ledger row's club
into a permission function repeats membership work across history scans.
Stock insert/update/delete policies retained 033's predicates as separate
operations; migration 086 dropped them, so closing stock is written only by
`save_closing_stock_counts`.
`ledgerReadPermissions.test.ts` executes the original and new policies in local
PostgreSQL and compares read/write results, cross-club denial, and the query plan.

Owner-only behavior includes team management and destructive/sensitive finance
operations. At least one owner must remain in a club.

Migration 074 makes team access club-scoped, because unrelated owners share one
database. Owning one club grants nothing in another: membership inserts,
updates and deletes require `current_user_club_role(club_id) = 'owner'`, and an
insert may only add an open access request (no memberships, not rejected) or
someone who already shares a club with the caller. Profiles are readable as
self, by club-mates, or (for owners) as open requests. Browser roles have no
`UPDATE` on `profiles` since 086; rejections use `reject_access_request` or
the service-role `/api/team/reject`. A membership's `club_id`/`user_id` cannot be
changed. `current_user_is_global_owner()` remains only for
`create_club_with_owner`. `reject_access_request` locks the profile, re-checks
that it is still an open request and marks it rejected; `/api/team/reject`
deletes the auth user only after it returns `rejected`. Open requests are still
visible to every club owner until requests are targeted at a club.
`clubScopedTeamAccess.test.ts` runs 014/031/072/074 in local PostgreSQL.

## Outside agents' tokens (migrations 253, 254, 258, 259)

An AI app connected to the MCP server (`docs/modules/mcp.md`) holds an access
token of the member with a `client_id` claim. PostgREST runs
`public.restrict_agent_tokens()` before every REST request of the app
(`pgrst.db_pre_request` of the role `authenticator`): for such a token it makes
the transaction read-only and refuses it (42501) without the MCP server's
secret; every other request pays one settings lookup. Since 258 one request of an
agent is not made read-only: a POST whose whole `request.path` is
`record_stock_purchases` (four exact spellings). Only one pre-request
function can exist: extend this one in a new migration, keep it fast, and keep
its `execute` grants for `anon`, `authenticated` and `service_role`, or every
request of a role without it fails. Storage and Realtime do not go through
PostgREST: `storage.objects` has restrictive policies on `is_agent_token()`, and
a table published to Realtime would need one. The test databases run the guard
too (`e2e/fake-supabase.mjs`). Rollback: `docs/runbooks/mcp-server.md`.

Migration 254 ends an agent's connection with the person's access. It writes in
Supabase Auth's own tables (`auth.sessions` with an `oauth_client_id`,
`auth.oauth_consents`, `auth.oauth_authorizations`) through `end_agent_access`,
which no API role may run: a trigger on `club_memberships` calls it when the
person's last club with the assistant is gone, and `disconnect_my_agents()` (for
`authenticated`) when they sign out. The trigger turns any failure into a
warning, so it never blocks a membership change. Since 259 both also delete the
person's `agent_purchase_access` rows, also when Auth fails, which for
`disconnect_my_agents()` too is then a warning. The trigger's rule for who has the
assistant is `canAccessFeature`'s; change the two together.

## Client selection

- Browser: `src/lib/supabase/client.ts`; respects the user's RLS.
- Authenticated server: `src/lib/supabase/server.ts`; validate using
  `auth.getUser()`. An outside agent's token counts as signed out here.
- An outside agent: `src/lib/supabase/agent.ts`, only in the MCP server; reads
  as the member and can write only a bar delivery (`record_stock_purchases`).
- Service role: `src/lib/supabase/service.ts`; trusted server-only tasks. Because
  it bypasses RLS, explicitly scope every query and validate external inputs.

## Application RPCs

| RPC | Purpose |
|---|---|
| `create_club_with_owner` | Atomically create a club and its owner membership. |
| `record_stock_purchase` | Insert purchase and update stock/cost safely; the `p_request_id` overload (119) records a retried submit once and (120) adds to the open day's saved closing; the 203 overload adds `p_paid_from_collected boolean` (no default) to pay in cash from collected bar money, and the 120 signature now calls it with `false`. Since 220 every signature also needs the `stock_purchase` feature (owners always have it; a non-member never). |
| `record_stock_purchases` | A whole bar delivery (258): 1 to 40 lines, each through `record_stock_purchase`'s 10-argument overload, all or nothing, once per request id (the row ids come from it and the line's position; another list under the same id is `23505`). Since 259 it first refuses an agent whose person has not turned recording on for it (42501, hint `AGENT_PURCHASES_OFF`). The error of a refused line keeps its code and hint and has `{"line": n}` in its detail. The MCP server's only write. Its helper `prepare_stock_purchases` takes the club's stock lock (the one `save_closing_stock_counts` and `record_stock_write_off` take first), then the products by id, and tells which of the ids exist. Lock order for every stock write: stock lock, products, then the balance lock (146). |
| `set_agent_purchase_access` / `agent_may_record_purchases` | The switch of Settings → Connected apps (259): the signed-in person, never an agent, lets one of their connected apps record bar purchases or not; and whether the current request may (true for any request without an agent's token). |
| `delete_stock_purchase` | Remove a purchase and repair inventory safely, including the open day's saved closing (120). Needs the `stock_purchase` feature (220). |
| `save_closing_stock_counts` | Save/validate daily counts and historical chain. |
| `set_product_recipe` | Replace a made-to-order product's tech card (263): owner only, `[{ingredient_id, quantity}]`, an empty list clears it. Takes the club's stock lock. |
| `record_stock_write_off` | One product's write-off or correction for a day (188): applies it to the saved count (keeping its sold quantity) and saves that row through `save_closing_stock_counts`. |
| `record_stock_count` | How many units of a product were counted on a day (269), against the stock the screen showed (the day's own shortage or correction included). Adds the difference to the saved adjustment, saves the total through `record_stock_write_off`, and refuses (`stock_changed_since_count`) unless closing stock then equals the count, so a screen that was out of date never saves. A match writes nothing but a changed note of what is recorded. Refuses a row with an expired or free-text adjustment (`count_has_write_off`). `p_sheet` saves a day that has no counts yet whole, through `save_closing_stock_counts`, with the count in it. |
| `record_stock_count_with_sales` | The same count on the open business day together with what the product sold that day up to it (274): `p_sold` is the day's whole number, `p_sold_shown` the saved one on screen. Takes the adjustment from `record_stock_count`'s rules with the sales not saved yet off the stock, and saves sales, adjustment and closing stock in one save through `save_closing_stock_counts`. Refuses (`stock_changed_since_count`) unless the stock and the saved sold number were the ones on screen, fewer sold than saved, and any other day (22023). |
| `record_browser_error` | `record_client_error` with `section`, `reason` and `outside` (271), what the app calls: the same rules, one daily cap for both; the shapes and lists are those of `src/lib/clientErrors.ts`. |
| `record_client_error` | Records one browser error in `client_errors` (270), for any signed-in user: refuses a value not of the expected shape (22023), drops it quietly after 200 in 24 hours for the whole app, and deletes rows older than 90 days. Kept for tabs still open on the code before 271. |
| `withdraw_owner_money_for_month` | Atomically withdraw a custom amount for one month/source, or allocate across both sources. |
| `take_all_owner_money_for_month` | Atomically take one month/source remainder. |
| `withdraw_owner_money_from_collected` / `withdraw_owner_money_from_reserve` | Owner withdrawal from collected money (a month's withdrawal that also lowers collected money on `p_date`, `COLLECTED_INSUFFICIENT`) or from the reserve's sums (no month, `reserve_insufficient`), migration 218. Owner only. |
| Withdrawal request-id overloads | Migration 222: each of `withdraw_owner_money_for_month`, `withdraw_owner_game_club_money_by_method`, `withdraw_owner_money_all_by_method`, `withdraw_owner_money_from_collected` and `withdraw_owner_money_from_reserve` has an overload with a required trailing `p_request_id uuid` returning `boolean` (true stored, false a repeat of the same withdrawal, which stores nothing); an id stored for a different withdrawal raises hint `withdrawal_request_reused`. Owner only. They take the request's advisory lock, then call the older overload (unchanged, still granted) with the id set. Owner Profit calls them through `recordOwnerWithdrawal` and falls back to the older ones without 222. |
| `get_dashboard_snapshot` | Efficient dashboard payload. |
| `get_dashboard_bootstrap` | Authenticated profile, memberships, and club configuration in one payload, since 243 with each club's `qr_income_from` and since 265 its `terminal_reports_from`. |
| `get_terminal_report_day` | What a save of a date would get as Terminal (265): `{on, amount, photos}`: whether the day's Terminal comes from reports (as its entry says, else by the club's start date), the sum of its approved photos (null when none) and how many they are. Members with `daily_cash`; the photos table itself is the owners' to read. |
| `qr_money_method` | The payment method whose money left includes QR payments, `terminal` (244). Read by the method balances, collections, owner money and `daily_cash_never_negative`; the app's `QR_MONEY_METHOD` must be the same. |
| `get_finance_report_snapshot` | Selective, date-bounded finance ledgers for report/detail screens. |
| `get_stock_opening_balances` | Latest closing plus receipts on intervening unclosed dates. |
| `get_latest_stock_closings` | Raw latest product closings for older clients. |
| Delivery ledger RPCs | Claim, begin dispatch, and complete Telegram delivery. |
| `reject_access_request` | Atomically reject an open access request (074). |
| `get_owner_profit_snapshot_with_methods` | 050 owner-profit payload plus each withdrawal's `payment_method` (076), with PlayStation expenses moved from the 050 card balances to PlayStation (114) and dollar expenses taken out of card (124). |
| `record_salary_entry_with_status` | `record_salary_entry` that also reports whether it inserted (077). |
| `record_salary_advance_with_status` | A salary advance (197): calls `record_salary_entry_with_status` unchanged with kind `payment` (same checks, linked expense and idempotency) while a transaction-local `app.salary_advance` setting names the request id; the BEFORE INSERT OR UPDATE trigger `salary_entries_mark_advance` sets `salary_entries.is_advance` only on that inserted payment and keeps the stored value on every update. A request id already used for a plain payment raises. |
| `record_employee_loan_with_status`, `record_employee_loan_repayment_with_status` | Employee loans (209). A loan is recorded like an advance: `record_salary_entry_with_status` unchanged with kind `payment` while a transaction-local `app.salary_loan` setting names the request id, and the trigger `salary_entries_mark_loan` sets `salary_entries.is_loan` only on that insert. A repayment is a `salary_entries` row of kind `loan_repayment` (no expense; `loan_repaid_from` is `salary` or `owner`), insertable only through its RPC, capped at `employee_loan_outstanding` (live loans and, since 215, live shortage charges, less live repayments) and, since 215, never dated before the employee's first live loan or shortage charge (trigger `salary_entries_repayment_after_debt`). The trigger `salary_entries_loan_delete_guard` refuses deleting a loan that would leave repayments above the loans left. |
| `charge_stock_shortage` / `get_stock_shortage_charges` | Bar shortages charged to employees (215). `charge_stock_shortage(club, request_id, basis, lines jsonb, shares jsonb, comment)`: owner only; takes the club's stock advisory lock (`hashtextextended(club_id::text, 0)`, as every stock save) first, then locks the stock rows (date, product order) and the employees; each line must be a shortage (`stock_shortage_units`: negative adjustment, reason `shortage`, hint `not_a_shortage`) with at most its uncharged units (`stock_shortage_charged_units`, hint `shortage_overcharged`); prices come from the saved rows; total = round(sum units x price), shares whole and at most the total (hint `shortage_shares_too_large`), each covering at least a thousandth of a unit (hint `shortage_share_too_small`; TS mirror `allocateShortageChargeUnits`); employees visible, joined and active today (hint `employee_not_active`). Writes per employee a `shortage_charge` salary entry dated on the latest write-off day (clipped to joining and today), its charge and its lines, in one transaction; a retried request id returns the first rows (`created` false) and a changed one is refused. The entry kind is insertable only through it (`salary_entries_shortage_charge_guard`), never edited, and its deletion is refused when it would leave repayments above what is owed (hint `loan_has_repayments`). `get_stock_shortage_charges(club, from, to)`: owner only; per (date, product) the live charged units, their value at price, the money charged (each charge's amount spread over its lines by value) and the charges with employee names. |
| Charge credit (228) | Bar shortages charged to staff lower bar cost (docs/plans/shortage-charge-bar-cost-credit.md). `validate_daily_stock_count_integrity()` (replaces 141's) works out `charge_credit = round(least(stock_shortage_charged_money(club, date, product), writeoff_cost), 2)` (0 with nothing written off), accepts an incoming `bar_cost` of the cost before the credit, the cost less the new credit, or (on UPDATE) the cost less `OLD.charge_credit`, refuses any other, and stores `bar_cost` net of the credit and `bar_profit = bar_income - bar_cost`; no save RPC changed (223, 188, 224 keep sending the cost before the credit). `stock_shortage_charged_money(club, date, product)`: the live charged money of one stock row (each live charge's amount spread over its lines by value). `resave_stock_row_charge_credit(club, date, product)` re-saves a row as it is. Triggers: the deferred constraint trigger `stock_shortage_charge_lines_credit` (after insert on `stock_shortage_charge_lines`, at commit) and `salary_entries_shortage_charge_credit` (after a `shortage_charge` entry is deleted, taking the club's stock advisory lock first) re-save the rows. `reject_archived_product_write()` (replaces 055's) lets through an update that changes only `charge_credit`, `bar_cost`, `bar_profit` and `updated_at`. `get_dashboard_snapshot` (180) and `get_finance_report_snapshot` (156) are replaced only to return `charge_credit` with their stock rows (same signatures and grants). Every function is security definer and revoked from public, anon and authenticated except the two snapshot reads. The migration backfilled every stock row a charge line points at. Tested on the replayed schema by `src/lib/supabase/shortageChargeCreditMigration.test.ts`. |
| `update_expense_date` | Owner moves an ordinary expense to another date, never after the club business date (095); payroll-linked expenses refuse. |
| `update_expense_category` | Owner moves an ordinary expense to another hand-chosen category, never `salary` (126); payroll-linked expenses refuse, and a preset-linked expense leaves its preset when its category changes. |
| `update_salary_payment_method` | Owner moves a salary payment to another enabled cash, terminal or card method (127); the salary entry and its payroll expense change together, and `protect_salary_expense` still refuses every other edit of a payroll expense. |
| `get_expense_method_balances` | What each payment method can still pay for an expense on a date (125): the month's money left for UZS methods, all dollars held, and the latest dollar rate (`usdRate`, for a sums price quoted in dollars), plus `usdCostRate` (184), what one dollar held cost, for the form's "counted as about" preview of a USD-account expense. |
| `exchange_owner_reserve` / `delete_owner_reserve_exchange` | Exchange inside the owner reserve (170, owners, idempotent by exchange id): buy dollars with the reserve's sums (a return to the month in one method, then an exchange into dollars) or sell its dollars for sums (an exchange out of dollars, then a deposit), written together and linked by `paired_exchange_id`. A buy is limited like a return, a sell by the dollars held; delete undoes both halves and refuses when the dollars bought or the sums received were already spent. |
| `get_entry_reserve_marks` | Which of the given one-tap reserve deposit ids (`entryReserveRequestId(entry, method)`) are stored as `deposit` rows of `owner_reserve_entries` for the club (196), so Reports' entry sheet keeps a moved method done after a reload. Security definer; any club member (an admin granted Move to reserve cannot read the table), refused when signed out or not a member (42501) and above 2000 ids (22023); answers ids only, no amounts. |
| `update_expense_payment_method` | Owner correction of an ordinary expense's payment method (090, PlayStation since 114); payroll expenses refuse, and nothing moves into or out of dollars (124). |
| `set_salary_record_telegram_message` | Save the club-group message that announced a salary entry or rate (090), so deletion removes it. |
| `collect_money` / `collect_day_money` / `delete_money_collection` / `move_collected_to_reserve` / `get_collection_balances` / `get_collected_money_moves` / `get_day_close_ledger` | Collected money (169): `collect_money` refuses anyone who is not a member of the club (251). take money out of the till, give it back (owner), move it into the reserve (owner), what the till and collected money can give on a day (`bar.collected_spendable`, 255: collected bar money less what the bar till is short by), and every collected-money move in a range for Reports. `get_bar_day_money` (205): one day's bar flows (sales, purchases, bar expenses, bar reserve net, pre-cutoff bar withdrawals, bar collections, counted) for the Collect form's Bar row and the close dialog, any club member. `collect_day_money` (249): `collect_money` with the same arguments, result, errors and rights, whose rows are marked `own_day`; it switches the setting off again before it returns or raises, and refuses a user of no club itself. `get_day_close_ledger` (249, 250): what a day's close may collect, any club member: per till line each day's own money, its collections, the own-day part of them (`collected_own`: `own_day`, or created before 2026-12-26 12:52 UTC, `COLLECTIONS_MARKED_FROM` in the app, since 250) and the balance (Game Club lines for the day's month, the bar from 2026-12-01), the bar profit carried into December 2026 (`carried`), the closed days and the request ids of the day's collections; read by `fetchDayCloseLedger`. `get_bar_till_breakdown` (217, 230, 234): the bar till's flows summed from 2026-12-01 through a day (the same flows, `carried_in` = the bar profit carried into December 2026, plus stock bought after the last counted day and that day, which the app no longer reads since 225) for Reports' bar till breakdown, any club member. `get_collection_balances`' `bar` (225) carries two tills: `till`, what a bar collection may take (205's cap, stock bought after the last counted day added back), and `shown_till` (`bar_till_shown_from`, executable by no API role), the bar till every surface shows, every stock purchase off on its own day. Bar money collected or paid from collected is never dated before 2026-12-01 (230's `*_bar_from_december` checks). 231 inserted the bar collections of December days closed before a close took them (`request_id` = md5 of `closed-day-bar:club:date`). |
| `mark_daily_cash_collected` / `unmark_daily_cash_collected` | Collector ticks a business date as collected; only an owner removes a tick (096). 137/139 made a tick deposit the day's Game Club money into the owner reserve; 148 removed that and every collection deposit, so a tick only closes the day. The app then collects the closed day's own Game Club money and bar cash with `collect_day_money`, one call each (`POST /api/collections`, REP-R77) and gives it back on reopen with `delete_money_collection` (REP-R76). |
| `close_month` / `reopen_month` | Owner closes a finished month of the club (`p_month` = its first day, before the current business month, else 22007 with hint `month_not_finished`) or reopens it (278). True when this call changed something; repeating one changes nothing. |
| `record_money_exchange` / `delete_money_exchange` | Record (idempotent) or owner-delete a money exchange (092). |
| `record_cash_shortage` / `recover_cash_shortage` / `delete_cash_shortage` | Owner records a shortage with its expense and an optional salary-fine recovery (idempotent id), adds more recovery later (never above what is still lost), or deletes it once its live recovery fines are deleted in Salaries (135). |
| `count_pending_access_requests` | Number of open access requests the caller can see (149), for the Team badge. Security invoker: the caller's RLS on `profiles` and `club_memberships` decides, as it did for the two table reads it replaces. |
| `get_bar_product_sales` | Each product's sold quantity, bar income, bar cost and counted days between two business dates (149), for the Products page. Security invoker, so the stock-count read policy applies. |
| `get_owner_money_bundle` | Everything Owner Profit opens with in one call (150): the `get_owner_profit_snapshot_with_methods` payload plus the club's carryovers, investment expenses, exchanges, dollar expenses, reserve entries and reserve purchases, each with the columns and order of the table reads it replaces. Security invoker, so RLS decides the rows and a non-member is refused by the snapshot. `fetchOwnerProfitLedgers` (`src/lib/repositories/ownerProfit.ts`) falls back to the separate reads when the call is missing or fails. |
| `get_public_showcase` | Anonymous read of one published club showcase by slug; null when unpublished or unknown (098, payload shared with `public_showcase_payload` since 099). Since 178 the payload also carries the latest Google rating and review count from `google_review_digests`, and nothing else from that table. |
| `get_public_brand` | Anonymous read of one published brand page with its owner's published clubs (099). |
| `create_owner_telegram_link_code` | An owner of any club (`current_user_owns_any_club`) gets a new one-time code for `/link <code>` in the payments bot or the owner bot, with its expiry (190); the caller's unused codes stop working. Settings → Telegram calls it. |
| `owner_bot_redeem_link_code` / `owner_bot_owner_clubs` | Service role only (190): link the Telegram account that sent a code to the code's user (answers `linked`, also for a repeated delivery, or `invalid`, `used`, `expired`, `not_owner`, `telegram_in_use`; a Telegram account linked to another user is refused, not moved), and list the active clubs the linked user owns. |
| `owner_bot_redeem_link_code_limited` | Service role only (191): `owner_bot_redeem_link_code` behind a limit of 5 wrong codes (`invalid`, `used`, `expired`) per Telegram account in a 15-minute window, answering `rate_limited` once it is reached. The webhooks of the owner bot and the payments bot call only this one. |
| `owner_bot_open_day` / `owner_bot_pending` / `owner_bot_choose` / `owner_bot_confirm` / `owner_bot_undo` | Service role only (192): the owner bot's money buttons. Each takes the presser's Telegram id, finds the linked user, refuses unless that user owns the (active) club (42501, hints `owner_bot_not_linked`, `owner_bot_not_owner`, `owner_bot_forbidden`), then sets `request.jwt.claim.sub`/`.role` and the `sub`/`role` of `request.jwt.claims` with `set_config(..., true)`, so `auth.uid()` is that owner for the rest of the transaction, and calls the existing RPCs unchanged: `get_collection_balances`; `collect_money`, and for the reserve `move_collected_to_reserve` with the collection's request id as the entry id, in one transaction; undo (10 minutes, the same owner) `delete_owner_reserve_entry` then `delete_money_collection`. `owner_bot_confirm` inserts the `owner_money_handovers` row (idempotent by `request_id`; a repeat answers `already_saved`) and `owner_bot_undo` sets `undone_at`. Every call answers the day (till per method, marks not undone, line ids). The helpers `owner_bot_act_as`, `owner_bot_day` and `owner_bot_pending_row` are executable by no API role. |
| `owner_bot_today` / `owner_bot_button` / `owner_bot_pick` / `owner_bot_ask_amount` / `owner_bot_prompt_sent` / `owner_bot_answer_amount` / `owner_bot_confirm_any` / `owner_bot_undo_any` | Service role only (193), the same rules as 192 (`owner_bot_act_as` on every call, no existing function replaced). `owner_bot_today` is `owner_bot_open_day` plus the day row and the marks of both sides with `group_id`; `owner_bot_button` reads any button row of the account (192 or 193), also an expired one, so ✖️ Нет and ⬅️ Назад redraw instead of refusing. `owner_bot_pick` makes a choice: a 192 line through `owner_bot_choose`; the bar (`reserve` capped at the day's bar sales and at `owner_profit_bucket_available` for bar and the business date's month, hint `owner_bot_bar_reserve_unavailable` when nothing is allowed; `left` the day's sales; `owner_bot_nothing_in_bar` without sales); or `all_collected`/`all_reserve` for every Game Club method with money in the till and no mark. `owner_bot_ask_amount`, `owner_bot_prompt_sent` and `owner_bot_answer_amount` are ✏️ Другая сумма: the answer (a whole sum above 0, at most what the default would be now; otherwise `invalid`/`too_large` and the question stays open) becomes a 192 choice or a bar choice. `owner_bot_confirm_any` confirms a 192 choice through `owner_bot_confirm`, a bar reserve through `move_owner_profit_to_reserve` (source `bar`, `p_date` the business date, entry id the choice's request id; "left" is only the mark), and an all choice as `collect_money` (and `move_collected_to_reserve`) per method in one transaction, all or nothing, one handover per method sharing `group_id`. `owner_bot_undo_any` undoes one Game Club mark through `owner_bot_undo`, a bar reserve through `delete_owner_reserve_entry`, a "left" mark by `undone_at` only, and a group as a whole. Helpers `owner_bot_day_extras`, `owner_bot_full_day`, `owner_bot_step_row`, `owner_bot_amount_limit`, `owner_bot_bar_sales`, `owner_bot_mark_lock` and `owner_bot_reserve_bucket_lock` are executable by no API role. A Game Club reserve confirmation (one method or "Всё…") takes `move_collected_to_reserve`'s bucket lock for the month first, before the mark locks and before `collect_money`'s method-balance lock, the order an undo takes them in. |
| `owner_bot_club_owner_telegram_ids` / `owner_bot_claim_day_message` / `owner_bot_finish_day_message` / `owner_bot_release_day_message` | Service role only (193): the morning message's recipients (the linked Telegram accounts of an active club's owners) and its once-only record in `owner_bot_day_messages`. |
| `page_failure_telegram_ids` / `claim_page_failure_notice` / `release_page_failure_notice` | Service role only (migration `page_failure_notices`): the linked owners of an active club who switched on messages about failed pages; true for the one call that sends a club's page on a business date, which also deletes rows older than 30 days; and giving that back when nobody got the message. |

PostgreSQL functions execute as `PUBLIC` unless restricted. Security-definer
functions must set a safe `search_path`, validate actor/club access, and have
explicit grants/revokes. Follow the patterns in the latest migrations.

Migration 149 lowers read load without touching ledger rows: a partial index
`idx_expenses_club_reserve_or_usd` matching the reserve/dollar predicate of 143
(replacing `expenses_paid_from_reserve`), `get_stock_opening_balances` probing
one index entry per product instead of scanning every stock count, the
`entry_audit_logs` and `cash_shortages` owner-read policies resolved once per
statement through `current_user_member_clubs`, an index for the
`daily_stock_counts.promotion_id` foreign key, and three unused indexes
dropped. `readLoadMigration.test.ts` replays the chain and compares the new
opening balances with the 057 definition on every date.

## Pagination and query rules

Supabase commonly caps responses at 1,000 rows. Use `fetchAllRows` for complete
period/history totals. Build each page of a paginated query with the same
filters and deterministic ordering.

Author names come from `fetchProfileNames` (`src/lib/supabase/profileNames.ts`),
which remembers names per client for ten minutes and asks only for ids it has
not seen. Do not add another `from('profiles').select('id,full_name')` lookup
after a ledger read.

A read-only RPC called from the browser must be listed in `READ_ONLY_RPCS`
(`src/lib/supabase/readCache.ts`). Any other RPC is treated as a write: it is
never cached and clears every cached read before and after it runs.

Always include `club_id` in browser and service-role queries for club-owned
tables, even when RLS would also filter it.

## Migration workflow

1. Inspect the latest migrations affecting the same objects; later migrations
   may deliberately replace early definitions.
2. Add a new SQL file with the next unique numeric prefix.
3. Make the final state safe for databases with all prior migrations applied.
4. Preserve data and ledger history; use an explicit audited repair when needed.
5. Restrict function execution and test important SQL text/behavior patterns.
6. Apply all committed migrations in order with `scripts/db-migrate.sh <db-url>`
   (`--dry-run` first). `supabase db push` does not read the top-level
   `migrations/` folder. See the README for unrecorded-history handling.
7. Coordinate database-first deployment when new application code requires a
   new function, column, constraint, or delivery ledger state.

Do not edit an old migration to fix a deployed database. Do not run only
`001_initial_schema.sql` when building a new environment.

## Compatibility fallbacks

Some membership selects retry without newer columns, and performance RPC reads
temporarily fall back to table queries. These handle application/database
deployment skew. Removal requires a deliberate cleanup after deployment state
is known, along with updates to fallback tests.

## Settings migration health

Owners can run the read-only Settings health check. It shows, per migration,
whether it is applied to the connected database, so SQL Editor installs (which
leave no CLI history) are verified too:

- `src/lib/supabase/migrationManifest.json` is generated from `migrations/` by
  `src/lib/supabase/migrationProbes.ts`. For each migration it lists schema
  objects (tables, columns, constraints, indexes, policies, triggers, enum
  values, functions) that only that migration creates and no later one drops,
  plus a body hash for a function the migration was the last to redefine.
- `085_migration_probe_results.sql` answers, for the selected club's owner,
  which of those objects exist. All present is **applied**, none is **not
  applied**, some is **partially applied**. A migration with nothing to probe
  (data, grants, or code a later migration replaced) is **applied** when the
  CLI history records it, **likely applied** when a later migration is applied,
  and otherwise **can't verify**.
- `052_migration_health.sql` still supplies the CLI history read and the exact
  050/051 function fingerprints (`get_owner_profit_snapshot` as 244 left it); it never invokes a withdrawal RPC or returns
  function bodies. `scripts/db-migrate.sh` writes that history.

When adding a migration, run `npm run migrations:manifest` and commit the
regenerated manifest; `migrationProbes.test.ts` fails while it is stale, and
`migrationHealthRpc.test.ts` requires every probe to pass on the full chain.
When replacing a checked 050/051 function in a future migration, add a new
migration updating the diagnostic fingerprints and their tests together.

For an existing withdrawal RPC that blocks manual execution of 051, use
`scripts/repair-051-custom-owner-withdrawals.sql` to apply its two definitions in
one transaction, then apply 052. The repair script preserves ledger rows and
does not update CLI migration history. Do not mark a version applied solely
because one function exists.

## Payroll (migration 059)

Migration 061 lets all club members view salaries. Owners retain editing access; other members require the explicit `salaries` feature grant from Team. RLS enforces member reads and every payroll mutation RPC checks editing access. Use
`save_salary_employee` for employee/rate changes and `record_salary_entry` for
payments, bonuses and fines. Pass a stable request UUID on entry retries.
The payment RPC atomically inserts the payroll entry and linked `expenses` row;
composite foreign keys prevent cross-club links. Linked salary expenses cannot
be changed/deleted, even through the ordinary expense endpoint. Report delivery
metadata can still be updated. Direct browser writes to payroll tables are denied.
Apply all pending migrations in order before using `/salaries`; the page reports
a load error rather than calculating misleading zero balances without its schema.

Future salary employees are supported by migration `060_future_salary_employees.sql`. They accrue nothing before joining. `change_salary_term` changes only salary or KPI under the employee lock, effective on the club business date (or the future joining date), preserving the other terms and earlier rates.

Migration 062 adds audited deletion for salary entries and rates. `delete_salary_record` requires salary editing access and retains the original row with `deleted_at`/`deleted_by`. Payment deletion removes the linked expense atomically; direct payroll mutations remain forbidden. Calculations exclude deleted rows; history displays them. Deleting a rate extends the preceding rate until the next live rate and may change historical KPI/balances. Operations live at `/salaries`, employees at `/salaries/employees`, and individual history at `/salaries/employees/[employeeId]`.

Migration 063 adds `deactivate_salary_employee`: salary editors can stop accrual from the current club business date, or the joining date for upcoming staff. It preserves the latest salary/KPI terms under a lock and does not remove payment history. Employee cards offer History and Deactivate only; forms stay on `/salaries`.

Migration 064 adds `change_salary_employee_role` for salary editors. It changes only the employee job title (Manager, Admin, Cleaner), without touching salary rates, entries, or Team membership permissions.

Migration 065 adds `get_salary_profit_snapshot`: it checks club membership,
then returns only monthly earned-cash inputs under a trusted role. This keeps
payroll KPI independent of finance feature grants without widening ledger RLS.
The application fails closed if this RPC is missing; apply 065 before deploying
its salary loader. It reuses the canonical owner-profit aggregate without changing
that function or its migration-health fingerprint. The same migration prevents
deleting the final live salary rate under the employee lock. Employee settings
can restore a missing rate left by older versions, retaining deleted audit rows.

Migration 067 makes payroll terms owner-only: `save_salary_employee`, `change_salary_term`, `deactivate_salary_employee`, the new `activate_salary_employee`, `change_salary_employee_role` and rate deletion in `delete_salary_record` require the club `owner` role. Members with the `salaries` feature grant (Team page) can still call `record_salary_entry` (payments, bonuses, fines); since migration 113 only the owner can delete entries too. The browser calls `POST /api/salaries`, which runs these RPCs as the signed-in user and then posts a Russian Telegram notification to the club's group (`src/lib/telegram/salaryNotification.ts`). Notification failures never roll back the payroll change; retried entry request ids do not notify twice. Operations live at `/salaries/operations`, employees (the default tab) at `/salaries` and `/salaries/employees`, and the club-wide history at `/salaries/history`; the tabs switch in place and keep the address in step. One employee's history, `/salaries/employees/[employeeId]`, is its own page (name, status, ← Employees) without the section tabs, opened from the card's History.

Migration 115 gives `deactivate_salary_employee` a `p_date` chosen by the owner, the first day without accrual (default: today). It may be in the past or future, but not before joining. A future deactivation stays a pending inactive rate; choosing another date soft-deletes it, and the owner cancels it by deleting that rate in History. Apply 115 before deploying its route: older databases reject the new argument rather than ignoring the date.

Migration 132 gives `activate_salary_employee` a `p_date`, the first day salary and KPI accrue again (default: today). It must fall between joining and the club business date; the dialog limits it to the current inactive stretch. Inactive rates after that date up to today are soft-deleted (`Replaced by activation`), so choosing the deactivation day cancels the gap. The new rate copies every KPI term from the inactive rate. Apply 132 before deploying its route.

Migration 134 adds the `game_club_income` KPI basis (Game Club pool only, enforced by `salary_rates_kpi_income_pool_check`) and makes `get_salary_profit_snapshot` also return `dailyGameClubIncome`, each business date's Game Club income total. Clients before 134 ignore the key; without it the income basis earns nothing. It also moves Pixel Gaming's Izzat to 10% on that basis from 1 Oct 2026. Migration 133 deletes a duplicate 12 Oct 2026 Pixel Gaming internet expense on a collected day by lifting and restoring the collection tick.

Migration 214 adds `get_salary_daily_bar_income(p_club_id, p_through_date)`: `[{date, amount}]`, the sum of `daily_stock_counts.bar_income` per business date for the club through the date, with the same membership and business-date checks as `get_salary_profit_snapshot` plus the features of the `club_read_stock_counts` policy (`dashboard`, `closing_stock`, `reports`, `owner_profit`), so it shows no more than `daily_stock_counts` itself (authenticated only). The salaries page uses it, with `dailyGameClubIncome`, for each day's part of the month's profit KPI (SAL-R27): since January 2027 it affects the month's KPI, not only its split (SAL-R87), so a failed read fails the page. Before 214, or for a member refused by 42501, the days go by Game Club income alone.

Migration 121 removes the latest-active-rate floor: a backdated deactivation soft-deletes every rate dated after it, with the reason `Deactivation date changed`, so the earliest date is joining or the first rate. Reactivating later copies the terms in force on the deactivation date, so a cancelled raise is not restored. Apply 121 before deploying the page that offers those dates.

Migration 123 gives `change_salary_term` an optional `p_effective_date` (joining date up to today). A backdated salary or KPI change replaces the rate in force on that date and every later rate that still carries the old value of that term, stopping at the next rate that changed it; replaced rows are soft-deleted with the reason `Replaced by a backdated salary change`. The route sends the date only for backdated changes, so today's changes keep working before 123 is applied.

Migration 122 adds `delete_salary_employee`: the owner hides an employee who no longer accrues (deactivated, with no active rate today or later), with a required reason. The row keeps `deleted_at`, `deleted_by` and `delete_reason`; rates, entries and salary expenses stay. A trigger refuses new rates and entries for a hidden employee, so it cannot be reactivated. `/salaries` keeps hidden employees in `calculateSalaries`, because KPI groups share fixed pay and removing them would change other staff's past KPI, but leaves them out of lists, totals and history. Apply 122 before deploying the delete button.

Migration 066 adds a nullable `owner_withdrawals.payment_method` (`cash`,
`terminal`, `card`, `playstation`; Game Club rows only) and the owner-only RPC
`withdraw_owner_game_club_money_by_method`. A second insert trigger caps a
method withdrawal by that method's monthly Game Club balance; the existing 051
trigger still caps the overall Game Club month. Older rows stay unassigned and
are never reclassified. The 050/051 function bodies tracked by migration health
are unchanged. Owner Profit reads the column separately and falls back to
source-only withdrawals when it is missing.

Migration 071 adds `owner_profit_carryovers` and redefines the internal helpers
`owner_source_earned_for_month` and `owner_payment_method_earned_for_month` to
add money carried in and subtract money carried out, so the unchanged 051/066
withdrawal triggers and RPCs respect carryovers. The 050/051 bodies tracked by
migration health are untouched; `get_owner_profit_snapshot` does not include
carryovers, so Owner Profit reads the table separately and treats a missing
table as no carryovers.

Migration 068 fixes expense categories to `rent, salary, electricity, internet, repair, cleaning, food_drinks, marketing, equipment, tax, correction, discount, other` (`src/lib/expenseCategories.ts`, with a `expenses_category_known` check and validation in `POST /api/expenses`). Earlier free-text categories were remapped; the original text was moved into the start of the expense comment. Do not reintroduce user-defined categories; add a new key to the list, all three message files and the Telegram labels instead.

Migration 088 adds the `investments` category and renames the check to `expenses_category_allowed`.

Migration 069 removes the vague `other` expense category: existing `other` rows became `supplies` and the check constraint no longer allows `other`. The form requires an explicit category choice, and `salary` is no longer selectable: salary expenses come only from `record_salary_entry` (the constraint still allows them; `POST /api/expenses` rejects them). `other` remains only as a label for legacy rows and the dashboard chart's "small slices" bucket.

Migration 070 adds `kpi_basis` (`overall_profit` default, `owner_profit`), `kpi_game_club` and `kpi_bar` to `salary_rates`, replaces `save_salary_employee` and `change_salary_term` with versions that accept them (null keeps the rate in force today), and makes `get_salary_profit_snapshot` return monthly withdrawn totals per pool.

Migration 075 defaults `new_debts.created_by` to `auth.uid()` and requires it to
equal `auth.uid()` on insert, so the debt author cannot be forged.

Migration 076 adds `get_owner_profit_snapshot_with_methods` instead of
replacing 050, whose body is fingerprinted by migration health and also used by
payroll. The app falls back to 050 plus a method query when it is missing.

Migration 077 adds `record_salary_entry_with_status` (062 body, new return
shape) so `POST /api/salaries` notifies only for a newly inserted entry; older
databases fall back to a lookup plus `record_salary_entry`. Entry and rate
deletes also go through `POST /api/salaries` (`delete_record`) and notify.
`POST /api/expenses` accepts a client `id` for idempotent retries and rejects
payment methods the club has not enabled.
Migration 083 narrows the `authenticated` UPDATE privilege on `expenses` to
`telegram_chat_id` and `telegram_message_id`, the only columns the route
updates; recorded amounts, dates and categories cannot be rewritten through
PostgREST. Deleting an expense, an exchange or a salary record keeps its
Telegram announcement and posts the deletion notice as a reply to it, only when
the stored chat is the club's configured group (`clubMessageToReplyTo`).
Migration 084 gives `daily_cash_entries.created_by` an `auth.uid()` default,
requires it to be the signed-in user on insert (as 075 does for `new_debts`),
and keeps `created_at`/`created_by` fixed on update so the admin 15-minute
edit window, which is measured from `created_at`, cannot be reopened.

Migration 086 hardens ledger writes: it drops the direct
`daily_stock_counts` write policies (admins could PATCH `previous_stock` or
`sale_price` and inflate bar income); gives `expenses.created_by` and the new
nullable `debt_payments.created_by` an `auth.uid()` default and requires the
signed-in user on insert (older rows stay unattributed); rejects expenses
dated after `club_business_date` (errcode 22007, which `POST /api/expenses`
maps to 400); revokes `UPDATE` on `profiles` from `anon`/`authenticated`; and
pins `handle_debt_payment`'s `search_path`. Direct stock imports must use the
service role. Debt and payment inserts send a client `id` reused across retries;
a 23505 on it means the earlier attempt was saved.
`ledgerWriteHardeningMigration.test.ts` runs it twice in PGlite.

Migration 082 restates `record_salary_entry_with_status` (077) with
`create or replace` and the `club_role_read_stock_purchases` policy (081)
behind `drop policy if exists`, so a replay of the chain re-runs cleanly;
nothing changes in behaviour. `src/lib/supabase/migrationReplay.test.ts`
replays every migration on PGlite, re-runs the newest ten (077 and 081 are
listed there as superseded one-shots) and fails when a `src/types` row type
drifts from its table.

Migration 078 adds `promotions` plus `daily_stock_counts.giveaway_quantity`,
`giveaway_cost` and `promotion_id`, and replaces `save_closing_stock_counts`
and `validate_daily_stock_count_integrity` with giveaway-aware versions
(`promotionsMigration.test.ts` runs it in local PostgreSQL). The closing page
reads the new columns with a fallback for older databases, but saves need the
new RPC, so apply 078 before deploying.
