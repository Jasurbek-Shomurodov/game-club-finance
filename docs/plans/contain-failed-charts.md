# A failed chart must not take the page down

## Goal

On 1 January 2027 a Square admin could not open the Bar page: the route error card ("Что-то пошло не так") showed even
after a reload, while the page opened elsewhere. Blocking the on-demand script files in a local production build,
the donut's among them, gives the same screen, and its Retry never recovers, because React keeps the failed import.
That this happened in the admin's browser is inferred: errors in browsers are recorded nowhere.

1. A chart whose file fails to load leaves a short note in its own place; the rest of the page works.
2. Retry on the error card reloads the page.
3. Errors in the admin app's browsers are recorded, without personal or money data, long enough to look at later
   (Vercel keeps its logs for one hour).

## Slice 1 (the only one)

### Charts

- `src/components/charts/lazyChart.tsx`: a wrapper over `next/dynamic` (`ssr: false`, the caller's `loading` kept) for
  every chart loaded on demand. Its loader tries the import once more after a short pause, then resolves to a small
  "chart did not load" note and records the error (source `chart`). It never rejects.
- next/dynamic options must be an object literal at the `dynamic()` call, and `import()` must stay literal at the call site:
  check how Next 16 treats a wrapper (`node_modules/next/dist/docs/`) and, if a wrapper breaks that, keep `dynamic()` at
  each call site and wrap only the loader (`loadChart(() => import(...))`).
- Use it at every `dynamic()` under `src` that loads a chart, `ReserveExplorer` and `AssistantChart` included, whatever its form.
  A failed preload (`FinancialAnalysisPage`) stays harmless.
- The note is plain text in the existing muted style, in all three languages.

### Error card

- `src/app/(dashboard)/error.tsx`: Retry calls `window.location.reload()`; the error is recorded once (source `page`).
  Look and copy stay.

### Recording

- Migration, next free number: table `client_errors` (`id`, `created_at`, `source` in `page`/`chart`, `page`, `name`, `digest`, `chunk`,
  `frames text[]`, `browser`). RLS on, no policies, no grants to `anon` or `authenticated`.
- `record_client_error(...)`, security definer, fixed `search_path`, execute for `authenticated` only. It checks every value's
  shape and length, keeps at most 200 rows in any 24 hours for the whole app (further ones are dropped quietly), and deletes rows older than 90 days.
- `src/lib/clientErrors.ts`, pure and tested: builds the record from an allowlist. Never the error's message, a query
  string, a user, a club, or anything typed. `page` is the path only, with ids in it masked; `name` is an identifier;
  `chunk` and `frames` are our own script file names with line and column, taken by pattern; `browser` is the name,
  major version and system.
- The sender never throws, never blocks the screen, and sends the same record once per page load.

### Tests

- The loader: success, success on the second try, failure gives the note and one record, never a rejection.
- The record: a message, query string, ids, e-mail addresses and amounts never get through; Chrome, Edge, Safari and Firefox stacks.
- The migration in PGlite, as its neighbours do: refused to `anon`, no direct read or write by `authenticated`, bad shapes, the cap, the clean-up.
- `e2e/`: with the donut's file blocked, Closing Stock opens with its products and the note, and no error card.

### Requirements files

- `docs/modules/bar-closing-stock.md`: CLS-R06 or a new requirement for a chart that does not load.
- `docs/modules/shell.md`: new requirements for the error card's Retry and for what is recorded and what never is.
- `docs/agents/database.md`: the new table and function.

## Keep

Every figure, loading shimmer and chart behaves as before. Another thread has unfinished changes in
`src/lib/telegram/terminalReports/` and `scripts/terminal-report-read-test.ts`: do not touch them.
