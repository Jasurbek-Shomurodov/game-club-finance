# Security of bar purchases through the MCP server

Owner, 29 December 2026, after bar purchases for AI apps (258) went live: "Security
measures too". Two gaps were named to them: apps connected earlier got the
new ability without being asked, and "ask the person first" was only an
instruction to the app. This closes both as far as a server can.

## 1. Recording is off for each app until the person turns it on

- Settings → Connected apps: every connected app has a switch "Can record bar
  purchases", off by default, also for apps connected before this change. Only shown
  when the person may record purchases in at least one club. Turning on asks for
  confirmation (`useConfirm`) and says what it allows; turning off works at once.
  Save errors and the busy state as Disconnect has them. en, ru, uz.
- The permission is one person's, for one app (OAuth `client_id`). It widens
  nothing: role, `stock_purchase`, `collection`, closed days and 255 still apply.
- It does not outlive the connection. Disconnect, "Sign out", losing the last club
  with the assistant (254), and connecting again all leave it off.

Database (new migration; next free number, see "Number"):

- `agent_purchase_access (user_id, client_id text, allowed_at, primary key (user_id, client_id))`,
  RLS on, a person reads only their own rows, nobody writes the table directly.
- `set_agent_purchase_access(p_client_id text, p_allowed boolean)`, security definer,
  for the signed-in person only; refuses an agent's token (`is_agent_token()`)
  besides the read-only guard. Allowing needs a live consent of that person for that app
  where Supabase Auth's tables exist.
- `agent_may_record_purchases()`: true for a request without an agent's token;
  for an agent, true only with a row for `auth.uid()` and the claim's `client_id`,
  and, where `auth.oauth_consents` exists, an unrevoked consent granted no later
  than `allowed_at`. Check the real columns 254 uses; when in doubt it answers false.
- `record_stock_purchases` keeps its body and first refuses (42501, its own
  recognisable message) when that is false. This is the boundary; the server's
  own check only gives a better message.
- `end_agent_access(uuid)` also deletes the person's rows. 254's guarantees stay:
  removing a member never fails because of this.

Server: `preview_bar_purchase` works while it is off and says in `problems` that the
person must turn it on in Settings → Connected apps, for this app; no `saveId`.
`record_bar_purchase` refuses the same way.

## 2. Only what the preview showed can be saved

- `saveId` becomes a signed token: request uuid, expiry (one hour), and an HMAC-SHA256
  over the uuid, expiry, user, client id, club, date, source, comment-free list of
  lines in order (product id, quantity, unit cost). The key is derived from the
  service role key like the gateway secret, with its own label. Compare in constant time.
- `record_bar_purchase` resolves the products, then refuses unless the token is
  genuine, not expired and covers exactly these lines, date, source and club:
  "make a new preview and show it to the person". The uuid inside is the RPC's
  request id, so a retry still records once.
- An expired token whose purchase was already saved must not lead to a second
  save: the refusal says to check what is recorded first.
- Whether a person really said yes cannot be known by the server. Docs say so.

## Copy and docs

- `/oauth/consent`: it only reads, and can record bar purchases only if the
  person turns that on in Settings later. Settings help text the same.
- `docs/modules/mcp.md`, `settings.md`, `bar-stock-purchase.md`,
  `docs/runbooks/mcp-server.md` (how to turn on, off, and off for everyone at once:
  `delete` is not needed, give the SQL that replaces the check with false),
  `docs/agents/database.md`.

## Tests

- Migration (PGlite): off by default; on for one app only, one person only; an agent
  cannot turn it on; a non-agent call of the RPC is unaffected; off again after
  `end_agent_access`, after a revoked consent and after a consent newer than
  `allowed_at` (build the auth tables as 254's test does); direct writes refused.
- Server: every field changed one at a time breaks the token, another user, another
  app, expiry, forged and malformed tokens, retry with the same token saves once.
- Settings card and section; `e2e/mcp.spec.mjs` MCP-005: refused while off, saved after
  the switch is turned on in Settings, refused after it is off.

## Number

Another thread's uncommitted `259_product_tech_cards.sql` is in the checkout. Build
this as 260; the number is settled when shipping (`db-migrate.sh` refuses gaps).
