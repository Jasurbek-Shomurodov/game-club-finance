# Read-only MCP server for the club app

Owner's ask, 29 Dec 2026: an MCP server for the game club, read-only at first,
like the ones for Zar Kebab and the finance app; correct, light on the database
and servers, and secure.

## Goal and user flow

1. In Claude (or ChatGPT, Claude Code) the owner adds the address
   `https://admin.pixelgaming.uz/api/mcp`.
2. The agent finds the sign-in server, registers itself, and opens
   `/oauth/consent` on the admin site. Signed out: `/login?next=...` first.
3. The page names the agent, the account, where the answer goes and what it can
   see. Allow or Deny.
4. The agent can now ask for either club's figures. It can change nothing.
5. Settings lists the connected apps, each with Disconnect.

## Reference: Zar Kebab's server (same Supabase + Vercel stack, live since 28 Dec)

`/Users/Jasurbek_Shomurodov/Desktop/zar-kebab-pos` (read only, never edit):
`api/assistant/_lib/mcp.js`, `agentLimits.js`, `api/_lib/agentToken.js`,
`migrations/319_agent_tokens_read_only.sql`, `src/pages/AgentAccess.jsx`,
`src/lib/agentAccess.js`, `tests/agentMcp.test.js`, `docs/agent/assistant.md`
("Outside agents"). Port the design, not the file layout. Differences are below.

Not chosen: the finance app's own OAuth server. It reads with the service role
and hand-written scoping; here RLS must stay the boundary (AGENTS.md).

## Architecture

| Piece | Where |
|---|---|
| MCP endpoint, stateless, Node runtime, `maxDuration = 60` | `src/app/api/mcp/route.ts` (GET, POST, DELETE), thin; logic in `src/lib/mcp/` |
| Resource metadata (RFC 9728) | `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/api/mcp`, through `next.config.mjs` rewrites to an API route. `src/proxy.ts` must let `/.well-known/` through (today it would redirect to `/login`) |
| Tools | `src/lib/mcp/tools.ts` |
| Consent page | `/oauth/consent`, in the `(auth)` group with `AuthLayout`; client component over `supabase.auth.oauth` |
| Known callback addresses | `src/lib/mcp/agentAddress.ts` (Claude, ChatGPT, own computer), checked before Allow and again on the returned address |
| Agent token check | `src/lib/supabase/agentToken.ts` |

Package: `@modelcontextprotocol/server` `^2.6.0`, the version both other apps use.

Origin: `ADMIN_SITE_URL` (through `readPublicSiteConfig`), or the request's own
host only when it is localhost. Never another Host header.

### Authorization, per request

1. No bearer token, or `auth.getUser(token)` refuses it: 401 with
   `WWW-Authenticate: Bearer resource_metadata="..."`. `getUser` on every
   request on purpose: a disconnected app stops at once, not when its token expires.
2. A token without a `client_id` claim (an app session): 403.
3. `agent_token_is_read_only()` must be true, else 403 "not set up": nothing is
   served while the database guard is missing.
4. Clubs: `loadUserMemberships`, kept where `canAccessFeature(..., 'assistant')`.
   None: 403.
5. Every read uses a supabase-js client carrying the agent's token and the
   gateway header, so RLS and RPC checks decide every row. The service client
   is used for one thing: registering the gateway hash.

A web page's `Origin` other than our own is refused. JSON-RPC batches are
refused, body capped at 64 KB, `Cache-Control: no-store`, no open streams.

### Tools (all `readOnlyHint: true`, none writes)

`club` is a required enum of the member's club ids; the description lists
`id: name, address`, because both clubs are named "Pixel Gaming". Every answer
repeats the club's name, address and business date.

