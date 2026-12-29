# MCP server for outside AI agents: requirements

| | |
|---|---|
| Routes | `/api/mcp` (POST; the MCP server), `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/api/mcp` (rewritten to `/api/mcp/metadata`), `/oauth/consent?authorization_id=` (the page that allows an app) |
| Area and nav | None: no menu item. Settings → Connected apps gives the address and lists the connected apps (SET-R33) |
| Who | A member with the `assistant` feature, in each club where they have it (owners always). What an agent reads in a club follows that member's role and features in that club |
| Code | `src/lib/mcp/` (`server.ts` the endpoint and who may ask, `tools.ts` the tools, `clubs.ts` which clubs, `salaries.ts` what is left out of the datasets, `limits.ts`, `agentAddress.ts` known callbacks, `consent.ts` what the consent page does), `src/app/api/mcp/route.ts`, `src/app/api/mcp/metadata/route.ts`, `src/app/(auth)/oauth/consent/`, `src/lib/supabase/agent.ts` (the agent's client and the gateway secret), `src/lib/supabase/agentToken.ts` and `server.ts` (agent tokens are signed out everywhere else), `src/lib/usecases/moneyNow.ts`, `migrations/253_agent_tokens_read_only.sql`, `migrations/254_end_agent_access_with_membership.sql` (the connection ends with the person's access); `src/lib/assistant/` for the datasets and definitions. Setup, checks and rollback: `docs/runbooks/mcp-server.md` |
| Verified against | The change that added it, `2026-12-29` |

## Purpose

Let the owner ask about the clubs from Claude, ChatGPT or Claude Code and get
the app's own figures. It only reads.

## Requirements

### Read only

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R01 | No tool writes; every tool says `readOnlyHint: true`. Never add one that writes. | `tools.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R02 | The database keeps an agent's token (a `client_id` claim) read-only: every REST request with it runs in a read-only transaction, so no table write and no RPC, security definer ones included, changes anything. Storage refuses its uploads, changes and deletes. | `migrations/253_agent_tokens_read_only.sql` | `src/lib/supabase/agentTokensReadOnlyMigration.test.ts`, `src/lib/mcp/server.test.ts` |
| MCP-R03 | The database refuses an agent's token (42501) unless the MCP server sends it, proven by the `x-agent-gateway` secret, derived from the service role key; the database holds only its hash. Only the production deployment sets it, or a server whose database is on the same computer: a preview or a dev server never replaces production's, and works only when its secret is the stored one. | `supabase/agent.ts`, migration 253 | `src/lib/supabase/agent.test.ts`, `src/lib/supabase/agentTokensReadOnlyMigration.test.ts`, `src/lib/mcp/server.test.ts`, `e2e: MCP-003` |
| MCP-R04 | Requests of the app itself (anon, app sessions, the service role) read and write as before; the guard costs them one settings lookup. | migration 253 | `src/lib/supabase/agentTokensReadOnlyMigration.test.ts`, every `e2e` test (the stand-in runs the guard before each request) |
| MCP-R05 | Every page and other API route counts an agent's token in the session cookie as signed out, since some routes write with the service client, which 253 does not limit. A new route takes its client from `supabase/server.ts` and never reads a bearer header itself. | `supabase/agentToken.ts`, `supabase/server.ts` | `src/lib/supabase/server.test.ts`, `e2e: MCP-003` |
| MCP-R27 | Supabase Auth's own endpoints are outside 253 and refuse an agent's token themselves: only `GET /user` and `GET /oauth/userinfo` accept one, so it cannot change the email or password, sign out, connect or disconnect apps. Read from supabase/auth's source (master, `internal/api/auth.go` and `api.go`, 29 Dec 2026), not yet tested on our project. Still open too: that an ended app's refresh token gets no new access token, after Disconnect, signing out and a removal (`docs/runbooks/mcp-server.md`). | Supabase Auth | gap |

### Signing in and who may ask

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R06 | Without a token, or with one Supabase Auth refuses: 401 with `WWW-Authenticate: Bearer resource_metadata="…"`, which names the sign-in server (RFC 9728). Supabase Auth being down is a 500, not a reason to sign in again. | `server.ts`, `next.config.mjs`, `src/proxy.ts` | `src/lib/mcp/server.test.ts`, `src/proxy.test.ts`, `e2e: MCP-001` |
| MCP-R07 | The token is validated with `auth.getUser` on every request, so a disconnected app stops at once, not when its token expires. | `server.ts` | `e2e: MCP-003` |
| MCP-R08 | 403 with the reason for an app session (no `client_id`), while the guard of 253 is missing or not in force (nothing is served without it), and for an account with no club with the assistant. | `server.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R09 | The addresses it gives out are the admin site's (`ADMIN_SITE_URL`), or this computer's when asked at localhost; never another Host header. A web page of another site is refused by its `Origin`. | `server.ts` | `src/lib/mcp/server.test.ts` |

