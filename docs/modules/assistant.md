# AI Assistant: requirements

| | |
|---|---|
| Routes | `/assistant` (no query parameters); API `POST /api/assistant` (chat, streamed), `GET /api/assistant/usage` (quota badge) |
| Area and nav | Overview; sidebar item "AI Assistant" |
| Who | Members with the `assistant` feature (`src/lib/permissions.ts`): owners always; admins and viewers only when granted (not in their defaults). Within the chat, the datasets offered follow the member's other features (`allowedDatasets`). The assistant only reads data |
| Code | `src/app/(dashboard)/assistant/` (`AssistantPage.tsx`, `AssistantSkeleton.tsx`, `loading.tsx`); `src/components/assistant/AssistantMarkdown.tsx`, `AssistantChart`; `src/app/api/assistant/route.ts`, `usage/route.ts`; `src/lib/assistant/*` (`handler`, `access`, `datasets`, `loaders`, `tools`, `links`, `markdownLinks`, `ranges`, `prompt`, `excel`, `chartSpec`, `dailyCap`); the money dataset reads through `src/lib/usecases/moneyReport.ts` (`loadMoneyReport` with the Reports page's options, dollar amounts and collected-money marks included, so its money is Reports': decision D4, 14 Dec 2026); the stock dataset reads through `src/lib/usecases/inventory.ts` (`loadStockProducts`); the outlook's reserve is `buildReserveView` over Owner Profit's read, else `loadReserve` (`src/lib/usecases/reserve.ts`, read as the Reserve page reads it: a failed read is an outlook gap, never a partial sum, D5); package `hoggish-assistant` (`useAssistantChat`, server handler, Supabase quota store); `src/lib/supabase/memberships.ts` (`fetchClubMembershipAccess`, the access check's membership read) |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Let the owner ask questions about the selected club's money and stock in plain language and get answers, charts and Excel files built from the same calculations as the rest of the app.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| AI-R01 | `PageHeader` titled "AI Assistant"; meta badges for the model in use (provider as tooltip) and, when quota-tracked, "questions left" (danger at 0, warning on fallback models, success otherwise); a "New chat" button once the conversation has messages. | `AssistantPage.tsx` | `e2e: NAV-004` (title only) |
| AI-R02 | Empty conversation shows an `EmptyState` card ("Ask about your club") with suggested-question buttons; tapping one asks it. | `AssistantPage.tsx` | gap |
| AI-R03 | Suggested questions are `profit, compare, products, excel, stock, debts, checks, upcoming, review, afford`, each shown only when the member can read every dataset it needs (`SUGGESTION_DATASETS`, `allowedDatasets`). | `AssistantPage.tsx`, `datasets.ts` | gap |
| AI-R04 | User messages are right-aligned bubbles (line breaks kept); answers are cards rendered as Markdown (`AssistantMarkdown`), with a spinner and status while pending ("Thinking", "Reading data", "Preparing Excel"), "stopped" when stopped, and Excel files as download buttons. The view scrolls to the newest message. | `AssistantPage.tsx` | gap |
| AI-R05 | A ```` ```chart ```` block in an answer is drawn as a line or bar chart when its spec is valid (`parseChartSpec`); an invalid or still-streaming block draws nothing, never raw JSON. | `AssistantMarkdown.tsx`, `chartSpec.ts` | `src/lib/assistant/chartSpec.test.ts` |
| AI-R06 | Sticky question form above the bottom nav: auto-growing multi-line `Textarea` (3 rows, grows to 240 px then scrolls, `maxLength` = library `maxMessageChars`), Send button (disabled when empty or no club), Stop button while busy. Below it: quota detail, context-window use, and the disclaimer "The assistant only reads data and can make mistakes...". | `AssistantPage.tsx` | gap |

### Behaviour and data

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| AI-R07 | Enter sends, Shift+Enter makes a new line, IME composition never sends. Blank text, a busy chat or no selected club sends nothing. | `AssistantPage.tsx` | gap |
| AI-R08 | Switching club starts a new conversation; each request carries `{ clubId, locale }`. | `AssistantPage.tsx` | gap |
| AI-R09 | The model reads data only through two tools: `get_data` (one dataset) and `export_excel` (up to the export limit of datasets in one .xlsx, one sheet each, every row). No tool writes or asks for confirmation. | `tools.ts`, `excel.ts` | `src/lib/assistant/tools.test.ts`, `src/lib/assistant/excel.test.ts` |
| AI-R10 | Datasets: summary, money, daily, monthly, categories, expenses, product_sales, checks, upcoming, outlook, stock, debts. Each is built from the canonical calculations (`buildFinancialAnalysis`, money report, `buildMoneyChecks`, `buildUpcomingPayments`, ...), per side, never one combined game club plus bar figure. The money dataset (and the outlook's money left) is Reports' report for the range, read through `loadMoneyReport` with Reports' options: dollar expenses take their dollars and the expenses collected money paid are marked, so its dollars and each day's money per method are Reports' (decision D4, 14 Dec 2026; held by the agreement test). The debts dataset reads through `loadDebtRecords` (`usecases/debts.ts`), the same ledger the Debts page reads; what it says is owed is held to the Debts page's outstanding total by the agreement test. The stock dataset reads the catalog through `loadStockProducts` (`usecases/inventory.ts`); its low rows, and product_sales' units, sales and cost, are held to the Dashboard, Telegram and Products' sales read by the agreement test. | `datasets.ts`, `loaders.ts`, `prompt.ts`, `usecases/debts.ts`, `usecases/inventory.ts` | `src/lib/assistant/datasets.test.ts`, `src/lib/assistant/loaders.test.ts`, `src/lib/assistant/prompt.test.ts`, `src/lib/usecases/agreement.test.ts` |
| AI-R11 | Periods resolve against the club's business date (`serverTodayIso` with its start hour): missing bounds default to the current business month, the end never passes today, at most 366 days; trends at most 24 months; month datasets use the month `from` falls in. Bad periods return a tool error the model can act on. | `ranges.ts`, `handler.ts` | `src/lib/assistant/ranges.test.ts` |
| AI-R12 | Outlook ("can we afford it") lists forecast, still due, money left, owner withdrawals and the reserve (its UZS account, the Reserve page's `sumsHeld`); a part the member cannot read, that failed, or is not set up is marked as missing with its reason, never silently zero. | `datasets.ts`, `loaders.ts`, `src/lib/usecases/reserve.ts` | `src/lib/assistant/loaders.test.ts`, `src/lib/usecases/agreement.test.ts` |
| AI-R23 | The system prompt gives the bar's three figures the names every screen uses (14 Dec 2026, docs/plans/one-bar-use-case.md): "Bar profit" (barProfit = sales − bar cost, already net of shortages charged to staff, − bar expenses − the bar's shortages repaid from salary, migration 228; game club profit likewise less its own), "Bar left for <period>" (barMoneyLeft, the money dataset's bar row left) and "In the bar till now" (everything since 1 December 2026, `BAR_BALANCE_START`, plus the bar profit the owner carried over from November, COL-R71, not only the period), says they differ mostly by stock bought but not sold yet, and never to call one by another's name; the outlook tool and its metric label call barMoneyLeft the bar's "Bar left for" the month. | `src/lib/assistant/prompt.ts`, `tools.ts`, `messages` (`assistant.metrics.barMoneyLeft`) | `src/lib/assistant/prompt.test.ts` |
| AI-R24 | Bar shortages charged to staff (docs/plans/shortage-charge-bar-cost-credit.md, migration 228): the summary and daily datasets give `barChargedToStaff` (the stock rows' `charge_credit`, what charges took off bar cost; `barCost` is already net of it) and, one per side, `gameClubSalaryRepaidShortages` and `barSalaryRepaidShortages` (the shortage part of debt repaid from salary, a salary cost in that side's profit on the repayment date). The system prompt explains both and says neither is cash: they never change collected money, money left or the money dataset. Labels in en/ru/uz under `assistant.columns` and `assistant.metrics`. | `datasets.ts` (`summaryTable`, `dailyTable`), `prompt.ts`, `calculations/financialAnalysis.ts` (`DailyAnalysisRow`) | `src/lib/assistant/datasets.test.ts`, `src/lib/assistant/prompt.test.ts` |
| AI-R25 | QR payments (CASH-R71 to R73, migrations 243 and 244): once the period has a QR amount the summary gives `qrPayments`, a part of `computers`, and the money dataset `qrCollected` in the row of the method that holds them (Terminal); without one neither exists. What they are, and that they are never added a second time, is told to the model only for a club with a start date (`hasQr`); every other club's instructions and tool descriptions are as before the field. | `datasets.ts`, `prompt.ts` (`assistantContextPrompt`), `tools.ts` (`QR_DATASET_HELP`), `access.ts` | `src/lib/assistant/datasets.test.ts`, `src/lib/assistant/prompt.test.ts`, `src/lib/assistant/tools.test.ts` |
| AI-R26 | The stock dataset says what each product's stock and low-stock level are counted in (`unit`: pcs, or g and ml of an ingredient, migration 263). The MCP server's `get_data` gives the same table. Added 30 Dec 2026. | `stockTable` in `src/lib/assistant/datasets.ts` | `src/lib/assistant/datasets.test.ts` |
| AI-R13 | Provider: the library chooses the models from the API keys alone (`assistantModels`, task `chat`): free Gemini, then Groq; Claude, which costs money, only when its key is the only one. A key set on the deployment means its service may be sent club finances; a missing key leaves the service out, and with none it is `NOT_CONFIGURED`. No other setting chooses a provider or model (owner's decision, 1 Jan 2027; before it Claude was the default, and free Gemini and Groq each needed an opt-in). Paid models are capped per day (`ASSISTANT_DAILY_REQUEST_LIMIT`, default 300, 0 = off), counted in the club time zone; counts stored via the Supabase quota store (best effort). | `handler.ts` (`assistantProvider`), `dailyCap.ts`, package `hoggish-assistant` (`assistantModels`) | `src/app/api/assistant/route.test.ts`, `src/app/api/assistant/usage/route.test.ts`, `src/lib/assistant/dailyCap.test.ts` |
| AI-R14 | `GET /api/assistant/usage` returns today's quota (`questionsLeft`, current model remaining/limit, fallback flag, `resetsAt`) or `{ quota: null }` when not tracked; the page shows "resets in H h M min". | `usage/route.ts` | `src/app/api/assistant/usage/route.test.ts` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| AI-R15 | Each dataset hands the model record links built with `detailLinks` (`datasetLinks`, `moneyCheckLinks`, `upcomingLinks`, `outlookLinks`), at most 40, per-day links only for periods up to 31 days, and only to pages the member may open. | `links.ts` | `src/lib/assistant/links.test.ts` |
| AI-R16 | In answers, a link is clickable only when it is an internal path in `ASSISTANT_LINK_PATHS` (`/financial-analysis`, `/reports`, both money details, `/daily-report`, `/money-taken`, `/products`, `/debts`, `/reserve`) and `canAccessPath` allows it; https links stay as the written Markdown; anything else (API, sign-in, `javascript:`, protocol-relative) becomes its label. | `markdownLinks.ts`, `AssistantPage.tsx` | `src/lib/assistant/markdownLinks.test.ts` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| AI-R17 | The API authenticates with `auth.getUser()` (anonymous: UNAUTHORIZED), validates `clubId` (uuid) and `locale` (INVALID_REQUEST), and requires a membership in that club with the `assistant` feature (FORBIDDEN otherwise). | `access.ts` | `src/app/api/assistant/route.test.ts` |
| AI-R18 | Every read uses the member's own server client for the requested `club_id`, so RLS authorizes each row; the tool only accepts datasets the member may read, even if the model asks for others. | `access.ts`, `tools.ts`, `datasets.ts` | `src/app/api/assistant/route.test.ts`, `src/lib/assistant/datasets.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| AI-R19 | Route placeholder `AssistantSkeleton`: the empty-chat card with suggestion pills over the question box and send button. | `AssistantSkeleton.tsx`, `loading.tsx` | `e2e: NAV-004` (skeleton gone, no error) |
| AI-R20 | A failed answer shows a danger `InlineAlert` with a translated error (UNAUTHORIZED, INVALID_REQUEST, FORBIDDEN, NOT_CONFIGURED, BUSY, REFUSED, TOO_LONG, SERVER_ERROR, NETWORK); the newest one offers Retry, which asks the last question again. | `AssistantPage.tsx` | gap |
| AI-R21 | Only the newest answer is a polite live region, busy while streaming. | `AssistantPage.tsx` | gap |
| AI-R22 | Numbers in the UI use the app locale (`formatNumber`); money in answers and Excel is whole UZS with translated headers and typed money/date cells; replies and copy in en, ru, uz. | `AssistantPage.tsx`, `excel.ts`, `i18n.ts` | `src/lib/assistant/excel.test.ts`, `src/lib/assistant/datasets.test.ts` |

## Links into this page

- Sidebar "AI Assistant" and the command palette. No page links here with parameters.

## Test coverage gaps

1. AI-R20 error and Retry: component test with a mocked `useAssistantChat` returning an errored entry; Retry resends the last question.
2. AI-R07 send rules: component test for Enter, Shift+Enter, IME composition and blank input.
3. AI-R03 suggestions per access: component test that a member without `reports` or plans data does not see "afford" or "review".
4. AI-R08 club switch starts a new chat: component test that changing `selectedClubId` calls `newChat`.
5. AI-R02, R04, R06, R21: component tests for the empty state, message rendering, file download buttons, auto-grow and live region.
6. AI-R01 quota badge tones: component test for 0 left (danger), fallback (warning) and normal.
