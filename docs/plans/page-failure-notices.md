# The owner hears when a page fails for someone

From the architecture review of 1 January 2027, step 4. Errors are kept in `client_errors`, but nobody is told: on that day the owner
learned of a failing Bar page from an admin. One slice.

## What happens

- When a page, or a section of it, fails in someone's browser, every owner of that club who linked Telegram **and switched this on** gets one
  private message from the payments bot (`docs/runbooks/payments-bot.md`, the same token and private chat as `/payments`). Never a group.
- **Off until the owner switches it on**: a switch "Tell me when a page fails" in Settings → Telegram, shown only once the account is linked. It is the person's own
  setting, not the club's. Nothing is ever sent to an owner who did not turn it on.
- Text in Russian, an emoji at the start of each line: which page (its Russian name in the app), whether the whole page or a part of it failed, the club, who it happened to
  (name and role), the browser and the time in the club's time zone. No amounts, no error text, nothing typed. Names are escaped as the other notices do.
- At most one message per club and page on one business date for a part of it and one for the whole page, however many people or reloads.

## How

- The browser reports the failure as today (`reportClientError`, unchanged rules on what is kept: no person, club or message in `client_errors`), then asks a new route,
  for example `POST /api/page-failures`, to tell the owners. Fire and forget, never throws, the same once-per-page-load rule. The shell knows the selected club; the report runs outside
  React too, so read it from where the shell keeps it (or find a simpler sound way). Chart-file failures (`source: 'chart'`) are not announced.
- The route follows `/api/activity`: `auth.getUser()`, strict body validation (the page must be one of the app's own known pages, the section one of the known names), membership of the club checked,
  name and role read on the server and never taken from the body, the sending in `after()`. Deduplication is claimed in the database before sending, so two requests at once send one message; a send that failed for everyone releases the claim.
- **Migration `page_failure_notices`**, additive only: the switch on `owner_telegram_links` (`not null default false`) with a way for the signed-in owner to read and change only their own
  row's switch, following how that table is protected today; a small claims table (club, page, business date, created_at; no person), RLS on, no browser access, old rows cleaned up by the claim function; a service-only function giving
  the linked owners of a club who have it on. Manifest regenerated. Before the migration is applied, or when the bot is not configured, everything else works and the switch is not shown.
- Settings card, its skeleton and states as the module file asks; copy in en, ru and uz.
- Docs: `docs/modules/settings.md`, `docs/modules/shell.md` (SHELL-R64), `docs/agents/database.md`, `docs/runbooks/payments-bot.md`, QA cases.

## Tests

Migration in PGlite (who may change the switch, dedupe under two claims, no browser access to claims, default off); the route (signed out, not a member, unknown page, off by default, one message for two requests, names escaped); the message text; the client
helper; the Settings switch. No test and no script sends a real message.
