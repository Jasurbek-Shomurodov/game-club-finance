# MCP server runbook

Read this before changing or operating the MCP server that outside AI agents
(Claude, ChatGPT, Claude Code) connect to. They read, and can record a bar purchase
once the person turned that on for the app. What it must keep doing:
`docs/modules/mcp.md`. The plans: `docs/plans/read-only-mcp.md`,
`docs/plans/mcp-bar-purchases.md`, `docs/plans/mcp-purchase-security.md`.

Address: `https://admin.pixelgaming.uz/api/mcp`

## How it works

1. The agent asks `/api/mcp` without a token and gets 401 with the address of
   `/.well-known/oauth-protected-resource/api/mcp`, which names Supabase Auth as
   the sign-in server.
2. It registers itself there and opens `/oauth/consent`. The person presses
   Allow; the agent gets an access token of that person with a `client_id` claim.
3. Every question comes with that token. The server validates it, reads the
   person's memberships again and answers with reads made as that person.
4. PostgREST runs `public.restrict_agent_tokens()` (migration 253) before every
   request. For an agent's token it makes the transaction read-only and refuses
   it unless it carries the MCP server's secret.
5. One request is not made read-only (migration 258): the POST to
   `record_stock_purchases`, which records a bar delivery as that person, with the
   checks of the Stock Purchase page. The function refuses an app that is not turned on
   for it (migration 259). After it the club's Telegram group gets one
   image (`docs/runbooks/telegram-report.md`, Activity notices).

A purchase: the agent calls `preview_bar_purchase`, shows the person the lines,
and after their yes calls `record_bar_purchase` with the preview's `saveId`. The
same `saveId` is saved once, so a lost answer is simply tried again. It is signed
for exactly that preview (person, app, club, date, source, every line) and good for
one hour; anything else needs a new preview.

Quantities are in the product's own unit, given as `unit` on every line: pieces, or
grams or millilitres for an ingredient counted in them (1 kg is 1000). A line has one
price: `unitCost`, or for g and ml `totalPaid`, what the whole line cost. A
made-to-order product cannot be bought, only its ingredients.

What the server cannot know is whether a person really said yes: asking first is an
instruction to the agent, and an app could preview and save by itself. What is enforced
is that the person turned recording on for that app, that only what a preview
answered is saved, the person's own access, the money there is, and the closed days. So
turn it on only for an app you trust, and watch the club's group. A wrong delivery is deleted line by line on
Stock Purchase. Who recorded it is the person who allowed the app.

An account may send 120 requests a minute, 30 of them tool calls, to one server
instance; over the first it gets 429 with `Retry-After`, over the second a
message in the answer.

Salaries: separate salary records, with employee names and comments, are not
sent. Salary totals are, because expense totals include them as on the admin
pages; for one day a total can be a single payment. The number of payments is
not told.

Names: the app writes an employee's name into salary records and into a cash
shortage's comment, and both are removed (the shortage keeps its date and
amount). Free text staff typed is sent as it is: comments on other expenses and
on debts, and customers' names on debts. If the app ever builds another text
from an employee's name, remove it in `src/lib/mcp/salaries.ts` too.

There is no new environment variable. The secret, and the key that signs a `saveId`, are derived from
`SUPABASE_SERVICE_ROLE_KEY`; the production deployment registers its hash by
itself, and again after the key is rotated (previews made before that cannot be saved any more). No other server replaces it, unless
its database is on the same computer: a preview, or a dev server on the
production database, works only while its service role key is production's, and
otherwise gets 403 ("may not read the database"). `ADMIN_SITE_URL` must be set (it already is).

## Turning it on (the owner, once)

Migration 253 must be applied first; until then agents get "not set up yet".

1. Supabase dashboard → Authentication → URL Configuration: the Site URL is
   `https://admin.pixelgaming.uz`.
2. Authentication → OAuth Server: enable it, authorization path
   `/oauth/consent`, allow dynamic client registration.

## Connecting and disconnecting

- Claude: Settings → Connectors → Add custom connector, paste the address,
  Connect, then Allow on the page that opens. ChatGPT: the same under Connectors.
  Claude Code: `claude mcp add --transport http pixel https://admin.pixelgaming.uz/api/mcp`,
  then `/mcp` to sign in.
- Each person connects with their own account and gets their own clubs and pages.
- Disconnect: Settings → Connected apps → Disconnect. The app is refused from
  its next question and leaves the list.
- Recording bar purchases: Settings → Connected apps → "Can record bar purchases" for that
  app. Off for every app until its person turns it on, and off again after Disconnect,
  "Sign out", losing the last club with the assistant, or connecting the app again.
  Turning it off works from the next save. For everyone at once: "Stopping purchases" below.
