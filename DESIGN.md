# DESIGN.md: Game Club Finance

The design system in one file, in the DESIGN.md layout coding agents already
know. It describes what exists; it does not replace the sources of truth:

- tokens: `src/app/globals.css`, `tailwind.config.ts`
- tone vocabulary: `src/components/PresentationFoundation/tone.ts`
- components: `src/components/PresentationFoundation/README.md`
- where things go, tappability, motion: `docs/agents/system-design.md`

If this file and a source disagree, the source wins; fix this file.

## 1. Visual theme and atmosphere

Premium minimal, the one design language shared by all of the owner's apps
since 29 November 2026 (finance-app `docs/design-language.md` is the shared
spec; this file maps it onto this repo). A finance tool an owner opens every
morning: calm, dense without being cramped, the same in three languages and
two themes.

- **Ink on a warm cream canvas.** Off-white `#fffdf8` cards with a warm
  hairline and a soft, wide shadow float on a `#f7f3eb` canvas; greys are
  warm (stone, not zinc), and text and primary buttons are a warm near-black.
  Dark mode is the same roles on a neutral near-black (`#0a0a0a` canvas,
  `#141414` cards), white ink and white primary buttons.
- **Quiet surfaces, loud numbers.** Cards are plain; the figure is the loudest
  thing on the screen, bold and tight with tabular digits.
- **Colour means something or it is not used.** Colour has four jobs: the
  accent (where you are: the current page, the selected thing, focus, links),
  the business (the game club blue, the bar orange, PlayStation pink), the
  money pile (with the admin teal, collected green, the reserve purple) and the
  state (green done or money in, yellow needs attention, red money out, teal
  information, grey nothing). Buttons stay ink (black, white in dark).
- **Two themes from one set of class names.** Components never branch on the
  theme.
- The public site (`src/app/(public)`, `src/components/showcase`) is a separate,
  always-dark look with its own stylesheet (`showcase.css`), in the same
  language on a neutral near-black: `#0a0a0a` canvas, `#141414` cards,
  `#27272a` hairlines, bold tight white display headings, micro-label
  eyebrows, and the booking call to action inverted (white fill, ink label,
  `.cta-arrow`). Violet is only a small accent; lime only means "open now",
  prices and savings; photos carry the rest of the colour. The other rules in
  this file are for the admin app.

## 2. Colour palette and roles

Tokens are RGB triplets (`--c-*`) used through Tailwind classes. Never write a
hex value, `white`, `black` or a raw Tailwind palette (`slate`, `emerald`).
The design-language role is given for each, so the other apps' names map.

| Role (design language) | Class family | Light | Dark |
|---|---|---|---|
| Page background (`--background`) | `bg-gray-50` | `250 250 250` | `10 10 10` |
| Card surface (`--card`) | `bg-surface` | `255 255 255` | `20 20 20` |
| Muted panel, track, hover (`--muted`) | `bg-gray-100` | `244 244 245` | `28 28 31` |
| Marker raised out of a track (segmented control, scrubber thumb) | `bg-raised` | `255 255 255` | `58 58 63` |
| Hairline border (`--border`) | `border-gray-200` | `229 229 229` | `39 39 42` |
| Field border (`--input`) | `border-gray-300` | `217 217 220` | `63 63 70` |
| Body text, ink (`--foreground`) | `text-gray-950` / `900` | `10 10 10` | `250 250 250` |
| Muted text and micro-labels (`--muted-foreground`) | `text-gray-500` | `95 95 102` | `161 161 170` |
| Icons, placeholders only | `text-gray-400` | `161 161 170` | `113 113 122` |
| Primary buttons = ink (`--primary`) | `primary-500`..`700` | `10 10 10` / `0 0 0` | `250 250 250` |
| Text on a filled button (`--primary-foreground`) | `text-on-accent` | `255 255 255` | `10 10 10` |
| Accent: current page, selected, focus, links; the game club | `accent-600` (fills `accent-500`) | `29 78 216` | `130 172 252` |
| Information; money still with the admin | `info-600` | `11 112 126` | `94 210 222` |
| Money in, profit (`--positive`) | `success-600` | `29 122 82` | `76 195 138` |
| Money out, loss, debt (`--negative`) | `danger-600` | `196 38 44` | `250 128 130` |
| Needs attention (`--caution`), yellow | `warning-600` (fills `warning-500`) | `128 96 0` | `234 200 90` |
| The bar | `orange-600` | `176 76 12` | `251 153 84` |
| PlayStation | `pink-600` | `168 40 98` | `236 130 176` |
| Owner reserve | `purple-600` | `106 72 224` | `176 159 250` |
| Auth brand panel | `bg-panel` / `text-on-panel` | `10 10 10` / white | same |

