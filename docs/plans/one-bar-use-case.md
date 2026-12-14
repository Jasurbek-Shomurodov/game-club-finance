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