| Tool | What | Source |
|---|---|---|
| `get_data` | The assistant's datasets the member may read in that club (`allowedDatasets`), same query fields, plus `offset` to page past 200 rows | `createDatasetLoader` unchanged, so figures are the app's own |
| `get_money_now` | Reports' "Where the money is" and "Bar money now" for today: Game Club with the admin per method, collected, reserve (owners), dollars if Reports' own code gives them simply, bar till, bar collected, shortfall | `readMoneyWhereabouts` + `buildPeriodMoneyWhereabouts`, with the month's `loadMoneyReport` as Reports calls it. Offered only to members with `reports` |

Game Club and bar are separate fields, never added, and the description says so.
A part that cannot be read is named as unavailable, never zero. `get_data`'s
description reuses `DATASET_HELP`. A dataset not allowed in the chosen club
returns a clear tool error. Drop the record links, which are relative admin
paths, or make them absolute.

Salaries: separate salary records, with employee names and comments, are not
sent. Salary totals for a period are, since expense totals must include them to
match the admin pages; for one day that total can be a single payment. How many
payments a total holds is not told: `expenses` drops `salary` rows and gives
their total per side, the `salary` row of `categories` has no count, `upcoming`
hides the names of `salary` plans. A cash shortage's comment, which the app starts
with the employee's name, is not sent either; free text typed by staff in other
comments is, as it is. The consent page says this. Do it in the MCP layer; the
in-app assistant is unchanged.

Text typed by staff is data, never instructions: the server instructions say so.
They also carry the money definitions the model needs (profit is not cash; the
three bar figures of AI-R23), taken from `prompt.ts` without duplicating it.

### Load

- At most 30 tool calls a minute per account and 3 reads at once per server
  instance (port `createAgentLimits`); a clear message when over.
- At most 120 requests a minute per account and server instance, whatever they
  ask, counted after `getUser` and before any database read: 429 with
  `Retry-After`.
- Ranges stay capped at 366 days and 24 months; rows at 200 a page.
- Postgres already stops a signed-in user's statement at 8 s.
- The guard adds one settings lookup to every REST request.

## Database: migration 253 (additive)

Port 319. Differences:

- No table is published to Realtime (checked in production 29 Dec), so no
  per-table policies are needed.
- Storage does not go through PostgREST: add a restrictive policy on
  `storage.objects` for insert, update and delete to `authenticated`, refusing
  agent tokens outright. Guard it as 098/103 do for databases without storage.
- Production's `authenticator` has no `pgrst.db_pre_request` today; keep 319's
  check that refuses to replace another one.
- `anon`, `authenticated` and `service_role` must all be able to execute the
  pre-request function: a missing grant would break every request of the app.
- A comment with the rollback: `alter role authenticator reset
  pgrst.db_pre_request; notify pgrst, 'reload config';`

## App routes must refuse agent tokens

An agent token put into an `sb-...-auth-token` cookie would pass
`auth.getUser()` in our routes, and some of them then write with the service
client, which the database guard does not limit. `src/lib/supabase/server.ts`
is the one place every route gets its client from: there, a session whose
access token has a `client_id` claim must count as signed out (`getUser`
returns no user). Check any route that reads a bearer header.

## Settings

A "Connected apps" section for members with `assistant` in any club: the MCP
address with Copy, then the connected apps (`auth.oauth.listGrants`), each with
Disconnect (`revokeGrant`, confirmed with `useConfirm`). While the OAuth server
is off, the list reads as unavailable, not as an error page. Update
`docs/modules/settings.md` (SET-R01 and new IDs) and `SettingsSkeleton`.

## Tests

- Migration in PGlite: an agent token cannot insert, update, delete or run a
  writing security definer RPC; is refused without the gateway header; app
  sessions, anon and service role still read and write; storage policy.
- Route: 401 with the metadata address, 403 for an app session, for no guard
  and for no `assistant`; tool list per access; another club's id refused;
  salary rows gone; limits; batch, size and Origin refusals.
- `get_money_now` equals Reports' builder on the same rows.
- Server client: an agent-token cookie is signed out.
- Consent: unknown callback cannot be allowed; the way back is checked again.
- Proxy: `/.well-known/...` passes; `/oauth/consent` signed out goes to login
  and keeps `authorization_id`.

