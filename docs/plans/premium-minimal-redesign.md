# Premium minimal redesign

Requested 29 November 2026: all four apps share one design language. finance-app
shipped it first (commit `6c71e596`); its spec is
`/Users/Jasurbek_Shomurodov/Desktop/finance-app/docs/design-language.md` and is
the source for every value below. Read it before any slice.

Reference implementations (read, adapt, do not copy blindly — that app uses
CSS-first components, this one uses Tailwind classes over `--c-*` RGB tokens):

- `finance-app/app/styles/foundation.css` (tokens), `interaction.css` (press,
  lift, cta-arrow), `shell.css`
- `finance-app/components/presentation-foundation/numbered-steps.tsx`
- `finance-app/components/presentation-foundation/month-scrubber.tsx`

## Goal

Same product, new skin: near-white canvas, white cards with a hairline and a
soft wide shadow, black ink and black primary buttons, hairline dividers,
neutral near-black dark mode, bold tight headings, small uppercase
micro-labels, tabular numbers, 150/250/400ms motion on the shared curves.

**No feature, behaviour, route, copy or financial formula changes.**

## Hard constraints for every slice

- Another session is building the Collected page right now. Do **not** edit:
  `src/app/(dashboard)/collected/**`, `src/app/(dashboard)/reports/Collected*`,
  `src/components/expenses/**`, `src/lib/calculations/collectedMoney*`,
  `docs/plans/collected-money-page.md`, and **`src/messages/*.json`** (they
  carry that session's uncommitted work). No new translation keys: reuse
  existing ones (`calendar.*`, `common.*`) or build aria text from formatters
  (`formatYearMonth`). If a key is truly unavoidable, stop and report.
- Pages keep composing PresentationFoundation; values come from tokens, never
  literal hex, never raw Tailwind palettes.
- Motion lives in `globals.css` and `PresentationFoundation/motion.ts`; no page
  keyframes. Transform and opacity only.
- Both themes, reduced motion (fades only, ≤150ms), 375px and desktop.
- Skeletons follow layout: any layout change updates the page's skeleton.

## Placement

No new screens. Tokens → `src/app/globals.css`, `tailwind.config.ts`,
`PresentationFoundation/tone.ts`, `motion.ts`. New components
`NumberedSteps` and `MonthScrubber` live in `PresentationFoundation` and are
exported from its `index.ts`.

## Token mapping (slice 1)

Keep the existing `--c-*` names (Tailwind classes depend on them); change
values. Light / dark:

| This repo | Value light | Value dark | Design-language role |
|---|---|---|---|
| `--c-gray-50` (page) | 250 250 250 | 10 10 10 | `--background` |
| `--c-surface` (card) | 255 255 255 | 20 20 20 | `--card` |
| `--c-gray-100` | 244 244 245 | 28 28 31 | `--muted` panel |
| `--c-gray-200` (hairline) | 229 229 229 | 39 39 42 | `--border` |
| `--c-gray-300` | 217 217 220 | 63 63 70 | `--input` |
| `--c-gray-400` (icons only) | 161 161 170 | 113 113 122 | |
| `--c-gray-500` (muted text, AA) | 95 95 102 | 161 161 170 | `--muted-foreground` |
| `--c-gray-600..900` | zinc ramp 82 82 91 → 24 24 27 | zinc ramp 186 → 244 | |
| `--c-gray-950` (ink) | 10 10 10 | 250 250 250 | `--foreground` |
| `--c-primary-*` | ink ramp: 50=244 244 245, 100=228 228 231, 200..400 zinc, 500/600/700 = 10 10 10 / 10 10 10 / 0 0 0 | inverted: 50=35 35 38, 100=44 44 48, 500/600/700 = 250 250 250 | `--primary` (the accent becomes ink) |
| `--c-on-accent` | 255 255 255 | 10 10 10 | `--primary-foreground` |
| `--c-success-600` | 29 122 82 | 76 195 138 | `--positive` |
| `--c-danger-600` | 196 38 44 | 240 160 150 | `--negative` |
| `--c-warning-600` | 154 90 0 | 223 184 131 | `--caution` |

Fill the remaining shades of success/danger/warning so 50/100 tints are
neutral-leaning in dark (e.g. success-50 dark ≈ 18 36 28). Keep `orange`,
`purple` and `viz-*` hues (they carry meaning: bar, reserve, chart series),
only nudge dark tints to the neutral canvas. Keep `--c-panel` (auth brand
panel) at 10 10 10. `--c-shimmer` dark ≈ 60 60 66.

Check contrast: muted text ≥ 4.5:1 on canvas and on surface in both themes;
primary tone text (`text-primary-700`) still reads; `focus` rings visible.

Also add, as plain CSS custom properties on `:root` (same names as
finance-app): `--motion-fast 150ms`, `--motion-base 250ms`, `--motion-slow
400ms`, `--motion-exit 140ms`, `--motion-lead 120ms`, `--ease-out`,
`--ease-in`, `--ease-spring`, `--press .97`, `--press-wide .985`, `--lift
-2px`, `--radius-card 12px`, `--radius-control 10px`, `--tracking-display
-0.025em`, `--tracking-label .08em`, type tokens (`--type-display-xl`,
`--type-page`, `--type-display`, `--type-stat`, `--type-label`).

Tailwind (`tailwind.config.ts`): `boxShadow.card` = hairline + soft wide
(`0 1px 2px rgb(0 0 0/4%), 0 20px 40px -20px rgb(0 0 0/18%)`), add
`shadow-float` (lifted), keep `pop` but soften to match; dark shadows via a CSS
var so they stay visible (dark: deeper black, lower spread). `borderRadius`:
`xl` → 10px (controls), `2xl` → 12px (cards); add `3xl` 20px for dialogs.
`transitionDuration` / `transitionTimingFunction` keys for `fast/base/slow`
and `out/in/spring`. Utility classes in `globals.css @layer components` or
utilities: `.micro-label` (11px, uppercase, 0.08em, weight 600,
gray-500), `.display-tight` (700, -0.025em), `.cta-arrow`.

Motion system in `globals.css`:

- `.page-enter` / `.stagger`: rise 12px + fade, `--motion-base` on
  `--ease-out`, 40ms step, capped so nothing starts later than 200ms.
- `.tappable`: hover lift `--lift` with `shadow-float` on fine pointers,
  press `scale(var(--press-wide))` 150ms; a `.tappable-sm` / button press
  `scale(var(--press))`.
- `.cta-arrow`: inside a hovered/focused button, translateX(3px) with
  `--ease-spring` 250ms; mirrored under `[dir=rtl]`.
- pop-in for chips/counts uses the spring.
- `.grow-x` 400ms.
- Reduced motion: every rise/pop/scale/lift/grow becomes a ≤150ms fade or
  nothing; RollingText does not roll.

`motion.ts`: enter 250ms `--ease-out`, exit 140ms `--ease-in`
(`DIALOG_EXIT_MS` → 140, and the unmount timer with it), popovers and
desktop dialogs scale in from 0.97 (not 0.95). Scrim stays black/40.

`tone.ts`: `primary` now reads as ink: text `text-gray-950`, chip
`bg-gray-100 text-gray-900`, solid `bg-gray-950`. `neutral` stays quiet.
Other tones unchanged in shape.

Docs: rewrite `DESIGN.md` sections 1–3, 6, 7 to the new language (palette
table, micro-labels are now allowed and required for eyebrows/key-figure
labels, timings 150/250/400). Update `PresentationFoundation/README.md` and
the motion paragraph of `docs/agents/system-design.md` to match.

## Components (slice 2)

Restyle through the tokens; no prop or behaviour changes unless listed.

- `Button`: primary = ink fill + on-accent text, `rounded-xl` (10px),
  press scale `--press`, 150ms. New optional prop `arrow?: boolean` that
  appends `ArrowRight` with `.cta-arrow` (use on the one primary call to
  action of a screen, not on every button). Secondary = surface + hairline;
  ghost = no border, accent hover.
- `IconButton`, `ButtonLink`: same press/radius.
- `Card`, `MetricCard`, `AmountCard`, `StatTile`: `rounded-2xl` (12px),
  hairline, `shadow-card`; tappable ones lift. Labels use `.micro-label`;
  figures `tabular-nums`, bold, `--tracking-display`, stat size token.
  The selected state is a 1px ink ring.
- `PageHeader`: title bold, tight (`--type-page`), optional eyebrow stays
  absent unless the page passes one.
- `SectionHeading`: title display weight; eyebrow/kicker as micro-label if
  the component already supports one.
- `SegmentedControl`: `tabs` variant = underline with an ink line that
  slides from the previous tab to the new one (measure the active tab, one
  absolutely positioned bar, `transform` + `width` via scaleX, 250ms
  `--ease-out`); `solid`/`soft` = muted track with a white sliding marker.
  Keep keyboard and aria exactly as they are.
- `NavTab` (section tabs beside page titles): underline style; the ink line
  slides if the tabs share a container (do it in the container that renders
  them, `PageHeader`), otherwise grows in.
- `Field`/`Input`/`CurrencyInput`/`Select`/`Textarea`/pickers' trigger
  buttons: `rounded-xl`, `border-gray-300` (input role), focus ring ink at
  low opacity + ink border, 16px on phones.
- `Modal`/`Drawer`/`ConfirmDialog`: dialog radius 20px (`rounded-3xl`),
  title `--type-display` bold tight, footer hairline.
- `DataTable`: header cells as micro-labels, hairline row dividers,
  `bg-gray-100` (accent) hover, numbers tabular.
- `Skeleton`: radii match the new cards/controls; shimmer unchanged.
- `Toast`, `InlineAlert`, `Badge`, `EmptyState`, `IconChip`: radii and
  tones only.
- Layout shell (sidebar, top bar, bottom nav, in `src/components`): canvas
  background, hairline separators, active nav item = ink text + accent
  fill (no blue), brand mark ink.
- New `NumberedSteps` (port of finance-app's): props `steps: {label}[]`,
  `current`, optional `onSelect`; "01 02 03" micro-labels over 2px hairlines,
  passed steps ink, current line grows in (400ms). Accessible as an ordered
  list with `aria-current="step"`.
- New `MonthScrubber` (port): `value` (YYYY-MM), `onChange`, `min`, `max`,
  `months` count (default 12); a track of recent months, press/drag to pick,
  thumb springs; ←/→/Home/End; `role="slider"` with `aria-valuetext` from
  `formatYearMonth`. Unit-test the pure month math (list of months, index ↔
  month, clamping) in a `.test.ts`.
- Update `variants.test.tsx`, `surfaces.test.tsx`, `MetricCard.test.tsx` and
  any test that asserts on old class names.

## Screens (slice 3)

Hand-tune:

1. `/dashboard` (`DashboardPage.tsx`): headline row spacing and hierarchy,
   the one headline figure counts up on arrival (RollingText from 0 if the
   component supports it; otherwise leave), micro-label section eyebrows,
   charts' grid and line colours neutral (lead series ink via a token).
   Put `MonthScrubber` beside/instead of the trigger of the existing
   `MonthPicker` **only on desktop widths where it fits**; the MonthPicker
   stays for older months and on phones. Same value/onChange semantics
   (`setPickedMonth`). Update `DashboardSkeleton` if the header shape changes.
2. `/daily-cash` (`DailyCashPage.tsx` + `DailyCashMonthGlance.tsx`) and the
   entry modal it opens: spacing, micro-labels, primary save button with
   arrow. If the entry flow has a real multi-step sequence, show it with
   `NumberedSteps`; do not invent steps. Update `DailyCashSkeleton`.
3. Public home (`/` → `src/components/showcase/BrandView.tsx` and
   `src/app/(public)/showcase.css`): stays dark-only, but on the neutral
   near-black (`#0a0a0a` canvas, `#141414` cards, `#27272a` hairlines),
   display-xl headings bold tight, micro-label eyebrows, the primary booking
   CTA white-on-black inverted (white fill, ink label) with `.cta-arrow`;
   violet stays only as a small accent if needed, lime stays for "open now",
   prices and savings. Use the same motion tokens for reveals (`Reveal.tsx`:
   12px rise, 40ms stagger, reduced-motion fades). If the home page has a
   list of pillars/steps (how to book, why us), render it with
   `NumberedSteps`-style numbering via the showcase stylesheet. Do not change
   copy, data, links or SEO markup.

Screens not hand-tuned get the new look from tokens and components only.

## Tests

- Unit: new `MonthScrubber` math tests; `NumberedSteps` render test; update
  foundation tests asserting old classes.
- e2e (`e2e/p0.spec.mjs`): run the suite; update only selectors/assertions
  that broke because markup changed (no behaviour changes expected).
- Gate: typecheck, lint, test, build after each slice.

## Slices

1. Tokens, Tailwind, motion system, `motion.ts`, `tone.ts`, docs.
2. PresentationFoundation restyle + layout shell + `NumberedSteps` +
   `MonthScrubber` (+ tests).
3. Hand-tuned screens: dashboard, daily cash, public home (+ skeletons, e2e).

## Risks

- Primary becoming ink removes the blue/teal "app accent": any place that used
  `primary` to mean "selected" still reads because selected uses ink ring /
  fill. Watch charts that used `primary` as a series colour — give them a
  `viz` or ink token instead.
- Dark shadows are near invisible; rely on the hairline in dark.
- `DESIGN.md` previously banned tracked capitals; the new language requires
  them for micro-labels. The docs change is part of slice 1.
