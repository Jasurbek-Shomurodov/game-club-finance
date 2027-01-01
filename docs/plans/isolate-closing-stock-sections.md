# Closing Stock stays usable when one section fails

## Goal

A Square admin's Windows PC shows the route error card on Closing Stock in Edge and Chrome (1 January 2027). `client_errors` holds a
`RangeError` with no script of ours in its stack, while an error thrown by our code does record its place. The error comes as the
day's rows appear. Code put into the page by something on that PC is suspected, not proven, and we cannot reproduce it. So:

1. A failing section must not take the count form down.
2. The next record must say what failed: the section, the kind of error, and whose code it was.

## Slice 1 (the only one)

### Sections

- A small error boundary component shared by pages (`src/components/layout/SectionBoundary.tsx` or where the guide places it): renders a fallback, reports the
  error once with the section's name, and tries again when its `resetKey` changes. It must not catch anything silently.
- Closing Stock wraps separately, with its state and handlers staying in `ClosingStockPage` above the boundaries so no typed count is lost:
  - the headline figures; the stock glance; the ingredients section; each dialog: fallback is a one-line note (dialogs: closed, with an error toast or note, and able to open again);
  - the picture cards: fallback is the count table for this visit, with a one-line note. The saved view choice is not changed;
  - the count table: fallback is a note asking to reload.
- Cards and table must share nothing that would make the table fail with the cards (product pictures included: in the fallback table they are left out).
- Saving, drafts, the leave guard, validation and every figure behave as before.
- Header actions and the save button stay outside every boundary.

### Recording

- New migration, next free number, additive only: nullable columns on `client_errors` for `section`, `reason` and `outside text[]`, and a new
  function `record_browser_error(...)` taking the old values plus these. Same rules as 270: definer, fixed `search_path`, `authenticated` only,
  every shape checked, the shared 200-a-day cap, the 90-day clean-up. `record_client_error` stays, for tabs still open on the old code.
- `section`: one of a fixed list. `reason`: a fixed code matched against the browser engines' own fixed messages
  (`stack_overflow`, `invalid_date`, `invalid_time_zone`, `invalid_locale`, `invalid_array_length`, `invalid_string_length`, `invalid_digits`, `out_of_memory`, `dom_node_missing`,
  otherwise null), for Chrome, Safari and Firefox. The message itself is never kept.
- `outside`: at most 10 stack places that are not ours, each reduced to a kind (`extension`, `other_site`, `inline`, `native`), the host only for `extension` and `other_site` (no path or query), and
  the function name only when it is a plain identifier of at most 40 characters. Nothing else of the line is kept.
- A stack that is empty or has no readable line is recorded as such, so "no stack" can be told from "someone else's stack".

### Tests

- Boundary: fallback, one report, retry on `resetKey`.
- Closing Stock: cards that throw give the table with typed counts kept, and the day can still be saved; the glance, ingredients and a dialog that throw leave the form working.
- Record: each reason for the three engines; extension, injected, native and mixed stacks; messages, queries, paths and values never kept.
- Migration in PGlite, as `clientErrorsMigration.test.ts` does.
- `e2e/`: a script that makes the picture cards throw endless recursion from outside our code; the count is entered in the table and saved, and the record names the section, the reason and the outside code.

### Requirements files

`docs/modules/bar-closing-stock.md` (new requirements), `docs/modules/shell.md` (SHELL-R64), `docs/agents/database.md`.

## Keep

Nothing else changes on the page: layout, skeletons, copy, permissions, figures. New copy in all three languages.