Every hue scale has `50`, `100`, `500`, `600`, `700` (`danger` also `400`):
`50` is the tint behind a chip or badge, `100` its hairline, `500` a solid
fill (a meter, a dot, a chart series), `600` text on a card, `700` text on
the `50` tint.

`primary-50`/`100` are neutral tints (`244`/`228` light, `35`/`44` dark) and
`200`..`400` a zinc ramp, so older `primary-*` classes read as ink and grey.
`primary` is not the accent: the blue for the current thing is `accent`, and
`text-primary-*` keeps meaning ink. New code says what it means:
`toneClasses.primary` (ink), `toneClasses.club` (accent blue), `bg-gray-100`
(muted fill).

Where the accent marks the current thing (the foundation and the shell draw
it; pages do not write `accent-*`):

| Thing | Look |
|---|---|
| Open page in the sidebar, highlighted command-palette row, chosen `ChoiceList` row | `accent-50` fill, ink label, `accent-600` icon or radio |
| Current bottom-bar tab | icon in `accent-600` on an `accent-50` pill, ink label |
| Current section tab | `accent-600` underline, ink label |
| Selected card or filter (`selected`, `Checkbox variant="card"`, an active `FilterMenu`) | 1px `accent-600` ring and hairline |
| Keyboard focus | `ring-accent-500` (4.9:1 on the light canvas, 6.8:1 on the dark one; at least 3:1 on canvas and card, `toneContrast.test.ts`); a field's border and soft halo |
| Text link | `TextLink`: `accent-600`, underlined |
| Navigation progress line, selected text | `accent-500` line; `accent-100` fill with `accent-700` text |

Stays ink: buttons, body text and labels, the solid chip of a chosen filter
(`SegmentedControl variant="chips"`), the chosen day or month in the date
pickers, the raised marker of a `solid`/`soft` track, `NumberedSteps`
progress and the phone top bar's club tile.

Measured contrast: muted text is 6.1:1 on the canvas and 6.3:1 on a card in
light, 7.7:1 and 7.2:1 in dark; ink is 19.8:1 and 17.7:1. Every hue's `600`
reads at 4.5:1 or more on a card and on its own `50`, and its `700` on its
`50`, in both themes; `src/components/PresentationFoundation/toneContrast.test.ts`
measures it from `globals.css` and checks the two dark blocks stay identical.

Rules:

- Pick a **tone**, not a colour: `neutral`, `primary` (ink), `club`, `info`,
  `success`, `danger`, `warning`, `bar`, `playstation`, `reserve`
  (`tone.ts`). `IconChip tone`, `MetricCard accent`, `Card tone` and `Badge
  variant` (`info`, `club`, …) take it. Pages do not write `accent-*`,
  `info-*` or `pink-*` classes; a missing prop becomes a variant.
- Never colour alone: an info, warning or money-pile colour sits beside an
  icon and a label.
- Blue and purple, and orange and yellow, are never two series of one chart
  (weak pairs for red-green colour blindness).
- `text-gray-400` is for icons and placeholders. Text a person reads is
  `text-gray-500` or darker (4.5:1 in both themes).
