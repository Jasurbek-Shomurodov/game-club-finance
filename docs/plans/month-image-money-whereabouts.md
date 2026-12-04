# Month image: where the money is, with collected money

## Goal and user flow

The owner looks at the "ИТОГИ МЕСЯЦА" image of the daily Telegram report and
wants to see the collected money there too (4 December 2026). Today the three
places of Reports' "Where the money is" (with the admin, collected, in the
reserve) appear only in the album caption. The month image gets them as its
first card, with what happened to collected money this month.

## Placement

Bot area, the month image only (`buildMonthlyFinanceReportSvg` in
`src/lib/telegram/dailyFinanceReportImage.ts`). No page, route, translation or
skeleton. The caption and the text report are unchanged.

## Architecture

- `DailyFinanceReportInput` (`src/lib/telegram/dailyFinanceReport.ts`) already
  carries `moneyWhereabouts?: MoneyWhereabouts` (kassa, collected,
  reserveSums, reserveUsd, totalSums), built from `rows.collectedMoves` and
  `rows.reserveHoldings`. Add one optional field next to it,
  `collectedMoney?: { collected: number; spent: number; toReserve: number }`
  (Game Club money only, the same moves and the same exclusion of the bar line
  that `moneyWhereabouts.collected` uses), filled from the existing
  `summarizeCollectedMoney(rows.collectedMoves)` in
  `src/lib/calculations/collectedMoney.ts`. Read that function first and reuse
  its totals; do not write a new formula. If it lacks a needed total, add it
  there with a unit test. Invariant to test:
  `collected − spent − toReserve = moneyWhereabouts.collected`.
- No new database read: `collectedMoves` is already fetched.

## Design

A new card "ГДЕ ДЕНЬГИ" at the top of the month image, above
"ДЕНЬГИ ЗА МЕСЯЦ", drawn only when `moneyWhereabouts` is present (when it is
absent the image is exactly as today). Built from the file's existing pieces
(`card`, `monthMoneyTile`, `iconTile`, `moneyText`, `compactMoney`, the
existing colours and glyphs); no new palette.

- Heading "ГДЕ ДЕНЬГИ", right-aligned muted note "на конец дня".
- A share bar like the one in `monthMoneySection`: the three places' parts of
  `totalSums` (positive parts only).
- Four tiles in one row:
  1. `У АДМИНИСТРАТОРА`: `kassa`, footer "в кассе".
  2. `СОБРАНО`: `collected`, footer "у инкассатора".
  3. `В РЕЗЕРВЕ`: `reserveSums`, footer `+ $N` (`formatDollars`) when
     `reserveUsd` is not zero, else "резерв владельцев".
  4. `ВСЕГО ДЕНЕГ`: `totalSums`, footer "без долларов" when there are
     dollars, else "в трёх местах".
- Under the tiles, when `collectedMoney` is present, one inset line
  "СОБРАННЫЕ ДЕНЬГИ ЗА МЕСЯЦ" with three figures: `Собрано` (collected),
  `Потрачено` (spent), `В резерв` (toReserve), then `Осталось` =
  `moneyWhereabouts.collected`.
- Negative amounts go through the existing formatters (the image already
  swaps the minus sign for a dash the font has, `drawableReportSvg`).
- All text Russian, amounts with space separators + `UZS` as the other tiles.

Do not redesign the other sections.

## Tests

- `src/lib/telegram/dailyFinanceReportImage.test.ts`: the month SVG shows the
  card, its four amounts and the collected line when the input has
  whereabouts; shows `+ $N` only with dollars; is byte-identical to today's
  layout when `moneyWhereabouts` is absent; every character is drawable by the
  bundled font (extend the existing coverage test's input).
- `src/lib/telegram/dailyFinanceReport.test.ts`: `collectedMoney` is filled
  from the moves and satisfies the invariant; absent when the moves are.
- No `e2e/` change.

## Module requirements (`docs/modules/telegram-report.md`)

- **Changed** TG-R34: the month image opens with "ГДЕ ДЕНЬГИ" (with the admin,
  collected, in the reserve, total, and the month's collected / spent / moved
  to reserve) when the whereabouts could be read.
- **Changed** TG-R16: images draw a negative amount with an en dash, because
  the bundled Noto Sans files have no minus sign (`drawableReportSvg`,
  already in the tree).
- Kept: TG-R33 (caption) and everything else.
- Runbook `docs/runbooks/telegram-report.md`: one short paragraph under
  "Caption: where the money is".

## Slices

1. All of the above in one commit.

## Risks

- Taller month image; Telegram accepts it (the image is already about
  1600 × 3000).