- Losing access (Team): removed from a club, or without its assistant, a person's
  apps no longer read that club from the next question. When no club gives them
  the assistant any more, migration 254 also ends the apps themselves: added
  back, the person connects them again. Deactivating a club ends none.
- "Sign out" in the app ends every session of the account and disconnects its
  AI apps (`disconnect_my_agents`, migration 254). They have to be allowed again.
- If ending the apps fails while a member is removed or signs out, that goes on all
  the same and the database log has a warning, "Could not disconnect the AI apps
  of user …". A removed member's app is refused anyway, but would work again if the
  person were added back; after a sign-out the app can sign in again without a new
  Allow. They can press Disconnect or sign out again then. Recording bar purchases is
  off in either case (migration 259).
- Not tested on our project yet: that an ended app's refresh token gets no new
  access token. Supabase deletes refresh tokens with their session. Check it
  once with a real app after each of the three: Disconnect, "Sign out" and a
  removal on Team; the app must ask to sign in again, also an hour later, when
  its access token has expired.

## What an agent's token can do at Supabase Auth

Migration 253 covers the database, not Supabase Auth's own endpoints. Those
refuse an agent's token themselves. Read from supabase/auth's source (master,
`internal/api/auth.go` and `api.go`, 29 December 2026), not yet tested on our
project: `requireAuthentication` refuses the tokens of OAuth clients, and only
`GET /user` and `GET /oauth/userinfo` accept them. So these refuse one:

- `PUT /user` (email, password), `/logout`
- `/user/oauth/grants` and the authorization consent endpoints (connected apps)
- `/factors`, `/passkeys`

After the OAuth server is turned on, confirm it on our project, for example that
`PUT /auth/v1/user` with an agent's token is refused.

## Checking it

After the push that applies 253, right away:

1. The live admin app opens and a page shows figures; the public site opens.
2. `curl -i https://admin.pixelgaming.uz/api/mcp -X POST` answers 401 with
   `resource_metadata`, and that address answers JSON.
3. Once an app is connected, compare its figures with Reports and the Dashboard
   for both clubs.

After the push that applies 258: the app opens and saves as before (the guard was
replaced), then turn recording on for one connected app and record one small real purchase through a connected app and look at it
on Stock Purchase and in the group. "Saving purchases is not set up yet" with
`code: '25006'` in the logs means the guard did not recognise the request's path:
nothing was saved, and the path PostgREST reports has to be added to
`restrict_agent_tokens()` in a new migration.

Refusals are in the Vercel logs as `[mcp] …`. "Agent access is not set up yet"
means the guard is missing: check 253 in Settings → Database health.

## Rollback

The guard runs before every request of the whole app. If the app cannot read or
write right after 253, turn the guard off in the Supabase SQL editor; it takes
effect at once:

```sql
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
```

Agents then get 403 from `/api/mcp`, which serves nothing without the guard.
But their tokens are no longer limited in the database, so also turn off the
OAuth server in Supabase (Authentication → OAuth Server) and disconnect the
connected apps. To turn the guard on again:

```sql
alter role authenticator set pgrst.db_pre_request = 'public.restrict_agent_tokens';
notify pgrst, 'reload config';
```

## Stopping purchases

One app: its switch in Settings → Connected apps, by the person who connected it.

Every app of everyone at once, in the Supabase SQL editor; it takes effect at once, reading
goes on, the app's own Stock Purchase is not touched, and nobody's switch is changed (Settings
still shows them as they were):

```sql
create or replace function public.agent_may_record_purchases()
returns boolean language sql stable security definer set search_path = ''
as $$ select not public.is_agent_token() $$;
```

To allow them again, run `create or replace function public.agent_may_record_purchases()`
from migration 259 again. To see what is turned on:

```sql
select u.email, a.client_id, a.allowed_at
from public.agent_purchase_access a join auth.users u on u.id = a.user_id;
```

## Changing it

- Only one pre-request function can exist. Extend `restrict_agent_tokens()` in a
  new migration, keep it fast, and keep `execute` for `anon`, `authenticated`
  and `service_role`: a role without it gets an error on every request.
- Realtime does not go through PostgREST. No table is published to it today; one
  that is published later needs a restrictive select policy with
  `not public.is_agent_token()`.
- A new API route takes its client from `src/lib/supabase/server.ts`, which
  counts an agent's token as signed out. Never read a bearer header elsewhere.
- Another write for agents needs the owner's ask, an exception of its own in
  `restrict_agent_tokens()` that compares the whole path, and a test of every other
  spelling (`agentBarPurchasesMigration.test.ts`).
- A new read RPC runs read-only for agents: it may not write, create a temporary
  table or lock rows.
