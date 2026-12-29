# Page modules and their requirements

Every admin page (and the public site, the shell and the Telegram report) is a
**module**. Each module has one file here that lists everything the page must
keep doing: what it shows, the formula behind every figure, its filters and
period rules, its actions and forms, who may see and do what, and where every
tappable thing leads.

These files exist so a redesign can change how a page looks without losing
what it does. `docs/agents/system-design.md` says where a feature goes;
these files say what each page already promises.

## The rule

1. **Before a UI or UX change** to a page, read its module file.
2. **A change keeps every requirement** of the module unless the user asked to
   change that behaviour. Moving a figure, restyling a card or merging two
   sections is fine; dropping a filter, a link, a figure, a permission check or
   a state is not.
3. **A change of behaviour updates the module file in the same commit**: edit
   the requirement, add a new one with the next free ID, or mark a removed one
   `Removed (<date>, <reason>)`. IDs are stable and never reused or renumbered.
4. **A new requirement names its test**, or says `gap` in the Covered by column.
   Closing a gap means adding the test and replacing `gap` with its name.
5. The reviewer checks a page diff against the page's module file.

## Modules

| Area | Module file | Routes | ID prefix |
|---|---|---|---|
| Shell | [shell.md](shell.md) | layout, sidebar, top bar, club switch, command palette, permissions | `SHELL` |
| Overview | [dashboard.md](dashboard.md) | `/dashboard` | `DASH` |
| Overview | [financial-analysis.md](financial-analysis.md) | `/financial-analysis` | `FA` |
| Overview | [assistant.md](assistant.md) | `/assistant` | `AI` |
| Overview | [money-details.md](money-details.md) | `/game-club-money-details`, `/bar-money-details` | `MD` |
| Every day | [daily-cash.md](daily-cash.md) | `/daily-cash` | `CASH` |
| Bar | [bar-closing-stock.md](bar-closing-stock.md) | `/closing-stock` | `CLS` |
| Bar | [bar-write-offs.md](bar-write-offs.md) | `/write-offs` | `WO` |
| Bar | [bar-stock-purchase.md](bar-stock-purchase.md) | `/stock-purchase` | `PUR` |
| Bar | [bar-products.md](bar-products.md) | `/products` | `PROD` |
| Bar | [bar-promotions.md](bar-promotions.md) | `/promotions` | `PROMO` |
| Money | [reports.md](reports.md) | `/reports` (closeout, write-offs view) | `REP` |
| Money | [collected.md](collected.md) | `/collected` | `COL` |
| Money | [daily-report.md](daily-report.md) | `/daily-report` | `DR` |
| Money | [monthly-report.md](monthly-report.md) | `/monthly-report` | `MR` |
| Money | [debts.md](debts.md) | `/debts` | `DEBT` |
| Owner | [owner-profit.md](owner-profit.md) | `/money-taken`, `/money-taken/history` | `OWN` |
| Owner | [reserve.md](reserve.md) | `/reserve` | `RES` |
| People | [salaries.md](salaries.md) | `/salaries/employees`, `/salaries/operations`, `/salaries/history` | `SAL` |
| Manage | [team.md](team.md) | `/team` | `TEAM` |
| Manage | [history.md](history.md) | `/history` | `HIST` |
| Manage | [settings.md](settings.md) | `/settings` | `SET` |
| Manage | [showcase-admin.md](showcase-admin.md) | `/showcase`, `/showcase/games`, `/showcase/google`, `/showcase/brand` | `SHOW` |
| Manage | [test-checklist.md](test-checklist.md) | `/test-checklist` | `TCHK` |
| Public | [public-site.md](public-site.md) | `pixelgaming.uz`: `/`, `/club/*`, `/brand`, `/prices`, `/privacy` | `PUB` |
| Agents | [mcp.md](mcp.md) | `/api/mcp`, `/oauth/consent` | `MCP` |
| Bot | [telegram-report.md](telegram-report.md) | daily PNG report, cron, delivery | `TG` |

Redirect-only routes (`/expense`, `/expenses`, `/balance`, `/income`) are
listed in [shell.md](shell.md).

## File shape

Every module file follows [_template.md](_template.md). Requirement IDs are
`<PREFIX>-R<NN>` (for example `DASH-R07`), so they never clash with the QA
catalog IDs (`DASH-001`) in `.claude/skills/qa/references/cases.md`.

The **Covered by** column names one or more of:

- a unit test file, `src/lib/calculations/dashboardMetrics.test.ts`
- a browser test, `e2e: DASH-001` (the test of that name in `e2e/p0.spec.mjs`)
- a manual QA case, `qa: DASH-003`
- `gap` when nothing checks it yet

## Findings

[findings-2026-11-30.md](findings-2026-11-30.md) lists the bugs, untappable
figures and stale QA cases found while writing these files.
