# Admin colour: direction B (club blue, bar stays orange)

Approved by the owner on 8 December 2026 from the review and mockups
(artifact "Admin color plan"). The premium minimal language stays: ink
buttons, quiet surfaces, loud numbers. Colour gets four jobs: the accent (where
you are), the business (club, bar, PlayStation), the money pile, and the state.

## Goal and user flow

No new screens or flows. The owner opens the same pages and can tell at a
glance: which page is current (blue), which business a figure or series
belongs to (club blue, bar orange, PlayStation pink), which pile money sits in
(with the admin teal, collected green, reserve purple) and what state a record
is in (green, yellow, red, teal, grey).

Review findings this fixes:

1. The game club has no hue: club charts and heatmaps are ink and grey.
2. The current page, tabs, selection and focus are ink or grey.
3. Every positive income figure is green, so green no longer means profit.
4. Dark `danger`, `orange` and `warning` are nearly one colour (ΔE 23 to 28);
   light `orange` and `warning` are ΔE 21 (3.5 for deuteranopia).
5. Purple is the reserve, the first chart category and the PlayStation line.
6. Money piles on Reports are three identical grey tiles.
7. `info` badges, most icon chips and every avatar are grey.
8. The reserve's "paid from reserve" meter is red though nothing is wrong.

## Placement

No page gains or loses a section. Changes are in the design system
(`globals.css`, `tailwind.config.ts`, `PresentationFoundation`, `ChartCard`)
and in the tone or colour a page passes to a foundation component.

## Architecture

- No routes, API, state or calculation changes.
- Tokens (RGB triplets, three blocks in `globals.css`: `:root`, the
  `prefers-color-scheme: dark` block, `:root[data-theme="dark"]`; keep the two
  dark blocks identical) and Tailwind scales `[50, 100, 500, 600, 700]`:

| Scale | Role | Light 50 / 100 / 500 / 600 / 700 | Dark 50 / 100 / 500 / 600 / 700 |
|---|---|---|---|
| `accent` (new) | current thing, game club | 238 243 255 / 219 230 254 / 37 99 235 / 29 78 216 / 30 64 175 | 18 28 48 / 24 40 72 / 96 150 250 / 130 172 252 / 176 204 255 |
| `info` (new) | informational, money with the admin | 234 247 248 / 207 238 240 / 14 148 164 / 11 112 126 / 14 90 102 | 14 34 37 / 18 50 55 / 45 190 205 / 94 210 222 / 153 230 238 |
| `pink` (new) | PlayStation | 253 240 246 / 250 220 233 / 201 58 120 / 168 40 98 / 136 30 78 | 44 20 32 / 64 26 44 / 217 87 143 / 236 130 176 / 246 176 206 |
| `orange` | the bar | 255 244 236 / 255 228 208 / 232 104 20 / 176 76 12 / 146 62 10 | 41 25 15 / 60 35 19 / 247 134 56 / 251 153 84 / 253 190 142 |
| `warning` | needs attention (amber becomes yellow) | 254 249 225 / 252 240 184 / 186 138 0 / 128 96 0 / 104 78 0 | 36 31 12 / 54 46 16 / 234 200 90 / 234 200 90 / 245 222 150 |
| `danger` | money out (dark only changes) | unchanged | 42 20 22 / 62 28 30 / (400) 240 100 104 / 244 108 112 / 250 128 130 / 253 176 176 |

  `success`, `purple`, `gray`, `primary` (ink) and light `danger` do not change.
  Light `warning-500` was darkened from 214 158 0 to 186 138 0 (3.1:1 on a
  card instead of 2.4:1); every `*-500` a chart draws is at least 3:1 on a
  card in both themes.
- Categorical chart hues are saturated (the owner asked for more colour), and
  each slot's dark value is a lighter version of the same hue (within 1 degree
  of hue angle). They avoid only the colours that share charts with
  categories: `accent-500`, `orange-500`, `success-500`, `danger-500`,
  `purple-500`, `pink-500`, `warning-500` and `gray-400` ("other"). Info teal
  is a badge and icon-chip colour only, never a chart series, so the teal
  category may sit near it (not identical). Measured in both themes: every
  `viz-*` is at least 11.8 CIEDE2000 from those colours (rose against pink in
  light, 12.4 against danger in dark), at least 14.4 from each other (teal
  against cerulean), and 3:1 on a card; `toneContrast.test.ts` asserts 11.5,
  14 and 3:1. Some pairs come much closer under colour blindness, so a
  category is always named beside its colour. Fixed order (light / dark):
  `viz-1` teal 16 159 178 / 110 207 224, `viz-2` magenta 196 38 212 /
  226 108 240, `viz-3` lime 128 141 44 / 148 171 9, `viz-4` cerulean
  11 122 168 / 24 183 250, `viz-5` rose 245 86 141 / 254 134 168, then for the
  seven-hue Financial Analysis view `viz-6` moss 67 114 80 / 114 148 121 and
  `viz-7` wine 136 76 95 / 173 127 140. The tail still folds into grey.