- Charts use `chartColors` and `categoricalColors` from
  `src/components/dashboard/ChartCard.tsx`. Businesses have fixed colours:
  `chartColors.club` (accent blue), `chartColors.bar` (orange; `orange` is the
  same), `chartColors.playstation` (pink). Info teal is a badge and
  icon-chip colour only, never a chart series. Categories take five
  saturated hues in a fixed order (`viz-1`..`viz-5`: teal, magenta, lime,
  cerulean, rose); the tail folds into grey "other". Financial Analysis,
  which names seven categories, adds `viz-6` moss and `viz-7` wine
  (`extendedCategoricalColors`). Each dark value is a lighter version of the
  same hue. In both themes every `viz-*` is at least 11.5 CIEDE2000 from the
  colours that share charts with categories (`*-500` of accent, orange, pink,
  success, danger, warning, purple, and grey "other"), at least 14 from each
  other, and 3:1 on a card; the teal category may sit near info teal. Some
  pairs come much closer under colour blindness, so a category is always
  named beside its colour. Every `*-500` a chart draws is 3:1 on a card too. The
  lead series is the accent: `chartColors.primary` (`accent-500`) for a chart
  that is not about one business (a salary base, a balance held, a running
  total); a game club series says `chartColors.club`. One business per chart.
- Each business has one colour everywhere: the game club blue, the bar orange,
  PlayStation pink, in every series, legend chip, tooltip swatch, end-of-line
  pill, heatmap, weekday bar and margin ring that is about it, and as the
  `accent` of its headline card's icon tile. Green means profit, money left or
  a rise; red means money out, debt, loss or a fall; a plain income figure is
  ink, and its card's sparkline takes the business colour.
- Payment methods have fixed colours (`paymentMethodColors` in `ChartCard.tsx`;
  `toPaymentMethodSlices` builds a donut from them): cash teal (`viz-1`),
  terminal magenta (`viz-2`), card lime (`viz-3`), PlayStation pink. A method
  keeps its colour whatever its share.
- New debts in the income charts are wine (`viz-7`): the shortfall beside them
  is red, and yellow would sit beside the bar's orange.
- Where a chart needs a colour that is not a business or a state, it takes a
  categorical hue, never purple beside blue nor yellow beside orange: bar
  expenses in the daily flow are magenta (`viz-2`, as goods cost and sales
  are already orange there), owner withdrawals and salary bonuses teal
  (`viz-1`; a withdrawal is not a loss), and the years compared are grey,
  cerulean, teal and magenta with the newest year in the side's own colour.
- Money left is green for both businesses: the bar's line is dashed, or its
  column lighter (55%), where the game club's is beside it.
- Sankey flows: money in and profit kept green, spending a faint red (money
  out, `danger-500` at 16%), a loss a much stronger red (42%). Never yellow.
  Measured on a card: spending 1.25:1, a loss 1.86:1 in light and 2.07:1 in
  dark, and a loss 1.48:1 (light) and 1.66:1 (dark) against spending; the
  nodes and their labels carry the names.
- New debts keep wine in every Sankey; where the same Sankey names a seventh
  category, that category (which would also be wine) turns grey
  (`drillNodeColor(…, debtsShown)`).
- Report totals (daily and monthly report): income figures ink, profit and
  cash left green (red below zero), money out red; every card's icon tile
  carries its business (`club` or `bar`).
- Money piles: each place money sits has one colour, on its icon
  (`IconChip`, `MetricCard`/`AmountCard`/`StatTile` `accent`) and on a meter
  where one exists: with the admin `info` (teal), collected `success`
  (green), the reserve `reserve` (purple). Game Club and bar lines inside a
  pile carry their business (`StatTileRow accent`: `club`, `bar`); payment
  methods take `paymentMethodColors` where a swatch is drawn. The figures stay
  ink (red below zero; money still held by the collector keeps the warning
  tone). The reserve's split bar: paid from the reserve purple (spending on
  purpose, not a loss), returned grey, still in the reserve green.
