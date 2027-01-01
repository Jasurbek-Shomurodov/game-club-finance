# PresentationFoundation

The single home for reusable presentational components. Pages under
`src/app` compose these; they should not hand-write button, input, card,
alert, modal, badge or table markup.

Import from the barrel:

```tsx
import { Button, Card, Field, Input, InlineAlert, PageHeader } from '@/components/PresentationFoundation';
```

| Need | Use |
|---|---|
| Page title, tabs, actions, back link | `PageHeader` |
| White panel / section | `Card` (+ `SectionHeading`, `CardHeader`, `CardBody`, `CardFooter`). `SectionHeading size="label"` is the micro-label heading of a part inside a card ("Day by day", "By weekday") |
| Any clickable action | `Button` (`variant`: primary (ink fill), outline, secondary (surface + hairline), ghost, danger, dangerOutline, success; `arrow` appends the call-to-action arrow, for the one primary action of a screen), `ButtonLink` (also takes `arrow`) for navigation (`download`, or `target="_blank"`, makes it a plain link out of the app), `IconButton` for icon-only (`variant`: outline, ghost, soft, danger, primary, success; `size`: sm, md, `lg` = 44 px beside a `Button`; `shape="round"` for the one floating circular action of a bar, with `variant="primary"` and `size="lg"`) |
| More actions than fit in a row | `ActionMenu` (`label`, `items`: `{ label, icon?, onSelect, disabled?, tone?: 'danger' }`): the three-dots button and its menu |
| A filter that takes several values (categories, payment methods) | `FilterMenu` (`label`, `allLabel`, `options`: `{ value, label, icon?, group? }`, `groups`: `{ key, label }`, `value`: chosen values, empty = all, `onChange`, `summary(first, more)` for the "Rent +2" text). Rows are checkboxes that keep the menu open; the first row clears, a group header ticks its group (mixed when part of it is chosen); the button wears the selected ring and a count while anything is chosen. It opens through the same popover as `ActionMenu` (`useAnchoredMenu`); on phones the list spans the screen |
| Text / money / select / textarea | `Field` + `Input` / `CurrencyInput` / `DecimalInput` / `Select` / `Textarea` / `Checkbox` |
| No autocorrect on typed fields | `Input`, `Textarea`, `SearchInput` and `Stepper` turn off autocorrect, auto-capitalisation, spellcheck and saved suggestions; pass `autoComplete="email"` (or similar) to bring suggestions back on a sign-in field. A raw `<input>`/`<textarea>` must spread `{...textEntryProps}`, or lint fails |
| Required note on a spending entry (5+ words) | `useEntryNoteGuard` + `NoteField`; call `guard.check(note)` before saving and render `guard.dialog` |
| Multi-select option tiles (payment methods, page access) | `Checkbox variant="card"` |
| Where an expense went, at the start of its row | `CategoryIcon` (`category`, or `kind` for income / debt payments / exchanges; `tone="bar"` when bar money paid). Every list of expenses starts its rows with one |
| A person's initials | `Avatar`. People take `tint`: a soft colour picked from the name by a stable hash (`avatarTintOf`: one of accent, info, pink, purple, orange, as the scale's 50 fill, 700 text and 100 ring; case and spacing ignored), so the same person has the same colour in every list. An object with no picture of its own takes `tone="neutral"` and no tint |
| A bar product's picture | `ProductImage` (`name`, `category`, `size`: sm 32px, md 40px, lg 48px, `fill` = a square as wide as its parent, for a product card): the photo an owner uploaded on Products (`src/lib/productImageOverrides.ts`, one request a page), else the one from the library in `src/lib/productImages.ts` (both looked up by name and served to signed-in users by `/api/bar-product-images/[file]`), or a drawn neutral tile of the product's kind (bottle, can, cup, bag, …) picked from its category and name while it has neither or the photo fails to load. Decorative, the name is always beside it. `ProductImageSkeleton` is its placeholder. `Avatar` is for people |
| Search box | `SearchInput` (forwards its ref and `id`, `role`, `aria-controls`, `aria-expanded`, `aria-activedescendant`, `aria-autocomplete`, `onKeyDown`, `autoComplete`, `autoCorrect`, `spellCheck`, `enterKeyHint` to the input, so it can be a combobox over a list of results; `variant="bare"` is the borderless 56 px line that heads a dialog; `clearable={false}` drops the clear button; `trailing` for a keyboard hint) |
| A custom-looking row that picks from a native list (the sidebar's club switcher) | `NativeSelectOverlay` (`display`: what shows; `children`: the `<option>`s; always `aria-label`). The invisible `<select>` covers the row, and the row carries the focus ring |
| An item of a bottom tab bar | `NavTab` (`icon`, `label`, `active`, `badge`; with `href` a link that sets `aria-current`, without it a button; the active one has its icon on an accent pill and an ink label) |
| A link written as text | `TextLink` (`href`; `variant="inline"` inside a sentence is always underlined, the default is underlined on hover; `prefetch`): accent text. A link that looks like a button is `ButtonLink` |
| Any in-app link (instead of `next/link`) | `IntentLink`: same props as `next/link`, but prefetches only on hover, focus or touch (each prefetch is billed as Vercel Active CPU); `prefetch={false}` turns it off. `TextLink`, `ButtonLink`, `NavTab`, `PageHeader` and tappable cards use it |
| Mutually exclusive choice (payment method, tabs, filters) | `SegmentedControl` (`variant`: solid, soft, chips, tabs; `size="lg"` for a big payment-method picker). solid and soft are a muted track with a sliding white marker, tabs an accent underline drawn on the selected tab (it grows in when a tab becomes selected) under an ink label, chips turn ink when chosen |
| One-of-many choice where each option carries a figure (a payment method and what it holds) | `ChoiceList`: full-width radio rows with an icon, a label and a detail at the end; same keyboard as `SegmentedControl` |
| A flow with real steps | `NumberedSteps` (`steps`: `{ label }[]`, `current` zero-based, `onSelect` makes passed steps buttons, `label`): "01 02 03" micro-labels over 2px hairlines, passed steps ink, the current line grows in; an ordered list with `aria-current="step"`. Never invent steps for one form |
| Recent months on one track | `MonthScrubber` (`value` YYYY-MM, `onChange`, `max`, `min?`, `months` = 12, `label?`): press or drag to pick, ←/→/Home/End, the thumb springs; a `role="slider"` read as the month and year. It sits beside a `MonthPicker` where it fits; the picker stays for older months and on phones |
| Whole-number quantity | `Stepper` (`fullWidth` fills its parent: the buttons keep their size and the field between them takes the rest, as on a product card) |
| Dates and months | `DatePicker`, `DateRangePicker`, `MonthPicker` |
| Save results, errors, notes | `InlineAlert` (inline; `size="sm"` inside a form row) or `useToast` (transient). Each `variant` is its tone's surface (the 50 at 70%, a 100 hairline, 700 text, a 600 icon): `info` teal, `success` green, `warning` yellow, `danger` red; all read at 4.5:1 over a card and the canvas in both themes (`toneContrast.test.ts`) |
| Status or kind chip | `Badge` (`variant`: success, warning, danger, `info` (teal), `club` (accent blue), primary (ink), purple, orange, neutral, outline; `size`: sm, md, lg). The label is the scale's 700 on its 50. A state takes one mapping on every page: paid, active, done `success`; partly paid, needs attention, pending `warning`; unpaid, overdue, blocked `danger`; informational (a bonus, upcoming, carry-over, an exchange, a role) `info`; inactive, archived, deleted `neutral`. A count beside a heading is `neutral`; a marker that is not a state ("You", a club's name) `outline` |
| A load failed | `LoadErrorAlert` (danger alert with the shared Retry button); pair it with `useClubQuery` from `src/lib` |
| Destructive confirmation | `useConfirm` / `ConfirmDialog` (never `window.confirm`) |
| Dialogs | `Modal` (`padding="none"` for an edge-to-edge list or table), `Drawer` (animated side panel) |
| The facts of one record in a details sheet | `DetailHero` (`title`, `subtitle`, `amount`, `amountLabel`, `tone`, `badge`) over `DetailList` (`items`: `{ label, value }`; `stack` puts long values under their labels on phones) |
| Collapsible help or secondary list | `Disclosure` (native `<details>` with a chevron summary) |
| "What is this?" beside a heading | `HelpButton` (a `?` that opens a `Modal`; blank lines in `body` start paragraphs) |
| KPI numbers | `MetricCard` (formatted value; `rows` adds `StatTileRow` lines under it, each opening something of its own, as on `StatTile`), `AmountCard` (money with comparison and an optional `sparkline`), `StatTile` (compact; `detail` adds muted lines under the value, such as the parts of a total; `rows` adds `StatTileRow` lines that each open something of their own, and the tile's own `href`/`onClick` then moves to its head so no button holds another; `accent` on `StatTile` or `StatTileRow` colours the small icon with a tone, for the money pile a tile is (with the admin `info`, collected `success`, the reserve `reserve`) or the business a line is (`club`, `bar`), while the figure keeps its own `tone`). Pass `href` (the records behind the figure, built with `@/lib/detailLinks`) or `onClick` (a details sheet) to make one tappable; leave both out for a plain figure |
| A whole panel that opens something | `Card` with `href` or `onClick` (one tap target with the shared lift, press and focus ring; `chevron={false}` when the content already shows where it leads). `TappableSurface` is the shell underneath, for a tappable thing that is not a card (`fit` for content width; `expanded` + `controls` when it shows or hides something in place). `Card tone` also takes `danger`, `club`, `info` and `playstation` (the shared tone surfaces) |
| What a card, row or section is about | `IconChip` (`icon`, `tone`, `size`): the icon on a tinted tile. `MetricCard`/`AmountCard` draw theirs from `icon`, toned by the figure's `tone` or an explicit `accent` (`club`, `bar`, `playstation`, `reserve`, `info`, …) |
| A colour that means something | A `Tone` from `tone.ts` (`neutral`, `primary` (ink), `club` (accent blue), `info` (teal), `success`, `danger`, `warning` (yellow), `bar` (orange), `playstation` (pink), `reserve` (purple)) and its `toneClasses[tone]` (`text`, `chip`, `surface`, `solid`, `hover`). Every hue's text shade reads at 4.5:1 in both themes (`toneContrast.test.ts`) |
| Tiny trend line | `Sparkline` (shape only, takes the text colour; pass at least two values). On an `AmountCard` it takes the `accent` (the business), else the figure's tone |
| Focus on a control a page draws itself | `focusRingClassName` (`focusRingInsetClassName` for a row that fills a list; `highlightRingClassName` for a thing a link points at): the accent ring every foundation control wears |
| At-a-glance charts | `src/components/charts`: `DonutBreakdown` (ranked donut, each slice named with amount and share), `RadialMeter` (ring around a printed figure), `CalendarHeatmap` (month shaded by day), `WeekdayBars`, `DailyInOutChart`, `ShareBar` (`legend={false}` when the parts are named beside it). A `ChartTooltipBody` series with `format` prints that row itself (a percentage) instead of as money. Category hues come from `categoricalColors` in `dashboard/ChartCard` in fixed order (saturated teal, magenta, lime, cerulean, rose; `extendedCategoricalColors` adds moss and wine for seven), each at least 11.5 CIEDE2000 from the `*-500` colours that share charts with categories (accent, orange, pink, success, danger, warning, purple) and grey "other", and 14 from each other, in both themes (`toneContrast.test.ts`); info teal is badge and icon-chip only, so the teal category may sit near it; name a category beside its colour; businesses use `chartColors.club`, `chartColors.bar` and `chartColors.playstation`, and a lead series that is not a business `chartColors.primary` (the accent); payment methods use `paymentMethodColors` (cash teal, terminal magenta, card lime, PlayStation pink; `toPaymentMethodSlices` for a donut); the figures from `src/lib/calculations/insights.ts`. One business per chart: never add the game club and the bar together |
| Tables | `DataTable` (supports totals row, sticky header, empty state; pass `label` so keyboard users can scroll wide tables; pass `mobileCards` so phones get one card per row instead of a sideways scroll; `busy` dims it during a refetch; `canOpenRow` leaves single rows plain when `onRowClick` has nothing to open for them; `sticky: true` on the first column pins it while the table scrolls sideways; `renderExpanded` + `isExpanded` show a full-width panel directly under a row, under its card on phones, with the caller keeping the state and putting the `aria-expanded` toggle in one of the row's cells) |
| Nothing to show | `EmptyState` (`as` sets the title's heading level; `tone="warning"` tints the icon tile) |
| Loading | `Skeleton`, `SkeletonCard` (`padding`: sm, md, like `Card`), `MetricGridSkeleton`, `TableSkeleton`, `FormSkeleton`, `DetailListSkeleton`, `EmployeeCardGridSkeleton`, `PageSkeleton`. Charts (`ChartSkeletons.tsx`) keep the real chart's geometry: `ChartCardHeadingSkeleton` (the `ChartCard` heading, `descriptionLines`, `action`), `LegendPillsSkeleton` (`count`, `totals`, `fullscreen`), `PlotSkeleton` (`height`, `kind`: bars, pairedBars, stackedBars, barsLine, line, area; `columns`, `yTicks`, `xLabels`, `lines`, `rightAxis`: the 60px value gutter, dashed grid and time axis), `DonutSkeleton` (ring and `DonutBreakdown` rows; `rowFrom`, `chevron`), and the composed `InOutChartSkeleton` (`fill`: grows with its card, as `DailyInOutChart fill` does), `InOutChartCardSkeleton`, `DonutCardSkeleton`, `BalanceFlowChartSkeleton`, `CalendarSkeleton`, `GlanceStatSkeleton`, `HeadingSkeleton`. Never stand a blank box in for a chart |
| Loading in a page's own shape | A `<Page>Skeleton.tsx` beside the page (dashboard, reports, financial analysis, reserve, owner profit), used by its `loading.tsx`, its Suspense fallback and in-page loading, wrapped in `SkeletonStatus` for the "Loading…" announcement. A new card or chart exports its own `<Name>Skeleton` (`SideGlanceCardSkeleton`, `SideScorecardSkeleton`). Update the skeleton whenever the layout changes |

Design rules ("quiet surfaces, loud numbers", premium minimal; see `DESIGN.md`):

- Buttons are ink: primary buttons are black (white in dark). The accent
  (blue, `accent-*`) marks the current thing: the open page in the sidebar
  and the command palette's highlighted row (ink label on `accent-50`, icon
  `accent-600`), the bottom bar's current tab (its icon on an `accent-50`
  pill), the tab underline, a selected card or `Checkbox variant="card"` (a
  1px `accent-600` ring), the chosen `ChoiceList` row, the focus ring
  (`accent-500`, 3:1 or more on the canvas and on a card in both themes),
  `TextLink`, the navigation progress line and selected text. What stays
  ink: buttons, body text and labels, the solid chip of a chosen filter
  (`SegmentedControl variant="chips"`), the chosen day or month in the date
  pickers, the raised marker of a `solid`/`soft` track, and `NumberedSteps`
  progress. Colour is reserved for meaning: `success` money in / profit, `danger`
  money out / debts, `warning` needs attention, `info` information, and the
  businesses (`club` blue, `bar` orange, `playstation` pink) and piles
  (with the admin `info` teal, collected `success` green, the reserve
  `reserve` purple, on the pile's icon; its figure stays ink). Never tint a
  section just to label it; `Card tone` is deliberately faint and should be
  rare.
- Cards are 12px rounded (`rounded-2xl`) with a hairline and `shadow-card`;
  controls are 10px (`rounded-xl`); dialogs 20px (`rounded-3xl`).
- Labels of figures, table headers and nav group headings are micro-labels
  (`micro-label`: 11px uppercase, tracked, muted); titles and figures are
  `display-tight` (bold, −0.025em).
- Numbers are the loudest thing on a page: `MetricCard`/`AmountCard`/
  `StatTile` set them bold with tight tracking and the currency as a small
  muted suffix on the same line. The icon sits on a small tile toned by what
  the figure means (grey when it means nothing). Don't add a sentence of
  explanation under every number; use one subtitle per section or a `title=`
  tooltip.
- `PageHeader` no longer draws an icon tile or a subtitle, so every page opens
  the same way: title, then actions on the right (they wrap on phones). Inside
  the dashboard shell (`TopBarSlotProvider`) the title renders in the top bar,
  and `tabs` (a `SegmentedControl` with `variant="tabs"`, right after the
  title) and the actions join it on wide screens while they fit on the bar's one line;
  meta sits beside the title and the back link stays on the page. Keep header
  actions to one row of compact controls so they can move up.
- Disabled `Button`s are plainly grey; secondary actions are `outline` or
  `ghost`, never a primary that happens to be disabled.
- The currency label is always `tc('currency')` (сум / so'm / UZS), never a
  hardcoded "UZS".

Phones:

- A table a person reads row by row takes `mobileCards`: below `sm` each row is
  a card with the first column as its title, the other columns as labelled
  values two to a line, and the `actions` column in the corner. Tune a column
  with `mobile: 'title' | 'full' | 'action' | 'hidden'`. A hand-built table gets
  the same layout from the `.stack-table` class with `data-label` /
  `data-stack` on its cells (closing stock). Keep the wide scrolling table only
  for a grid that is compared across rows (the monthly report).
- A row of `MetricCard`s uses `metricGridClassName` (two to a line on phones,
  an odd last card full width) plus its own `sm:`/`lg:` column counts.
- Page tabs are 40 px tall on phones; keep any new tap target at least 36 px.

Rules of thumb:

- Components take already formatted strings for money and dates; format with
  `src/lib/formatters.ts` at the call site.
- Every icon-only control needs a `label`; every field needs a `label` or an
  `aria-label`.
- Use tones (`toneClasses`, `Badge variant`, `chartColors`) rather than raw
  Tailwind reds and greens, or direct `accent-*` / `info-*` / `pink-*`
  classes, so the palette stays consistent.
- Money and prices: `Money` shows the translated currency (сум / so'm / UZS)
  by default; `CurrencyInput` keeps the caret in place while separators move
  and ignores a pasted decimal part ("1 500,50" → 1 500). `DecimalInput` is for
  values that are not whole UZS (dollars, exchange rates): two decimals, `.` or
  `,`, parsed with `parseDecimalInput`.
- Dialogs stack: `Modal`, `Drawer`, `ConfirmDialog`, the date/month pickers and the
  mobile drawer register with one modal stack, so Escape and the Tab focus trap
  only act on the top dialog. A bespoke overlay must use `useModalLayer` +
  `trapFocus` from `./Modal` to join it, and `lockBodyScroll` from
  `./bodyScrollLock` to hold the page still: overlays can close in any order, so
  none saves and restores the body's `overflow` itself.
- Overlays animate through `./motion`: `usePresence` keeps an overlay mounted
  while it plays its exit, and `backdropMotion`/`sheetMotion`/`slideMotion`
  give the shared fade, bottom-sheet/scale (from 0.97) and side-slide
  transitions: in on `duration-base ease-out` (250ms), out on
  `duration-exit ease-in` (140ms, `DIALOG_EXIT_MS`). Under reduced motion they
  only fade, in 150ms. `Modal` holds its last open content while closing, so
  callers may clear the state that fed it as soon as it closes.
- Menus and popovers open through `popoverMotion` (fade and grow from 0.97 out of the control) on the picker layer (`z-[80]`, above `Modal`), and register with the modal stack like `ActionMenu` does.
- `SegmentedControl` and `ChoiceList` are radio groups: one Tab stop, arrow keys move and select.
  In the `solid` and `soft` variants one shared marker glides to the selected
  option (250ms, ease-out). The `tabs` underline is part of the selected tab
  and grows in from its start edge; it does not slide, so it can never be left
  under a tab that is not selected.
- Toasts appear at the top on phones (never over a bottom sheet's Save button)
  and bottom-right on larger screens; errors stay 8 s and pause on hover/focus.
  They slide in and out, and a thin countdown bar is their timer.
- Every `<details>` (including `Disclosure`) grows open and folds shut where
  the browser supports `interpolate-size` (globals.css).
- Rows added or removed in place grow in or fold away so the list closes up:
  `DataTable` does this itself; for a hand-built list use `useListPresence`
  and render each entry with `PresenceItem`. Up to three changes at once
  animate; a bigger change (another month, a filter) is shown at once.

Motion (globals.css, "Motion system"; tokens `--motion-fast` 150ms,
`--motion-base` 250ms, `--motion-slow` 400ms, `--motion-exit` 140ms, curves
`--ease-out`, `--ease-in`, `--ease-spring`, also as Tailwind `duration-*` and
`ease-*`). Under reduced motion nothing moves or scales; arrivals only fade:

- Pages arrive on their own: the shell's `.page-enter` staggers each page's
  top-level sections (rise 12px and fade, 40ms apart, none later than 200ms),
  and whatever replaces a skeleton rises in the same way. Mark a grid or list
  `stagger` to cascade its items; mark a meter's fill `grow-x` (400ms) so it
  fills from its start edge; `pop-in` springs a chip or count in.
- `Skeleton` is a shimmer sweep, not a pulse. Keep using `Skeleton` and the
  page-shaped `<Page>Skeleton`; never write `animate-pulse`.
- Tappable surfaces get `.tappable` (lift by `--lift` onto `shadow-float` under
  a fine pointer, give by `--press-wide` when pressed) from `Card`,
  `MetricCard`, `AmountCard`, `StatTile` and `TappableSurface`. A hand-built
  row button may add the class itself; a small control takes `.tappable-sm`
  (gives by `--press`). `Button` and `IconButton` press by `--press` on their own.
- `.cta-arrow` (through `Button arrow`) nudges the arrow 3px ahead on hover and
  focus with the spring, mirrored right to left.
- These animations fill backwards only, so nothing keeps a transform after it
  has played (sticky headers and fixed children are safe). Do not animate with
  `forwards`/`both` on a container.

## Shared states added in the November 2026 audit

- `selected` on `MetricCard`, `StatTile`, `Card` and `TappableSurface`: the one ring for "this filter is on" (also sets `aria-pressed`). Do not paint a ring through `className`.
- `TableSkeleton bare`: the placeholder for a `DataTable bare` inside a card.
- `Textarea` grows with its text (up to `max-h-72`); do not use a single-line `Input` for free text.
- Programmatic scrolling uses `scrollBehavior()` from `@/lib/scroll`, so it respects reduced motion.
- Negative amounts from `formatNumber`/`formatCurrency` carry a real minus sign (U+2212).

