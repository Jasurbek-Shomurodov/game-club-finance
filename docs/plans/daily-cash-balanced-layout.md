# Daily cash: balanced layout

## Goal and user flow

The Daily Cash Entry page (`/daily-cash`) wastes space on desktop: the form card is short, the side column is tall, the "Today's Entry" card repeats the form's own values, the comment box is four lines tall for a note nobody writes most days, and owners see a badge and an alert about a 15-minute limit that does not apply to them.

After the change the page is one column at every width, so no card can be taller than its neighbour:

1. Entry form card (full width).
2. Day summary strip (Bar sales, Bar profit, Game Club profit in one row).
3. Month glance (unchanged).

The flow is the same: pick a date, type amounts, see the total, save.

## Placement

No change of home. Area "Every day", page `/daily-cash`, same header actions. Nothing new links in or out.

## Architecture

UI only. One file carries the change: `src/app/(dashboard)/daily-cash/DailyCashPage.tsx`, with its skeleton `DailyCashSkeleton.tsx`. No route, API, query, calculation or permission change. `DailyCashMonthGlance.tsx` is not touched.

### Form card, top to bottom

1. **Header row** (`flex flex-wrap items-center justify-between gap-3`):
   - Left: the `DATE` micro label and `DatePicker` exactly as now.
   - Right, only when the day has a saved entry (`entry`), a status group (`flex flex-wrap items-center gap-2`):
     - `Badge variant="success"` with `t('savedBadge')`.
     - The created line: `{t('createdLabel')} {formatDateTime(entry.created_at, locale)}` and, when `createdByName`, ` {t('byLabel')} {createdByName}`, as `text-sm text-gray-600`. When `savedEntryHref` is set it is a link to it (use the foundation's tappable/link pattern, for example `Tappable` or the way other pages render an inline text link with a chevron; never a hand-written `<button>` or `div onClick`); otherwise plain text.
     - Admins only (`!isOwner && editable && deadline`): the existing countdown `Badge` (`editUntil` plus the m:ss pill). Owners get no badge at all.
     - Owner delete (`editable && isOwner && !dayClosed`): the existing `Button variant="dangerOutline" size="sm"` with the trash icon, same handler and disabled rule.
2. **Lock alerts**: unchanged (`dayClosed` danger, else `locked` warning).
3. **Amount fields**: same `PaymentField`s, in one row on wide screens. Columns follow the number of visible methods so there is never an orphan cell: 1 → one column; 2 → `sm:grid-cols-2`; 3 → `sm:grid-cols-3`; 4 → `sm:grid-cols-2 xl:grid-cols-4`. One column on phones. Use a lookup record of literal class strings (Tailwind must see them).
4. **Comment**: same `Field` + `Textarea` (maxLength 300, `showCount`, placeholder), but compact: `rows={1}` and a class that overrides the default `min-h-24` with a one-line minimum (about `min-h-11`). It already grows with its content (`field-sizing: content`). Check `cn` merges the min-height (tailwind-merge); if it does not, add a `compact`-style prop to `Textarea` rather than fighting specificity.
5. **Error alert**: unchanged.
6. **Footer** (`border-t border-gray-200 pt-5`, `flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between`):
   - Left: the live total block (`totalGameClubIncome` micro label and the big `Money`), `aria-live="polite"`, hidden after a failed load as now.
   - Right: `Reset` (ghost) then `Save Entry` (lg, arrow), same disabled rules. On phones Save is full width and comes before Reset.

### Day summary strip

The same card, conditions, tiles, links and the summary load-error alert as now, moved below the form as a full-width `Card as="section"`. Tiles sit in one row from `sm` (`sm:grid-cols-N` where N is the number of tiles actually shown: 1, 2 or 3, again from a literal lookup), stacked on phones.

### Removed

- The whole "Today's Entry" card (per-method tiles, Total tile, created box, edit-window alert).
- The owner badge ("Owner access: you can edit this entry anytime").
- The outer two-column grid and the sticky side column; `savedBreakdownGrid`, `savedBreakdown` and anything left unused (`calculateManualIncome` stays: the delete confirm uses it).
- Copy keys no longer used, from `en.json`, `ru.json` and `uz.json` together: `dailyCash.todayEntry`, `dailyCash.editWindowTitle`, `dailyCash.ownerEditNote`, `dailyCash.adminEditNote`, `dailyCash.ownerAccessEdit`, and `dailyCash.total` only if nothing else reads it. Grep before deleting each one.

## Data model

None. No migration.

## Design rules

- Only `PresentationFoundation` components and tones; no new keyframes, palettes or hover effects.
- Text fields keep `autoCorrect`, `autoCapitalize` and `spellCheck` off: `Input`, `CurrencyInput` and `Textarea` get this from `textEntryProps`; do not override it and do not add a raw `<input>` or `<textarea>`.
- `DailyCashSkeleton` takes the new shape in the same change: a form card (header line, a row of field blocks, a one-line comment block, a footer with a total block and a button block), then the summary card with three tiles in a row (`sm:grid-cols-3`) when `showSummary`, then the month skeleton. No generic `FormSkeleton`.
- No new copy is needed. If any is added it goes into all three locales.
- Must fit 375 px with no horizontal scroll (`e2e: UI-001`).

## Tests

- `e2e/p0.spec.mjs` INC-001 uses `#daily-cash-cash_income` and the Save button; ids and labels must not change. UI-001 covers the 375 px fit. No spec edit expected; if a selector did depend on the removed card, update it.
- No unit test changes expected. Run the related tests, `npm run typecheck`, `npm run lint`, `npm test`.

## Module requirements (`docs/modules/daily-cash.md`)

Edited in the same commit:

- CASH-R02 changed: one column at every width (form, day summary strip, month glance); no side column.
- CASH-R03 changed: the form card also carries the saved status (Saved badge, created time and author, admin countdown, owner Delete); fields in one row on wide screens; compact comment; total and buttons in the footer.
- CASH-R04 changed: the day summary is a full-width strip under the form, tiles in one row.
- CASH-R05 changed: no separate saved-entry card; its facts live in the form header. Per-method and Total tiles are gone (the form shows the same values).
- CASH-R10 removed (no saved Total tile; the delete confirm still uses `calculateManualIncome`). Mark it removed, do not reuse the ID.
- CASH-R22 changed: drop the sentence about saved tiles.
- CASH-R40 changed: the created line in the form header opens `reportsHref(dayRange(date), { category: 'income' })`.
- CASH-R45 changed: owners see no edit-window badge or note; admins keep the deadline badge with the countdown and the "entry locked" alert.
- CASH-R47 changed: skeleton shape as above.
- Everything else kept as is. Update the "Verified against" row to the date only (the shipper's commit is not known yet).

## Slices

1. The whole change above (page, skeleton, messages, module file). It is one page and cannot be split usefully.

## Risks and open questions

- A method disabled for the club that still holds money on an old entry was visible in the removed tiles and is not a form field. Keep that fact visible: when the saved entry has money in a disabled method, show that method's field too (visible when enabled or when `entry` holds an amount above zero for it), so the form total equals the saved total and a save does not silently change what the owner sees. This matches CASH-R22's intent; note it there.
