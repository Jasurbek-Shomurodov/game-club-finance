# Daily closing: multi-select filters

## Goal and user flow

The owner narrows Reports → Daily closing ("Kunlik yopilish") to several
categories and several payment methods at once (for example Salary + Rent paid
in Cash + Terminal), sees at a glance which filters are on, and clears one or
all with a tap. Day headers and rows follow the filters.

Today (commit 25ad5f0) the table has a search box, a single-choice category
`<Select>`, a single-choice payment method `<Select>` and the Open/Closed chips.

## Placement

Same place: the filter row in the Daily closing card header of
`src/app/(dashboard)/reports/ReportsPage.tsx`. No new page. Links that open the
closeout with a category (`?category=expense:rent`, summary cards via
`showCloseout`) keep working and preselect that one item.

## Architecture

### New PresentationFoundation component: `FilterMenu`

`src/components/PresentationFoundation/FilterMenu.tsx`, exported from `index.ts`
and documented in its `README.md`. A button that opens a popover list of
checkable options (reuse `ActionMenu`'s positioning, portal, `usePresence`
motion, `menuKeyAction` keyboard handling and modal layering; do not fork a
second popover system).

- Props: `label` (accessible name and the button text when nothing is chosen,
  e.g. "All categories"), `options: { value, label, icon?, group? }[]`,
  `groups?: { key, label }[]`, `value: string[]`, `onChange(next: string[])`,
  `allLabel`, `controlSize`, `className`, and a function or translations for
  the summary text.
- Empty `value` means "all". The list starts with an "All" row (checked when
  empty; choosing it clears). Each group has a header row that toggles every
  option in it (checked / indeterminate / unchecked).
- Rows are `role="menuitemcheckbox"` with `aria-checked` (`mixed` for a
  partial group). Choosing a row keeps the menu open. Escape/Tab/outside tap
  closes.
- Button text: the `allLabel` when empty, the option's label when one is
  chosen, "{first} +N" when more. A small count badge when 2+ are chosen. The
  button reads as active (accent border/tone from the system) when anything
  is chosen.
- Tappable targets ≥ 40px on touch; on phones the menu is full-width under the
  button.
- Unit tests for the pure parts (summary text, group toggle result) and a
  render test for checked/mixed states.

### Pure logic (`src/lib/calculations`)

- `moneyReport.ts`: add `buildMultiFilteredMoneyReport(rows, filters:
  MoneyReportCategoryFilter[], ...)` (or extend `buildFilteredMoneyReport` to
  take an array) giving the **union** of the chosen filters: daily income rows
  when `income`/`money_in` is chosen, debt payments when `debt_payment`/
  `money_in`, exchanges when `exchange`, expenses when `expense` or their
  `expense:<category>` is chosen. Empty array = everything (same as `'all'`,
  including reserve moves, bar sales and stock purchases). Tests.
- `reportPaymentMethodFilter.ts`: take a set of methods instead of one.
  `activityUsesPaymentMethod` matches any chosen method. `rowsForPaymentMethod`
  keeps every chosen income column, expenses/debts in any chosen method,
  exchanges touching any chosen method. Day figures: `total` is the sum of the
  chosen UZS methods' `day[method]`; with only `usd` chosen it is `day.total`
  (as now). Update its tests for multi-method cases (cash + terminal with a
  cash→terminal exchange nets to 0 in total).

### ReportsPage state

- `categoryFilters: MoneyReportCategoryFilter[]` (was one value),
  `methodFilters: ReportPaymentMethod[]` (was one value). `requestedCategory`
  from the URL maps to `[that]` (or `[]` for none/`all`).
- `showCloseout(categories, source, methods = [])` sets both arrays; the
  summary cards keep passing one category.
- The USD tile's `onSelectUsd` opens the closeout with **all categories and
  methods `['usd']`** (today it opens Exchanges only, which hides dollar
  expenses).
- Under the filter row, when any filter (search, categories, methods, source)
  is on: a row of removable chips (each chosen category / method, with ×) and a
  "Clear filters" ghost button that resets search, categories, methods and
  source. Use `Badge`/`Button` from PresentationFoundation, no bespoke markup.
- Mobile: search full width; the two FilterMenus side by side (two columns);
  the Open/Closed chips on their own row. Desktop: one row as now.
- Empty state: a "no entries match these filters" text with a Clear filters
  action whenever any filter is on.
- Export keeps exporting exactly the filtered rows.

## Design rules

Components from PresentationFoundation only; tones from `tone.ts`; motion from
the system (`popoverMotion`). Update `ReportsSkeleton.tsx` to the new filter
row shape. Copy in `en.json`, `ru.json`, `uz.json` together (reports section):
filter labels, "{label} +{count}", "Clear filters", "No entries match these
filters.", group labels already exist (`incomeCategories`, `expenseCategories`,
`exchanges`).

## Tests

- Unit: `buildMultiFilteredMoneyReport` union cases; multi-method
  `reportPaymentMethodFilter`; `FilterMenu` summary/group logic and states.
- e2e: no spec drives this filter today; if a spec reads the category select on
  Reports, update it.

## Slices

1. Everything above in one slice (component, logic, page, copy, skeleton).

## Risks

- Day figures for mixed USD + UZS method sets count only the UZS methods'
  movement (a dollar buy already shows as the UZS side leaving).
