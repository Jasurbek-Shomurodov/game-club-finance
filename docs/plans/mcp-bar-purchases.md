# Bar purchases through the MCP server

Owner, 29 December 2026: "Can you also add bar adding to the mcp? If bulk update
would be great, to share one image instead of several images one by one."

## Goal and user flow

A person tells Claude what was bought for the bar, or shares one photo of a
receipt or list with many products. Claude reads it, shows what would be saved,
and after the person's yes saves all of it in one call, all or nothing. The
club's Telegram group gets one image for the whole delivery instead of a message
per product. Both readings of "one image" are covered: one photo in, one image out.

This is the only change an agent may make. Everything else stays read-only.

## Placement

- `/api/mcp`, two new tools beside `get_data` and `get_money_now`. No new page.
- Saved purchases are ordinary `stock_purchases` rows: they show on
  `/stock-purchase`, Closing Stock, Reports and History like any other.
- Copy that says agents only read changes on `/oauth/consent` and Settings →
  Connected apps (en, ru, uz).

## Tools

Offered only when at least one of the agent's clubs lets the member record
purchases: role owner or admin, and the `stock_purchase` feature there. A club
where they may not is refused with the reason (as `get_money_now` does).

### `preview_bar_purchase` (readOnlyHint true)

Input: `club`, `date` (optional, default the club's business date), `items`
(1 to 40 of `{ product, quantity, unitCost }`), `paidFrom` (optional, `till` or
`collected`).

- `product` is a product id or a name. A name is matched against the club's
  active, stock-tracked products (`fetchActiveProductsOrdered(..., { tracksInventoryOnly: true })`),
  every language's name, ignoring case and extra spaces. Only an exact single
  match counts. Otherwise the line is a problem with up to 5 candidates from
  `matchesProductSearch`; never guess. New products are not created here: say
  the owner adds them on Products.
- Same rules as the form: whole positive quantity, unit cost above zero, date not
  after the business date.
- Answer: club and business date (`about`), date, resolved lines in the order
  given (product id, name, quantity, unitCost, lineTotal, current average cost,
  current stock), `total`, `paidFrom` (the one asked, else the form's own rule,
  `suggestedMoneySource`), what the till and collected bar money can pay on that
  day (`loadMoneySourceCollected`, `purchaseHeld`; collected only for who may pay
  from it), `problems` (each stops the save: no match, over what the source
  holds), `warnings` (do not stop it: unit cost differs from the current average
  by more than 30%; the same product, quantity and unit cost is already recorded
  for that date), and `saveId` (a fresh uuid) only when there are no problems.

### `record_bar_purchase` (readOnlyHint false, destructiveHint false, idempotentHint true)

Input: `saveId` (uuid), `club`, `date` (required), `items` as above,
`paidFrom` (required), `comment` (optional, max 250).

- The description tells the agent: call the preview first, show its lines, total
  and source to the person, and call this only after they say yes; send the
  same `saveId` again after a lost answer, never a new one; write the comment in
  Russian, because staff read it in Telegram.
- Resolves products by the same function as the preview, then calls the RPC once
  through a function in `src/lib/supabase/stockPurchases.ts`.
- No sale price: a purchase through an agent never changes the catalog's price.
  Payment method is always `cash` (the bar is cash only); if the club has no
  `cash` enabled, refuse.
- Database refusals become clear messages: no access, future date, closed stock
  date, product unavailable, till too low (save the day's closing stock first),
  collected too low, saveId used for another purchase. Name the product where the
  database told which line. State that nothing was saved.
- An unknown failure must not claim nothing was saved: it says to call again with
  the same `saveId`.
- On success: ids, lines, total, and that the group is told. Then the club's
  activity notices are sent with `after()` and the service client, as
  `/api/activity` does (injectable in `McpDependencies` for tests; a failure
  never fails the save).

## Data model: `migrations/258_agent_bar_purchases.sql`

Take the next free number at build time. Not destructive: one new function, two
same-signature replacements. Re-runnable. `npm run migrations:manifest`.

1. `public.record_stock_purchases(p_request_id uuid, p_club_id uuid, p_date date,
   p_items jsonb, p_payment_method text, p_comment text, p_paid_from_collected boolean)
   returns uuid[]`, `security invoker`, `search_path` pinned, execute for
   `authenticated` only. 1 to 40 items of `{product_id, quantity, cost_price}`.
   - It calls the existing `record_stock_purchase` (203/220, 10 arguments) per
     item, so membership, role, feature, collection access, closing dates and the
     255 spending limit are the same code. It never inserts itself.
   - Line id: a uuid derived from the request id and the line's position.
   - First a transaction advisory lock on the request id. Of the ids for
     positions 1 to n+1, either none exists, or exactly 1 to n do; anything else is
     "already used for a different purchase" (23505). The inner RPC already refuses
     a line that differs. A retry returns the same ids and writes nothing.
     The function must see rows for this check whatever RLS shows the caller; if
     select RLS could hide them, use a small security definer helper.
   - Lines are written in `product_id`, position order, so two deliveries cannot
     deadlock on product locks. Ids are returned in the order given.
   - All or nothing. The error keeps the inner errcode and message (the app
     recognises INSUFFICIENT_BALANCE and COLLECTED_INSUFFICIENT by them) and tells
     the line's position.
2. `restrict_agent_tokens()`: 253's body, except that a POST to exactly
   `/rpc/record_stock_purchases` (or `/rest/v1/rpc/record_stock_purchases`), read
   from `request.method` and `request.path`, is not made read-only. The gateway
   secret is still required, and is checked before. Every other path, a missing
   path and any other spelling stay read-only. Keep grants. Non-agent requests
   still cost one settings lookup.
3. `claim_activity_notices()`: 183's body, plus: when it takes a pending
   `stock_purchases` insert, it also takes the club's other pending ones with the
   same `changed_at` and `changed_by` (one transaction), past `p_limit`, so a
   delivery is never told in two pieces. Take a per-club transaction advisory
   lock so two senders cannot split one.

## Telegram: one image

- `activityNotification.ts`: inserts of `stock_purchases` with the same
  `created_at`, author, date and source are one change (as "withdraw all" is,
  `recordKey`). One purchase alone keeps today's text exactly.
- Two or more: a notice with a caption (📦 Закупка бара: total; N товаров, units,
  method and source, date; author and comment) and an image: a PNG in the daily report's
  style (`dailyFinanceReportImage.ts`: reuse its card, palette, fonts and
  renderer) with a row per product (name, quantity × unit cost, line total), the
  total, club/branch label, date and "Оплачено из". All lines fit (up to 40), long
  names are truncated, text is XML-escaped.
- Delivery sends it with `sendTelegramPhoto`. When rendering fails or Telegram
  rejects the image (`isTelegramImageRejection`), it sends one text message that
  lists every product instead. The rules on unknown outcomes stay: never twice.
- Russian, an emoji at the start of each line, UZS with space separators.

## Tests

- Migration (PGlite, beside `agentTokensReadOnlyMigration.test.ts`): an agent token
  can save through this RPC and through nothing else (table insert,
  `record_stock_purchase` itself, `delete_stock_purchase`, other write RPCs, the
  path with a prefix/suffix, GET, no path, wrong secret); a viewer, an admin
  without the feature, a non-member are refused; club B's product in club A is
  refused; one bad line saves nothing; over the till saves nothing, also when only
  the sum is over; a retry returns the same ids and moves stock once; the same
  request with another or more or fewer lines is refused; the same product twice;
  claim keeps a delivery of 40 together with limit 10.
- `server.test.ts`: which clubs get the tools, preview resolution, candidates,
  problems, warnings, the record call's arguments, each refusal message, notices
  asked for once after a save and not after a refusal.
- `activityNotification` / `activityDelivery` tests: merged, image, fallback, single unchanged.
- `e2e/mcp.spec.mjs`: the tool list, and a delivery of two products saved by an
  agent and seen in the database. `fake-supabase.mjs` sets `request.path` and
  `request.method` as PostgREST does.

## Module files that ship with it

- `docs/modules/mcp.md`: MCP-R01 and R02 change (one write, how it is limited), R16/R22
  copy, new requirements for the two tools, the RPC, retries and the notice.
- `docs/modules/bar-stock-purchase.md`: purchases recorded by an agent, the one image.
- `docs/runbooks/mcp-server.md`, `docs/runbooks/telegram-report.md`,
  `docs/agents/database.md`, `docs/agents/inventory.md` where they say agents only
  read or list the purchase RPCs. Comments in `server.ts`, `tools.ts`, `route.ts`,
  `supabase/server.ts` too. The server's name drops "(read only)".

## Slices

1. All of the above in one slice: the database must open exactly when the copy
   and the tools say so.

## Risks

- The guard now has one exception. It is matched exactly, needs the gateway
  secret, and the RPC runs as the person with the app's own checks.
- Apps allowed before this change were told they cannot change anything. See the
  final report for who that concerns.