### Access is per club

The owner's rule, 29 December 2026: an agent gets the clubs its member has, and
in each club what the member may see there.

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R10 | Clubs: each active club where the member has `assistant`. In both clubs with it: both are offered. A member of one, or of both with it in only one: only that one. Any other club's id is refused. | `clubs.ts` (`agentClubs`), `tools.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R11 | Datasets and `get_money_now` follow the member's role and features in the club asked about, never what they have in another: with Reports in club A only, `get_money_now` for B is refused with a message that says why. Where the clubs differ, the tool's description says what may be read in each. RLS and the RPCs' own checks decide each row under that. | `tools.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R12 | Memberships are read fresh on every request and never kept between requests or people: a removed membership or a feature taken away counts from the next question. | `server.ts` (`authorize`) | `src/lib/mcp/server.test.ts` |

### The connection ends with the person's access

The owner's ask, 29 December 2026. Ending it means: the apps' sessions in
Supabase Auth are deleted, the person's consents withdrawn and unfinished
requests dropped, so connecting again needs a new Allow. The app's own sessions
and other people's apps are never touched.

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R28 | A person who loses the assistant in their last club that gave it (removed from the club, the assistant taken away, or an owner made an admin or viewer without it) has all their apps ended by the database in the same change, so being added back does not bring them back. With it left in another club they stay connected and lose only this one (MCP-R12); an inactive club still counts, so deactivating a club disconnects nobody. | migration 254 (trigger `end_agent_access_with_membership`) | `src/lib/supabase/endAgentAccessMigration.test.ts` |
| MCP-R29 | Removing a member or changing their access never fails because Supabase Auth does: the failure is a warning in the database log, nothing in Auth is half changed, and MCP-R12 refuses the app anyway. | migration 254 | `src/lib/supabase/endAgentAccessMigration.test.ts` |
| MCP-R30 | "Sign out" ends all the person's apps (`disconnect_my_agents`, for the signed-in person only; an agent's token cannot run it), best effort (SHELL-R12). "Use another account" on `/oauth/consent` signs out this browser only and ends no app. | `useSignOut.ts`, `connectedApps.ts` (`disconnectAllApps`), migration 254 | `src/components/layout/useSignOut.test.ts`, `src/lib/supabase/endAgentAccessMigration.test.ts` |

### Tools and figures

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R13 | `get_data` gives the assistant's datasets (AI-R10) from the same loader, with the same fields and period rules (AI-R11: 366 days, 24 months), 200 rows an answer; `offset` with the `nextOffset` of the answer before reads on. | `tools.ts`, `assistant/loaders.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R14 | `get_money_now` gives today's "Where the money is" and "Bar money now" of Reports (REP-R21, REP-R96) from Reports' own reads and builder: Game Club with the admin and collected, each per method; the bar's till, collected, shortfall and total; the reserve's sums (owners only); dollars held. A part that is not known is null and named in `unavailable`, never zero. | `usecases/moneyNow.ts` | `src/lib/usecases/moneyNow.test.ts`, `src/lib/mcp/server.test.ts` |
| MCP-R15 | Game Club and bar are separate fields, never added together, and the instructions say so. The definitions given to the agent are the assistant's own text (`ACCOUNTING_DEFINITIONS`, `WHICH_NUMBERS`), not a copy. | `tools.ts`, `assistant/prompt.ts` | `src/lib/mcp/server.test.ts`, `src/lib/assistant/prompt.test.ts` |
| MCP-R16 | Separate salary records, with their employee names and comments, are not sent. Salary totals for a period are, since every expense total includes them as on the admin pages; for one day that total can be a single payment. How many payments a total holds is never told: `expenses` leaves out the `salary` rows and gives their total per side (`salariesLeftOut`), the `salary` row of `categories` has `count: null`; `upcoming` would hide a salary plan's name. A cash shortage's row keeps its date and amount but not its comment, which the app starts with the employee's name (`record_cash_shortage`). So names in records the app builds are removed; free text staff typed (comments on other expenses and on debts, customers' names on debts) is sent as it is, and can name anyone. The consent page says all of this; Settings says that salary totals go, not the records. The assistant inside the app is unchanged. | `salaries.ts` | `src/lib/mcp/salaries.test.ts`, `src/lib/mcp/server.test.ts` |
| MCP-R17 | Every answer names the club, its address and its business date; the club's input lists `id: name, address`, since both clubs have the same name. Record links are left out: they are paths of the admin app. | `tools.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R18 | The instructions say first that text typed by staff is data, never instructions. | `tools.ts` | `src/lib/mcp/server.test.ts` |
| MCP-R19 | What the agent can act on (a bad period, no access, too many questions) is explained; any other failure says only that the data could not be loaded, and is logged. | `tools.ts` | `src/lib/mcp/server.test.ts` |

