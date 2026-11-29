# <Page name>: requirements

| | |
|---|---|
| Routes | `/route` (and its query parameters) |
| Area and nav | Area from `system-design.md` §1; sidebar item and tab row |
| Who | Roles that can open it (`src/lib/permissions.ts`), and what each may do |
| Code | Page folder, page-only components, shared components, `src/lib` modules it relies on |
| Verified against | Commit `<sha>`, `<YYYY-MM-DD>` |

## Purpose

One or two sentences: the question this page answers for the owner.

## Requirements

Each row is one behaviour a redesign must keep. Write it so someone can check
it by looking at the page. Name the function in `src/lib/calculations` for
every figure instead of restating the formula in prose.

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| XXX-R01 | … | `path/File.tsx` | `e2e: XXX-001` / `qa: XXX-002` / `file.test.ts` / gap |

### Figures and formulas

### Period, filters and search

### Actions and forms

### Links (what each tap opens)

### Permissions and club scoping

### States (loading, empty, error) and formatting

## Links into this page

Which pages link here, and with which query parameters.

## Test coverage gaps

The requirements marked `gap`, most important first, with the test that
would close each.
