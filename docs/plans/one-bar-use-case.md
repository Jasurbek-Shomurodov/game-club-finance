# One bar use case

Owner, 14 Dec 2026 (second message of the day, with screenshots): "what about
bar money left here? ... Why did you not use the same use case everywhere.
BarUseCase for example".

What he sees for December (Square):

- Dashboard: Sankey "Bar profit 3.3m", donut "Profit kept 3 273 611", tile
  "Bar money left 1 589 862".
- Reports: "In the bar till now 3 653 353", under it "Bar left for December
  2026: 1 589 862".
- Bar money details: "Bar money left 1 589 862", "In the bar till now
  3 653 353".

The three numbers are three definitions and every screen computes each of
them the same (the agreement tests hold them equal):

- **Bar profit** = bar sales − cost of the goods sold − bar expenses
  (accounting, `docs/agents/domain-finance.md`).
- **Bar left for the period** = bar sales − stock bought − expenses the bar
  paid − the bar's net deposits into the reserve (cash).
- **In the bar till now** = the running balance since 1 July 2026
  (`get_collection_balances(...).bar.till`).

3 273 611 − 1 589 862 = 1 683 749 = stock bought (6 606 638) − cost of goods
sold (4 922 889): stock bought in December and not sold yet. Nothing on any
screen says so, the formulas live in several functions
(`calculateBarMoney`, `calculateBarMoneyLeft`, `buildClubMoney`,
`calculateDashboardTotals`, `buildMoneyReport`, `monthlyReport`,
`summarizeMoneyDetailRows`, `financialAnalysis`, the Telegram figures) and the
names differ per screen ("Bar money left", "Bar cash left", "Bar left",
"Profit kept"). That is what this plan ends.

## Goal

1. One pure function computes every bar figure of a period and one use case
   loads it; every screen, API route, the Telegram report, the owner bot and
   the assistant take their bar figures from it. No other code holds a bar
   formula, and a guard test fails if one appears.
2. The same three names on every screen, in en, ru and uz.
3. Wherever profit and money left are both in view, a short bridge shows how
   one becomes the other, ending in the exact figure shown.

No figure changes value. No migration.

## Architecture

### `src/lib/calculations/barSummary.ts` (pure, tested)

`buildBarSummary(input)` over a period's rows (the same rows the surfaces read
today: saved stock counts/totals, stock purchases, expenses, reserve moves,
and whatever `buildClubMoney` needs for cost of goods sold) returns one
object, every number rounded once with `roundMoney`:

- `sales`, `goodsCost` (cost of goods sold), `expenses` (bar expenses as
  profit counts them), `profit`
- `purchases` (stock bought, from `STOCK_PURCHASE_DEDUCTION_START_DATE`),
  `paidByBar` (expenses the bar paid, reserve-paid and collected rules exactly
  as `calculateBarMoneyLeft` and `buildMoneyReport` apply them today),
  `reserveNet` (the bar's net deposits into the reserve), `moneyLeft`
- `bridge`: ordered lines from `profit` to `moneyLeft`, each with a key and a
  signed amount, zero lines left out except the first and last:
  `profit`, `stockNotSold` (−(purchases − goodsCost); positive when more was
  sold than bought: `soldFromEarlierStock`), `reservePaidExpenses` (+, counted
  in profit, not paid by the bar), `reserveNet` (−), any other term the two
  definitions differ by (find them by reading both formulas; name each), and
  `moneyLeft`. Invariant, tested with a property-style test over generated
  rows: the bridge's amounts sum to `moneyLeft` exactly (after rounding, put
  any sub-tiyin residue into the largest line, never a hidden "other").