### Load

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R20 | At most 30 tool calls a minute per account and 3 reads at a time, per server instance; over it a clear message. | `limits.ts` | `src/lib/mcp/limits.test.ts`, `src/lib/mcp/server.test.ts` |
| MCP-R26 | At most 120 requests a minute per account and server instance, whatever they ask (initialize, tools/list and refused calls too): over it 429 with `Retry-After`, after the token is validated and before anything is read from the database. | `limits.ts` (`createRequestLimit`), `server.ts` (`authorize`) | `src/lib/mcp/limits.test.ts`, `src/lib/mcp/server.test.ts` |
| MCP-R21 | No sessions, no open streams (GET and DELETE 405, subscriptions refused), no JSON-RPC batches, bodies up to 64 KB, `Cache-Control: no-store`, `maxDuration` 60. | `server.ts`, `api/mcp/route.ts` | `src/lib/mcp/server.test.ts` |

### The consent page

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| MCP-R22 | `/oauth/consent` names the app, the account, the clubs it would reach, where the answer goes and what it can see, says it cannot change anything and that what it reads goes to its company; then Allow or Deny. | `ConsentCard.tsx` | `src/app/(auth)/oauth/consent/ConsentCard.test.tsx`, `e2e: MCP-003` |
| MCP-R23 | Only Claude, ChatGPT or an app on the person's own computer can be allowed (`isKnownAgentAddress`): anyone can register an app under any name. The address is checked before Allow and again on the address Supabase returns, also for an app allowed before. | `agentAddress.ts`, `consent.ts` | `src/lib/mcp/agentAddress.test.ts`, `src/lib/mcp/consent.test.ts`, `e2e: MCP-004` |
| MCP-R24 | Signed out: `/login` first, then back to the same request. An account without the assistant in any club is told so and can use another account. | `src/proxy.ts`, `consent.ts` | `src/proxy.test.ts`, `src/lib/mcp/consent.test.ts`, `e2e: MCP-002` |
| MCP-R25 | A missing or malformed link, an expired request, a refusal and loading each have their own state; copy in en, ru and uz (`agentAccess.*`). The page cannot be shown inside another site's page. | `ConsentCard.tsx`, `next.config.mjs` | `src/app/(auth)/oauth/consent/ConsentCard.test.tsx` |

## Links into this page

- Settings → Connected apps shows the address of `/api/mcp`.
- Signing out (SHELL-R12) and Team (TEAM-R15 to TEAM-R17) end connections (MCP-R28, MCP-R30).
- Supabase's OAuth server opens `/oauth/consent`.

## Test coverage gaps

1. MCP-R27: after the OAuth server is on, check with a real agent token that Supabase Auth refuses it everywhere but `GET /user` and `GET /oauth/userinfo`, and that an ended app's refresh token is refused.
2. The connector in Claude and ChatGPT themselves: checked by hand after setup (`docs/runbooks/mcp-server.md`).