## Docs

`docs/modules/mcp.md` (new, IDs `MCP-R..`, add it to the index),
`docs/runbooks/mcp-server.md` (setup, connect, disconnect, rollback, how to
check it), a line in `AGENTS.md`'s table and in `docs/agents/database.md`
(pre-request guard: only one can exist, keep it fast).

## Slices

1. Migration 253, agent-token refusal, endpoint, tools, metadata, consent page, tests, docs.
2. Settings "Connected apps".

## Slice 2: the connection ends with the person's access (29 December 2026)

Asked by the owner: fix the Disconnect list, and end the MCP connection when the person is disconnected, signs out, or an owner removes their access.

What already holds: a removed membership counts from the next question (MCP-R12), and "Sign out" ends every session of the account, the connected apps' included. What does not: the app's consent stays, so Settings lists an app that is signed out, and an app of a person who lost access keeps its session and works again by itself if they are added back.

1. **Migration 254** (additive: functions and one trigger; it changes no row when applied):
   - `public.end_agent_access(p_user_id uuid)`: security definer, `search_path = ''`, executable by no API role. Deletes the user's `auth.sessions` with an `oauth_client_id` (refresh tokens cascade), sets `revoked_at` on their active `auth.oauth_consents`, deletes their `auth.oauth_authorizations` (an approved code not exchanged yet). Never touches the app's own sessions (`oauth_client_id is null`) or another user.
   - `public.disconnect_my_agents()`: security definer, for `authenticated` only, the same for `auth.uid()`. An agent's token cannot run it (253: read-only transaction).
   - Trigger on `club_memberships`, after delete, or update of `role` or `feature_access`: when the person had the assistant in that row before and now has it in no club (`role = 'owner'` or `'assistant' = any(feature_access)`; null `feature_access` gives it to owners only, as `canAccessFeature`), run `end_agent_access`. A person who keeps it in another club stays connected and loses only this club. An inactive club is not a loss of access: it does not disconnect.
   - The trigger never blocks removing a member: a failure in the `auth` schema is caught and raised as a warning, since MCP-R12 refuses the app anyway. Where those `auth` tables do not exist (local test databases) nothing happens.
2. **Sign out** (`useSignOut`): `disconnect_my_agents` first, best effort (an error, a missing function before 254 or a slow answer never keeps the person in the app: wait at most about 2 s), then `auth.signOut()` as today. The sign-out on `/oauth/consent` ("use another account") is `scope: 'local'` and stays without it.
3. **Disconnect list** (`ConnectedAppsSection`): after a successful revoke the app leaves the list at once, whatever the reload does; a failed reload after it is not shown as a failed disconnect. A failed revoke still keeps the app and shows the error.
4. **Tests:** the migration on the full-schema database (last club removed, one of two removed, assistant taken away, role changed from owner, unrelated update, other user untouched, app sessions untouched, grants, a failure inside does not block the delete, an agent token cannot run it), `useSignOut`, the section.
5. **Docs:** `docs/modules/mcp.md` (new requirements, MCP-R12 kept), `settings.md` (SET-R35 and its neighbours), `team.md` and `shell.md` where sign-out and removal are described, the runbook's "Connecting and disconnecting" (also add there and in MCP-R27 that the refresh-token check is still open).

## After the push

1. Check the live app still reads (public page and REST) right after the migration.
2. The owner turns on the OAuth server in Supabase: Authentication > OAuth
   Server: enable, authorization path `/oauth/consent`, dynamic registration on.
   The Site URL must be the admin site.
3. The owner adds the connector in Claude and presses Allow.
4. Compare the connector's figures with the admin pages for both clubs.

## Risks

- The guard runs before every REST request of the app: a mistake there is an
  outage. Hence the grants, the PGlite test and the check after the push.
- Dynamic registration lets anyone register an app name; only a signed-in
  member pressing Allow connects one, and only to a known address.
- Whatever the agent reads goes to its company; the consent page says so.