The existing `calculateBarMoney`, `calculateBarMoneyLeft`, `sumBarSales`,
`sumStockPurchaseCost` and the bar part of `buildClubMoney` become private
steps of this file (or are called only from it). The day variants (a day's
bar left on Reports, REP-R89, which leaves out collected-paid spending by the
owner's rule of 12 Dec; the day sheet; the Daily Report) are the same function
over one day's rows with a documented option for that rule, not a second
formula.

### `src/lib/usecases/bar.ts`

`loadBarSummary(db, clubId, { from, to }, businessToday)` → `{ period:
BarSummary, tillNow: number | null }`, reading through the existing
repositories (`periodLedgers`, `moneyDetails`, `loadBarTillNow`). Client is an
argument, so the browser, the server, the cron and the assistant call it the
same way. `loadBarTillNow` moves here (re-exported from `moneyWhereabouts.ts`
if that keeps the diff small).

### Every consumer delegates

Each of these takes its bar fields from `buildBarSummary` (called directly in
calculations, or through `loadBarSummary`), keeping its own result shape so
pages do not churn: `buildClubMoney`, `calculateDashboardTotals`,
`calculateFinancialReportTotals`, `buildMoneyReport` (period and days),
`monthlyReport`, `moneyDetails`/`summarizeMoneyDetailRows` (the bar page's
headline is `summary.moneyLeft` of the range, the day rows stay the list),
`financialAnalysis`/`analysisSeries`/`sankeyDrill`, `ownerProfitView` where it
computes in TypeScript (the SQL `bar.earned` stays and is held equal by the
agreement test), `telegramReportFigures`, the assistant datasets, `closingStock.ts`
if it computes a bar figure. The builder greps `barProfit`, `barCashLeft`,
`barLeft`, `barMoneyLeft`, `costOfGoodsSold`, `bar_income`, `calculateBarMoney`
and confirms each hit either delegates or only displays.

### Guard

`src/lib/architecture.guard.test.ts` gains a rule: the bar primitives
(`calculateBarMoney`, `calculateBarMoneyLeft`, `sumBarSales`,
`sumStockPurchaseCost`) are imported only inside `calculations/barSummary.ts`
(and their own tests), with no allowance; add the matching ESLint
restricted-import entry beside the existing figure rule.

## UI and copy

One namespace `bar` in `en.json`, `ru.json`, `uz.json`, used by every screen
that names these figures (remove the per-page duplicates that named the same
figure differently; keep keys that name other things):

| Key | en | ru | uz |
|---|---|---|---|
| `bar.profit` | Bar profit | Прибыль бара | Bar foydasi |
| `bar.profitHint` | Sales minus the cost of the goods sold and bar expenses | Продажи минус себестоимость проданного и расходы бара | Savdo minus sotilgan tovar tannarxi va bar xarajatlari |
| `bar.leftForPeriod` | Bar left for {period} | Остаток бара за {period} | {period} uchun bar qoldig‘i |
| `bar.leftHint` | Sales minus stock bought and what the bar paid | Продажи минус закупки товара и оплаты из денег бара | Savdo minus tovar xaridi va bar pulidan to‘lovlar |
| `bar.tillNow` | In the bar till now | В кассе бара сейчас | Hozir bar kassasida |
| `bar.tillHint` | Everything since 1 July 2026, not only this period | Всё с 1 июля 2026, а не только за этот период | Faqat shu davr emas, 2026-yil 1-iyuldan beri hammasi |
| `bar.bridge.title` | From profit to money left | От прибыли к остатку | Foydadan qoldiqqa |
| `bar.bridge.stockNotSold` | Stock bought, not sold yet | Куплено, но ещё не продано | Sotib olingan, hali sotilmagan |
| `bar.bridge.soldFromEarlierStock` | Sold from earlier stock | Продано из прежних запасов | Avvalgi zaxiradan sotilgan |
| `bar.bridge.reservePaidExpenses` | Bar expenses the reserve paid | Расходы бара, оплаченные из резерва | Jamg‘armadan to‘langan bar xarajatlari |
| `bar.bridge.reserveNet` | Put into the reserve | Отложено в резерв | Jamg‘armaga qo‘yilgan |

Surfaces:

- **Dashboard** bar card: the tile "Bar money left" becomes
  `bar.leftForPeriod` (the selected month's name), with `bar.tillNow` as its
  helper line when the selected month is the running month (from
  `loadBarSummary`, hidden when unknown); the Sankey node and the donut row
  "Profit kept" read `bar.profit`. Under the bar Sankey a compact
  `BarBridge` (new shared component in `src/components/bar/BarBridge.tsx`,
  built from PresentationFoundation rows like the till breakdown's list, with
  `BarBridgeSkeleton`): the bridge lines ending in the tile's figure. The tile
  keeps its link to the bar money details.
- **Bar money details**: headline label `bar.leftForPeriod` with the range;
  the `tillNow` line (MD-R23) keeps its place; the same `BarBridge` under the
  three cards, starting from `bar.profit` (which the page did not show before).
- **Reports**: card unchanged in figures (REP-R78, REP-R14), labels from the
  `bar` namespace; `BarTillBreakdownModal`'s period part shows the bridge
  above its link to the period's details.
- **Monthly Report, Daily Report, Financial Analysis, Telegram, assistant
  prompt**: only the names, where they name these figures (Telegram stays
  Russian with its emoji lines; "Остаток бара за месяц" and "Прибыль бара").
  Update the assistant's prompt/tool descriptions to the three definitions.

Tappability: bridge lines link where a ledger exists (`detailLinks.ts`: stock
purchases of the range, bar expenses, the reserve's bar moves); plain
otherwise. Skeletons follow each layout change.

## Tests

- `barSummary.test.ts`: the formulas against today's functions on the golden
  club (same values to the tiyin), the bridge invariant, day option, empty
  period.
- `usecases/bar.test.ts`: `loadBarSummary` over the stub client; failed till
  read gives `tillNow: null` and still the period.
- `usecases/agreement.test.ts`: one block "the bar": profit, left for the
  period and till now from `loadBarSummary` equal the Dashboard, Reports,
  bar money details, Monthly Report, Financial Analysis, owner profit
  (`bar.earned`), the Telegram report and the assistant on the agreement club,
  and the bridge sums to money left.
- The guard rule above.
- `e2e/`: update specs that read a renamed label.

## Module requirements

Edit, same commit: `dashboard.md` (tile and Sankey names, new requirement for
the bridge and the till helper), `money-details.md` (headline name, new
requirement for the bridge), `reports.md` (REP-R14, REP-R78, REP-R88 wording;
the modal's bridge), `monthly-report.md`, `daily-report.md`,
`financial-analysis.md`, `telegram-report.md`, `assistant.md` where a name
changes. `docs/agents/domain-finance.md` gets a "Bar: three figures" section
with the definitions and the bridge; `docs/agents/architecture.md` names
`usecases/bar.ts` as the one home.

## Slices

1. **The use case, delegation, guard and agreement test.** No visible change.
2. **Names and the bridge** on every surface.

## Risks

- Slice 1 must move no number: any expected literal that changes by more than
  float residue is a bug; stop and report it.
- The day rule of REP-R89 (collected-paid spending left out of a day's bar
  left) and the period rule differ on purpose; keep both through the one
  function's option and say so in its doc.
- Telegram text changes are names only; nothing is sent from a local check.

## Slice 3: from the period's bar left to the till now

Owner, 14 Dec 2026 (third message): "still different why? 3 653 353 what is
1 589 862?" Reports' card shows "In the bar till now 3 653 353" over "Bar left
for December 2026: 1 589 862", the bar money details page shows the same pair,
and nothing says how one becomes the other. The existing till dialog explains
the till from 1 July 2026, not from the period.

### Goal

Wherever "In the bar till now" and "Bar left for {period}" are both in view, a
second bridge, "From {period} to the till now", in plain lines that sum
exactly to the till figure shown:

| Key | Line | Sign |
|---|---|---|
| `carriedIn` | In the till before {period start} | + (the till as of the day before `from`; left out when `from` is on or before `BAR_BALANCE_START`) |
| `periodLeft` | Bar left for {period} | the figure shown beside it (`BarSummary.moneyLeft`) |
| `collectedPaid` | Paid from collected money, not from the till | + |
| `reserveNotFromTill` | any part of the period rule's reserve/expense terms the till does not count (name each term found by reading both rules) | ± |
| `uncountedPurchases` | Stock bought after the last counted day | + |
| `withdrawals` | Taken by the owner from the till | − |
| `collected` | Collected from the bar till | − |
| `afterPeriod` | After {period end} | ± (only when `to` is before the business today: the till's movement after the period) |
| `other` | Other (the till's floor at zero and cap) | ± only when a whole sum or more, as `barTillBreakdown` does |
| `tillNow` | In the bar till now | the card's figure |

### Architecture (no migration)

- `get_collection_balances(club, date)` and `get_bar_till_breakdown(club, date)`
  both take a date. The period's till flows are
  `flows(min(to, today)) − flows(from − 1 day)`, the carried-in till is
  `get_collection_balances(club, from − 1).bar.till`, and the after-period part
  is `till(today) − till(to)`. Read both through the existing readers
  (`fetchBarTillBreakdown`, `fetchCollectionBalances`).
- Pure `buildBarTillBridge(input)` in `src/lib/calculations/barSummary.ts` (or a
  sibling file imported only by it and the use case) takes the period's
  `BarSummary`, the two flow snapshots, the carried-in till and the till now,
  and returns the ordered signed lines. Invariant, with a generated-rows test:
  the lines sum to `tillNow` exactly; zero lines are left out except
  `periodLeft` and `tillNow`. Derive the middle terms by reading the till rule
  (`barTillBreakdown.ts`, migrations 204, 205, 217, 219) against the period rule
  (`buildBarSummary`); whatever the named lines do not explain goes to `other`,
  never hidden inside another line.
- `loadBarSummary` returns it as `tillBridge` (null when the till is unknown,
  the breakdown RPC is missing, or a read fails; the period still loads). It is
  the only reader; no page computes a line.
- Agreement test: on the agreement club the bridge's first-to-last sum equals
  `tillNow`, `periodLeft` equals every surface's bar left, and `tillNow` equals
  Reports' card.

### UI

- `BarBridge` gains a variant (or a sibling `BarTillBridge` in the same folder,
  same row component and skeleton) with these labels under `bar.tillBridge.*`
  in en, ru and uz (ru: "Было в кассе до {date}", "Остаток бара за {period}",
  "Оплачено из собранных денег, не из кассы", "Куплено после последнего
  подсчёта", "Взято владельцем из кассы", "Собрано из кассы бара", "После
  {date}", "Прочее", "В кассе бара сейчас"; title "От остатка за {period} к
  кассе сейчас"; uz and en to match).
- Shown on: Reports' bar till dialog (above the since-July list, which stays,
  REP-R88), the bar money details page under the profit bridge (MD-R24 stays),
  and the Dashboard's bar card in the running month under its till line.
- Links: `collected` to the collected page's bar lines of the range,
  `carriedIn` and `tillNow` plain, others as `barBridgeLinks` already maps
  where a ledger exists; dropped for a member without access.
- Skeletons follow; new requirement IDs in `reports.md`, `money-details.md`,
  `dashboard.md`; "Bar: three figures" in `domain-finance.md` gains the second
  bridge.

## Slice 4: the bar till takes stock purchases off the day they are bought

Owner, 14 Dec 2026: "It should take too, why not taking? Correct it
everywhere we show." Today "In the bar till now" adds back stock purchases
dated after the bar's last counted day (migration 205,
`bar_till_cap_balances`), so on 14 Dec it read 3 653 353 while 2 063 490 of
cash purchases entered that day had already left the till.

### Rule

- **Shown till** (every surface that shows "In the bar till now": Reports'
  card and the Money whereabouts "Bar till" line, the bar till dialog and its
  since-July list, the bar money details line, the Dashboard's line, both
  bridges, the Telegram report and the owner bot if they show it, the
  assistant): every stock purchase not paid from collected money is taken off
  on its own date, counted day or not. No "bought after the last count" line
  anywhere. The figure is still floored and capped as today except for that
  add-back.
- **Collecting** (the Collect form's per-day offer, the owner bot's bar
  amount limit, `assert_method_never_negative` for the bar): keep 205's rule
  unchanged, so money from earlier counted days can still be collected while
  today's count is open (the owner's choice of 3 Dec,
  docs/plans/bar-money-collection.md). Where the Collect form shows a figure
  next to the shown till, label it as what can be collected, not as the till.
  If the research shows the shown till and the collect offer cannot be
  separated without replacing the collect functions, stop and report.

### Architecture

- A new numbered migration: a read-only function for the shown till (the bar
  till per day from `method_daily_balances` without the add-back, with the
  same floor and cap) and `get_collection_balances` returning it as
  `bar.till` while the collect paths keep reading `bar_till_cap_balances`;
  `get_bar_till_breakdown` stops adding `purchases_uncounted` to the till
  (keep the field in its reply as 0 or drop its line in TypeScript), whichever
  is the smallest, same-signature change. Signature and grants kept;
  regenerate the manifest.
- TypeScript: `barTillBreakdown`, `barTillBridge` (drop `uncountedPurchases`),
  their tests, the agreement test, copy in en/ru/uz, module files (REP-R88,
  REP-R95, MD-R23, MD-R25, DASH-R51, DASH-R52, the Collect form's module),
  `docs/agents/domain-finance.md`.
- PGlite tests for the migration: a club with an open day's purchase shows
  the till less that purchase, while the Collect offer for an earlier counted
  day is unchanged.