- Statuses: one `Badge` mapping on every page. Paid, active, done `success`;
  partly paid, needs attention, pending `warning` (a loan, which is owed
  back); unpaid, overdue, blocked `danger` (a debt past 30 days, a fine);
  informational `info` (a bonus or KPI row, upcoming, carry-over, an
  exchange, a role); inactive, archived, deleted, an absence `neutral`. A
  count beside a heading is `neutral`; a marker that is not a state ("You",
  a club's name) is `outline`. `InlineAlert` takes the same tones, `info`
  on the teal surface.
- People: an `Avatar` for a person takes `tint`, a soft colour picked from
  the name by a stable hash (one of accent, info, pink, purple, orange: the
  50 fill, 700 text, 100 ring), so the same person has the same colour in
  debts, salaries, team, settings and the sidebar. Products are shown by
  `ProductImage`: their photo, or a drawn tile that stays neutral grey (a
  product kind is not a meaning, so it takes no hue).
- A control a page draws itself takes its focus ring from the foundation
  (`focusRingClassName`, `focusRingInsetClassName`, `highlightRingClassName`
  for a day a link points at), never a ring of its own.

## 3. Typography

- Family: **Onest** (Latin and Cyrillic), variable weight, `font-sans`.
- Type tokens (`globals.css`): `--type-display-xl` 40–64px (landing and setup
  headings), `--type-page` 24–30px (page titles outside the top bar),
  `--type-display` 20–24px (card, panel and dialog titles), `--type-stat`
  24–30px (key figures), `--type-label` 11px (micro-labels). Use them as
  `text-[length:var(--type-page)]`.
- Display headings and figures are **bold and tight**: `display-tight`
  (700, `--tracking-display` −0.025em).
- **Micro-labels** are required for eyebrows, key-figure labels, table headers
  and navigation group headings: `micro-label` (11px, uppercase, 0.08em
  tracking, weight 600, `gray-500`). They are the one place type goes under
  12px; running text never does.
- Body scale: 12 (`text-xs`), 13 (small buttons and chips only), 14, 16, 18,
  20, 24, 30, 36 px.
- Money: `tabular-nums`, thousands separated by spaces (`1 000 000`), the unit
  (`сум` / `so'm` / `UZS` from `tc('currency')`) as a muted suffix after a real
  space. The number never wraps; only the gap before the unit may. Metric
  figures sit at 24px from `sm` up (the floor of `--type-stat`) so five-up rows
  keep long amounts inside their cards.
- Negative amounts carry a real minus sign (U+2212). Dollars print as
  `$546,92` through `formatDollars`.
- Everything goes through `src/lib/formatters.ts`. Never `toLocaleString`,
  `toFixed` or a typed "UZS".
- Money is never truncated with an ellipsis. Names may truncate; figures wrap
  or the layout changes.
- Other labels are sentence case at weight 500 to 600.
- Russian words are long: card labels hyphenate (`hyphens-auto`); words never
  break between letters without a hyphen.

## 4. Components

Build pages from `@/components/PresentationFoundation`. No raw `button`,
`input`, `select`, `textarea`, `table`, `dialog`, `details` or headings in page
code.

| Need | Use |
|---|---|
| Page frame | `PageHeader` (title, section tabs, period picker, at most three actions; the rest in `ActionMenu`) |
| A figure for a period | `MetricCard` / `AmountCard` / `StatTile` in `metricGridClassName` |
| A section | `Card` + `SectionHeading` |
| Records | `DataTable` (`mobileCards`, `sticky` first column, `busy`) |
| A details sheet | `Modal` + `DetailHero` + `DetailList` |
| Actions | `Button` (md 44px, sm 36px, lg 48px), `IconButton`, `ButtonLink` |
| Forms | `Field` + `Input` / `CurrencyInput` / `DecimalInput` / `Select` / `Textarea` (grows with text) / `DatePicker` / `MonthPicker` |
| Choice | `SegmentedControl` (solid, soft, chips, tabs), `ChoiceList`, `Checkbox variant="card"` |
| A link in text | `TextLink` (`inline` inside a sentence) |
| A flow with real steps | `NumberedSteps` ("01 02 03" over hairlines) |
| Recent months at a glance | `MonthScrubber` beside a `MonthPicker` where it fits |
| Feedback | `InlineAlert`, `LoadErrorAlert` (with retry), `useToast`, `useConfirm` |
| Nothing to show | `EmptyState` with the next step |
| Loading | a page-shaped `<Page>Skeleton`, never the generic one |
| Concept icon | `IconChip` (tone), `CategoryIcon`, `Avatar` |
| Product picture | `ProductImage`; `Avatar` is for people |

Rules:

- `className` on a foundation component only places it (margin, grid span,
  width). Colour, padding, radius or type through `className` means a variant
  is missing: add the variant.
- Radius and shadow come from the component (`rounded-2xl` cards, `shadow-card`,
  `shadow-pop` for overlays, `rounded-3xl` dialogs). Pages do not set them.
- One primary action per header and per dialog footer. Dialog buttons live in
  the `Modal footer`; Cancel is `secondary`.
- A card that is a filter that is on uses `selected` (one accent ring, `aria-pressed`).

## 5. Layout

Every admin page, top to bottom:

1. `PageHeader`
2. Headline row: two to five figures
3. Glance: charts that explain the headline
4. Records: the table or list, filters directly above it
5. Dialogs open over the page; they are not sections of it

A page that needs more is two pages. Spacing follows a 4px scale; sections are
`space-y-5`; card grids use `gap-3`.

## 6. Depth and layers

- Radii: controls (buttons, fields, chips' tracks) `rounded-xl` = 10px
  (`--radius-control`), cards and tiles `rounded-2xl` = 12px
  (`--radius-card`), dialogs and sheets `rounded-3xl` = 20px.
- Cards: a 1px hairline (`border-gray-200`) and `shadow-card`, a soft wide low
  shadow (`0 1px 2px` at 4% plus `0 20px 40px -20px` at 18% in light). A card
  that answers a press lifts onto `shadow-float` under a fine pointer.
  Overlays use `shadow-pop`. In dark the shadows are deeper and tighter and
  the hairline carries the edge. All three are CSS variables, so they follow
  the theme.
- No gradients on surfaces. Dividers are hairlines (`gray-200`).
- Layers, lowest to highest: content, sticky table cells, top bar and bottom
  nav, navigation progress, `Modal` / `Drawer`, popovers and pickers, toasts.
  Components own their z-index; pages do not write `z-*`.

## 7. Interaction and motion

- **Everything that shows a figure or a record is tappable** and opens what is
  behind it (`href` from `src/lib/detailLinks.ts`, or `onClick`). A ratio or a
  day count stays plain. Never fake a destination.
- One set of motion tokens (`globals.css`), used as Tailwind `duration-*` /
  `ease-*` and in CSS:

  | Token | Value | Use |
  |---|---|---|
  | `--motion-fast` / `duration-fast` | 150ms | Presses, colour and hover changes |
  | `--motion-base` / `duration-base` | 250ms | Arrivals, sliding markers, lifts |
  | `--motion-slow` / `duration-slow` | 400ms | Growing lines, large reveals |
  | `--motion-exit` / `duration-exit` | 140ms | Overlays leaving (sooner than they came) |
  | `--motion-lead` | 120ms | Delay of an effect after its cause |
  | `--ease-out` / `ease-out` | `cubic-bezier(.22,1,.36,1)` | Everything that enters or settles |
  | `--ease-in` / `ease-in` | `cubic-bezier(.4,0,1,1)` | Exits |
  | `--ease-spring` / `ease-spring` | `cubic-bezier(.34,1.56,.64,1)` | Small pops: chips, counts, thumbs, the CTA arrow |

- Motion has three jobs: *arrive* (`.page-enter`, `.stagger`: rise 12px and
  fade, 40ms apart, none more than 200ms late; `.grow-x` fills a meter or a
  line; `.pop-in` springs a chip in), *load* (`Skeleton` shimmer), *respond*
  (`.tappable` lifts by `--lift` and gives by `--press-wide`; buttons give by
  `--press` 0.97; `RollingText`; the segmented marker and tab line slide;
  overlays through `motion.ts`, scaling in from 0.97 and leaving faster).
- A call to action carries an arrow (`Button arrow`, `.cta-arrow`) that nudges
  3px ahead on hover or focus with the spring. One per screen.
- Transform and opacity only. No one-off keyframes, hover effects or
  `animate-pulse` in a page.
- Hover lift only on fine pointers (`@media (hover: hover)`); a focus ring
  appears at once and is never animated.
- Reduced motion: nothing travels, scales, lifts or counts; arrivals and
  overlays only fade (at most 150ms) so a change is never silent.
- Programmatic scrolling uses `scrollBehavior()` from `src/lib/scroll.ts`.

## 8. Responsive behaviour

- Phone first: 375px must work with no sideways page scroll; check 320 too.
- Touch targets at least 40px on phones; inputs are 16px on phones (no zoom).
- The sidebar appears at `lg` (1024). 1024 to 1280 is where guessed
  breakpoints fail: prefer layouts that wrap by themselves (`flex-wrap`,
  auto-fit grids) over more breakpoints.
- Above 1536px the page content and top bar are capped (`max-w-screen-2xl`) and
  centred; cards and text lines do not stretch on very wide screens.
- `short:` is the variant for little height (keyboard up, phone on its side):
  `Modal` hides its description and puts footer buttons in one row there.
- `Modal` is a bottom sheet on phones; its title and footer stay in view.
- Tables become cards (`mobileCards`) or scroll inside their own card.

## 9. Do and do not

Do:

- put a new fact on the page that already owns the thing;
- update the page's skeleton in the same change as its layout;
- write copy in `en.json`, `ru.json` and `uz.json` together;
- measure (contrast, overflow, tap size) instead of eyeballing.

Do not:

- put a card inside a card (use `StatTile` or a plain row inside a `Card`);
- write an empty state that only says "No data": say what goes here and give
  the action that fills it;
- decorate: no gradient text, no glass blur except on bars that content
  scrolls under, no coloured side bars on rounded boxes;
- add a card to whichever page is open;
- add a colour for a new meaning without a tone;
- shrink type to make something fit;
- add the game club and the bar together in one chart;
- use `window.confirm`, native date inputs, or a second donut, tooltip or
  legend implementation.

## 10. Prompt guide for agents

When asked for UI in this repository:

1. Read `docs/agents/system-design.md` section 2 to decide where it goes.
2. Find the closest existing page and copy its structure, not its markup.
3. Compose foundation components; add a variant before adding a class.
4. Give every figure a destination or leave it deliberately plain.
5. Add the skeleton, the empty state and the error state with retry.
6. Check 375px, dark and light, and Russian before calling it done
   (`/dr <page>` runs the measured audits).

## 11. Where these rules came from

The page anatomy, tone vocabulary and tappability rules are this project's
own. In November 2026 the file was checked against two public agent design
skills, Impeccable (pbakaus/impeccable) and taste-skill (Leonxlnx/taste-skill).
What fits a dense finance tool was adopted: restrained accent, the full state
matrix per control, no nested cards, motion that only shows a state change and
settles quickly, empty states that teach.
What is for marketing pages was not: hero sections, 16px minimum body text,
scroll moments, and their ban on purple (here purple means the owner reserve).

On 29 November 2026 the premium minimal language replaced the blue/teal accent
with ink and brought in uppercase micro-labels (the one place tracked capitals
are used) and the 150/250/400ms timings, to match the owner's other apps.

On 8 December 2026 the owner approved colour direction B
(`docs/plans/admin-color-direction-b.md`), after a review found that the game
club had no hue, the current page was only ink, every income figure was
green, and dark red, orange and amber were nearly one colour. Buttons stay
ink; a blue accent marks the current thing and the game club, PlayStation
takes pink, information and money with the admin take teal, warning moved
from amber to yellow so it never reads as the bar's orange, and dark red
became a coral that separates from both. Categorical chart hues were
replaced by saturated ones that avoid the colours they share charts with
(teal, magenta, lime, cerulean, rose, then moss and wine), each dark value a
lighter version of its light hue.