- `tone.ts`: add `club` (accent scale), `info` (info scale) and `playstation`
  (pink scale). `bar`, `reserve`, `success`, `danger`, `warning`, `neutral`
  and `primary` (ink) keep their names. `Badge`: `info` uses the info scale;
  add `club`. `MetricCard`/`IconChip`/`Card` accept the new tones through the
  shared `Tone` type.
- `chartColors`: add `club` (`accent-500`), `bar` (`orange-500`) and
  `playstation` (no `info`: info teal is never a chart series); `primary` becomes `accent-500` in slice 3 ("the lead series
  is the accent"). `orange` stays as an alias of `bar`.

## Data model

None. No migration.

## Design rules

- Buttons stay ink (`Button variant="primary"` unchanged). The accent is for
  the current page, the selected thing, focus, links and the game club.
- Colour comes only through tones, Badge variants and `chartColors`; no page
  writes an `accent-*`, `info-*` or `pink-*` class directly unless a
  foundation component has no prop for it, in which case the variant is added.
- Never colour alone: info, warning and pile colours always sit beside an icon
  and a label. Blue and purple, and orange and yellow, are never two series of
  one chart (they are weak pairs for red-green colour blindness).
- Text shades (600 on a card, 700 on a 50 fill) are at least 4.5:1 in both
  themes; a unit test asserts it from `globals.css`.
- Skeletons keep their shape; no locale copy changes are expected. If a slice
  does change copy, all three locale files change together.

## Tests

- New `src/components/PresentationFoundation/toneContrast.test.ts`: parses the
  three token blocks of `globals.css` and asserts, per tone and theme, 600 on
  `surface` ≥ 4.5, 600 on its own 50 ≥ 4.5, 700 on 50 ≥ 4.5, and that the two
  dark blocks are identical.
- Existing `variants.test.tsx`, `MetricCard.test.tsx`, `donutSlices.test.ts`
  and any snapshot naming a colour are updated.
- `e2e/` is not expected to change (no route, copy or flow change).

## Module requirements

Colour is presentation; figures, formulas, filters, links, permissions and
states of every module are kept. Seven module files mention a colour
(`collected`, `owner-profit`, `bar-stock-purchase`, `financial-analysis`,
`monthly-report`, `bar-write-offs`, `salaries`): each slice reads the ones for
the pages it touches and, where a requirement names a colour that changes,
edits that requirement in the same commit. `docs/modules/salaries.md` has
another thread's uncommitted edits: do not touch it until that work is
committed.

## Slices

1. **Tokens and tones.** `globals.css`, `tailwind.config.ts`, `tone.ts`,
   `Badge.tsx`, `ChartCard.tsx` (new `chartColors` keys and the categorical
   order only; `primary` stays ink here), the contrast test, `DESIGN.md`
   sections 1, 2 and 11, the PresentationFoundation `README.md`. No page file
   changes. Visible result: warning turns yellow, dark red separates from
   orange, info badges turn teal, chart categories take the new order.
2. **Shell.** Accent for the current thing: `Sidebar`, `BottomNav`,
   `SectionTabs`/`NavTab`, `SegmentedControl` selected markers where they use
   an ink line or ring, selected cards (`Tappable` `selected`), focus rings
   (`ring-primary-500` becomes the accent across the foundation), links, the
   navigation progress line, `::selection`. Buttons and body text stay ink.
   Read `docs/modules/shell.md` first.
3. **Businesses in charts and headline cards.** `chartColors.primary` becomes
   the accent; every one of its uses is checked (club series stay as the
   lead; a non-club use such as the salary base or the balance line keeps
   making sense as the lead series). Club heatmaps, weekday bars and margin
   rings use the club colour. Headline `MetricCard`s on Dashboard, Daily cash
   and the money-details pages: `accent="club"`, `"playstation"`, `"bar"` on
   the icon; plain income figures in the default (ink) tone; green only for
   profit, money left and rises. The PlayStation series is pink everywhere.
   Payment methods get fixed colours (cash teal `viz-1`, terminal magenta
   `viz-2`, card lime `viz-3`, PlayStation pink) through one shared map,
   `paymentMethodColors` in `src/components/dashboard/ChartCard.tsx`.
4. **Money piles, statuses, people.** Reports "where the money is" and the
   collected and reserve pages: `info` for money with the admin, `success` for
   collected, `reserve` for the reserve, on icon chips. The reserve's
   "paid from reserve" meter uses the reserve purple, the remainder green.
   Status badges on debts, salaries and team use success / warning / danger /
   info / neutral consistently. `Avatar` gains a `tint` chosen from the name
   (five soft tints from existing scales) for people.

Each slice leaves `main` working and ships by itself. Slices 2 to 4 are
UI-only; the reviewer runs on slice 1 (it changes tokens every page reads)
and on slice 3 (it changes what colour amounts take).

## Risks and open questions

- The shared checkout has another thread's uncommitted salaries work; the
  builder must not touch those files and the shipper stages only this plan's
  files.
- `text-primary-*` and `ring-primary-*` are used widely for ink; the accent is
  introduced beside them, not by redefining `primary`.
- The Telegram report image has its own palette and is not part of this plan.
