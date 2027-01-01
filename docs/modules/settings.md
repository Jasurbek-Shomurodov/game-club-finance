# Settings: requirements

| | |
|---|---|
| Routes | `/settings`. No query parameters. |
| Area and nav | Manage. No sidebar item of its own: tapping the profile block at the foot of the sidebar opens it (shown when the `settings` feature is allowed); also in the command palette. No tab row. |
| Who | Every role by default (`settings` is in the owner, admin and viewer defaults in `src/lib/permissions.ts`; an owner can remove it on Team). Everyone sees their account, the club list and switches club. Only an owner of the selected club changes club details, business day, payment methods, internet payment day, planned expenses, adds a club, and sees the database health check. The owner Telegram link shows to anyone who owns any club; Connected apps to anyone with the AI assistant in any club. |
| Code | `src/app/(dashboard)/settings/` (`SettingsPageClient.tsx`, `ClubLogoField.tsx`, `ExpensePresetsSection.tsx`, `MigrationHealthPanel.tsx`, `OwnerTelegramSection.tsx`, `OwnerTelegramCard.tsx`, `ConnectedAppsSection.tsx`, `ConnectedAppsCard.tsx`, `SettingsSection.tsx`, `SettingsSkeleton.tsx`), `src/lib/clubDetails.ts`, `src/lib/paymentMethods.ts`, `src/lib/utils.ts` (`normalizeBusinessDayStartHour`), `src/lib/supabase/expensePresets.ts`, `src/components/expense-presets/useExpensePresetForm.tsx`, `src/lib/supabase/migrationHealth.ts`, `src/lib/supabase/ownerTelegram.ts`, `src/lib/ownerTelegramLink.ts`, `src/lib/supabase/connectedApps.ts`, `src/lib/activityNotices.ts`; `src/lib/repositories/clubs.ts` (`fetchClubInternetPaymentDaySetting`, the internet payment day's read); `src/lib/supabase/expensePresets.ts` (`fetchPresetTermsLocked`, an expense plan's terms lock for `src/components/expense-presets/useExpensePresetForm.tsx`) |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Who am I signed in as, and how is this club set up: its name and logo, when
its day starts, which payment methods it takes, its planned monthly expenses,
and whether the database is up to date.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R01 | Sections top to bottom: account card, owner Telegram (when shown), Connected apps (when shown), the selected club's settings card (titled with the club's name), Clubs, Planned expenses (when readable), Database health (owners). | `SettingsPageClient.tsx` | gap |
| SET-R02 | Account card: avatar, full name (or "Account"), a role badge with the role in the selected club (the profile's role only while no club is selected; qa 2026-12-12), email (or a dash), and a Sign out button with a loading state. It uses the account the shell already loaded; no second profile read. | `SettingsPageClient.tsx`, `useSignOut` | gap |
| SET-R03 | Club settings card has four rows, label and help on the left, control on the right (stacked on phones): Club details (logo, name, address, Save), Business day start, Payment methods, Internet payment day. | `SettingsPageClient.tsx` (`SettingRow`) | gap |
| SET-R04 | Clubs section: heading with the number of memberships, one card per club with logo, name, address, role badge and a "Selected" mark on the current one; owners also get a dashed "Add club" card. | `SettingsPageClient.tsx` | gap |
| SET-R05 | Planned expenses section: help text, then one row per live (not archived) preset with category icon (Game Club or Bar tone), name, category, source badge, method badge when set, and the monthly amount "/ month"; owners get Add, Edit and Archive. | `ExpensePresetsSection.tsx` | `e2e: EXP-008` |
| SET-R06 | Database health card (owners): a Check button; after a check, counts of applied, not applied or partial, and unknown migrations, an "attention / all" filter over the migration list with a status badge per file, and the owner-profit feature checks (050/051 functions) with "matches" or not. | `MigrationHealthPanel.tsx` | `e2e: SET-001` |
| SET-R07 | Owner Telegram section: one row "Payments bot". Not linked: help naming the bot, that it answers about online payments and only to the owner set up for it, and a "Get code" button. With a code: the `/link <code>` command with Copy, its expiry time, "Open @bot" (t.me link, new tab) and "Check". Linked: "Linked to <account> since <date>" and Unlink, and the switch of SET-R37. | `OwnerTelegramCard.tsx`, `OwnerTelegramSection.tsx` | `e2e: SET-009`, `src/app/(dashboard)/settings/OwnerTelegramCard.test.tsx` |
| SET-R33 | Connected apps section (29 Dec 2026, docs/modules/mcp.md): the MCP server's address (this site's `/api/mcp`) with Copy, what it is for, that an app only reads until recording bar purchases is turned on for it here and can change nothing else, that salary totals, not separate salary records, are sent, then the AI apps this person connected, newest first, each with its name ("App without a name" when it gave none), the day it was connected, Disconnect and the switch of SET-R36. No app: an empty state. | `ConnectedAppsCard.tsx`, `ConnectedAppsSection.tsx` | `e2e: SET-012`, `src/app/(dashboard)/settings/ConnectedAppsCard.test.tsx` |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R08 | The only money figure is each planned expense's monthly amount (`formatCurrency` + UZS). The health counts are plain numbers from `migrationStatuses(manifest, recordedVersions, probes)`. | `ExpensePresetsSection.tsx`, `src/lib/supabase/migrationHealth.ts` | `src/lib/supabase/migrationHealth.test.ts` |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R09 | No period picker. The health list filter defaults to "needs attention" (partial, not applied, unknown) after each check and can switch to all. | `MigrationHealthPanel.tsx` | `e2e: SET-001` |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R10 | Club details: name (required, max `CLUB_NAME_MAX_LENGTH`) and address (max `CLUB_ADDRESS_MAX_LENGTH`) validated by `validateClubDetails`; Save is disabled while nothing changed (`clubDetailsUnchanged`) or a logo uploads; saves with `buildClubDetailsUpdate` (blank address becomes null) to `clubs` for the selected club, then refreshes the club list. | `SettingsPageClient.tsx`, `src/lib/clubDetails.ts` | `src/lib/clubDetails.test.ts` |
| SET-R11 | Logo: tap the square to pick an image (jpeg, png, webp, avif, gif), up to 2 MB, uploaded with `uploadShowcaseImage(club, 'logo')`; × resets to the default badge. The logo is saved only with the club details Save. Wrong type, too large and failed upload show their own messages. | `ClubLogoField.tsx` | `qa: SET-005` |
| SET-R12 | Business day start: a select of 00:00 to 23:00 that saves on change to `clubs.business_day_start_hour`; a failed save puts the saved hour back. After saving, the shell's club data refreshes so every page's business date (`todayIso`, cashier, closing stock, reports defaults) follows the new hour. | `SettingsPageClient.tsx` | `qa: SET-002`, `src/lib/utils.test.ts` (`normalizeBusinessDayStartHour`) |
| SET-R13 | Payment methods: a checkbox card each for cash, terminal and card (`PAYMENT_METHODS` order) that saves on change to `clubs.enabled_payment_methods`; the last enabled method cannot be turned off ("at least one" error). A failed save puts the saved set back. Every form then offers only this subset (`normalizePaymentMethods`); existing records do not change. | `SettingsPageClient.tsx`, `src/lib/paymentMethods.ts` | `qa: SET-001`, `src/lib/paymentMethods.test.ts` |
| SET-R32 | QR code is not a payment method here: it is a field of Daily Cash from the club's start date (`clubs.qr_income_from`, CASH-R71), which no page sets (`docs/runbooks/payments-bot.md`, "The QR field"). The database refuses a change of it from any signed-in user, the owner too (42501); every other club setting is saved as before. A change by maintenance is in Edit history (HIST-R27). | `migrations/243_daily_cash_qr_income.sql` (`guard_qr_income_from`) | `src/lib/supabase/qrIncomeMigration.test.ts` |
| SET-R14 | Internet payment day: "None" or day 1 to 31, saves on change to `clubs.internet_payment_day`; used by the Telegram daily report the day before to remind about internet (a later day falls on the month's last day). Read on this page only; before migration 087 the control is disabled with an "unavailable" note. | `SettingsPageClient.tsx`, `src/lib/telegram/sendDailyFinanceReport.ts` | gap |
| SET-R15 | Every club update checks a row was updated; RLS matching no row (owner role revoked meanwhile) is an error, not success. | `SettingsPageClient.tsx` | gap |
| SET-R16 | Tapping a club card switches the selected club (`setSelectedClubId`); the page then shows that club's settings. | `SettingsPageClient.tsx` | gap |
| SET-R17 | Add club (owner): modal with name (required, max 120) and address (max 200), calls `create_club_with_owner`, then refreshes clubs and selects the new club. The modal cannot close while saving. | `SettingsPageClient.tsx` | gap |
| SET-R18 | Planned expenses: Add and Edit open the shared preset form (`useExpensePresetForm`, same one Financial analysis uses); with a payment linked the category is locked and the amount stays editable. Archive asks for confirmation and sets `archived_at` (club-scoped); history is kept. | `ExpensePresetsSection.tsx`, `useExpensePresetForm.tsx` | `e2e: EXP-008`, `src/lib/supabase/expensePresets.test.ts` |
| SET-R19 | Owner Telegram: Get code calls `createOwnerTelegramLinkCode`; Check clears the read cache and re-reads the link (toast "linked", or "not linked yet"); Unlink asks for confirmation, then `unlinkOwnTelegram`. Copy puts the command on the clipboard; a blocked clipboard leaves it on screen. The link is per person, not per club. | `OwnerTelegramSection.tsx`, `src/lib/supabase/ownerTelegram.ts` | `e2e: SET-009`, `src/lib/supabase/ownerTelegram.test.ts` |
| SET-R20 | Database health Check loads the manifest lazily and runs `loadMigrationHealth` and `loadProbeResults` for the club; a newer check discards an older one. Read-only. | `MigrationHealthPanel.tsx` | `e2e: SET-001`, `src/lib/supabase/migrationHealthRpc.test.ts` |
| SET-R34 | Disconnect asks for confirmation, then ends that app's access in Supabase Auth (`auth.oauth.revokeGrant`): it is refused from its next question. The app then leaves the list at once and stays off it, whatever the reload in place after it does (it fails, or still names the app); connected again, it is listed again. A disconnect that fails keeps the app and shows the error under the list. Copy puts the address on the clipboard; a blocked clipboard leaves it on screen. | `ConnectedAppsSection.tsx`, `src/lib/supabase/connectedApps.ts` | `e2e: SET-012`, `src/lib/supabase/connectedApps.test.ts`, `src/app/(dashboard)/settings/ConnectedAppsSection.test.tsx` |

### Telegram and other side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R21 | Saving club details, business day, payment methods, internet payment day, and archiving a planned expense call `announceActivity(clubId)`, which asks `/api/activity` to send the club's pending activity notices (migration 183). | `SettingsPageClient.tsx`, `ExpensePresetsSection.tsx`, `src/lib/activityNotices.ts` | `src/lib/activityNotices.test.ts` |
| SET-R22 | The page never shows a bot token or chat id; Telegram group routing is set by environment variables, not here. | `SettingsPageClient.tsx` | `qa: SET-003` |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R23 | Club cards and the Add club card are tappable `Card`s (switch club, open the modal). "Open @bot" opens `https://t.me/<bot>`. No other figure links. | `SettingsPageClient.tsx`, `OwnerTelegramCard.tsx` | `e2e: SET-009` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R24 | For a non-owner of the selected club, the club details inputs, logo, business day, payment methods and internet day are disabled, Save is not shown, and a note says only owners can change these. Every write function also returns early unless owner; RLS enforces it. | `SettingsPageClient.tsx` | gap |
| SET-R25 | Add club card and modal, and the Database health card, render only for an owner of the selected club. | `SettingsPageClient.tsx` | `e2e: SET-001` (owner side only) |
| SET-R26 | Planned expenses show only to members with `dashboard`, `expenses`, `reports` or `owner_profit` (the 091 read policy); Add, Edit and Archive only to owners. Hidden before migration 091. | `ExpensePresetsSection.tsx` | `src/lib/supabase/expensePresets.test.ts` |
| SET-R27 | Owner Telegram shows only when the user owns any club (`ownsAnyClub`) and migration 190 exists. It names the bot of `NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME`, or the payments bot (`PAYMENTS_BOT_USERNAME`) when that is not set. | `OwnerTelegramSection.tsx`, `src/lib/ownerTelegramLink.ts` | `src/lib/ownerTelegramLink.test.ts`, `src/app/(dashboard)/settings/OwnerTelegramSection.test.tsx` |
| SET-R28 | All club reads and writes use the selected club's id; switching club resets the drafts (details, hour, methods, internet day) to that club's saved values and remounts the presets and health sections. A silent club refresh does not wipe an unsaved payment-method draft. | `SettingsPageClient.tsx` | gap |
| SET-R35 | Connected apps shows to a member with the `assistant` feature in any of their clubs, the same people `/oauth/consent` lets connect one. It is per person, not per club: each app reaches the clubs that person has it in (MCP-R10). An app ended by signing out or by losing access (MCP-R28, MCP-R30) is no longer listed. While Supabase's OAuth server is off it says connecting is not turned on yet, not an error. | `ConnectedAppsSection.tsx`, `src/lib/supabase/connectedApps.ts` | `src/app/(dashboard)/settings/ConnectedAppsCard.test.tsx`, `src/lib/supabase/connectedApps.test.ts` |
| SET-R36 | Each connected app has a switch "Can record bar purchases", off by default (MCP-R39). It shows only to a person who may record purchases in a club an app of theirs reaches: an owner or admin there with `stock_purchase` and `assistant`; and not while it is not known (its read failed, which is logged, or migration 259 is missing): the apps and Disconnect are listed all the same. Turning it on asks for confirmation and says what it allows; turning it off works at once. While it is saved every switch and Disconnect is disabled; then it shows the new state at once, without reading the list again. A failed save keeps the switch as it was and shows the error under the list. An app turned on before it was connected again shows as off. | `ConnectedAppsCard.tsx`, `ConnectedAppsSection.tsx`, `src/lib/supabase/connectedApps.ts` | `e2e: SET-013`, `src/app/(dashboard)/settings/ConnectedAppsSection.test.tsx`, `src/app/(dashboard)/settings/ConnectedAppsCard.test.tsx`, `src/lib/supabase/connectedApps.test.ts` |
| SET-R37 | Once the Telegram account is linked, a switch "Tell me when a page fails" under it: the messages of SHELL-R69, for every club the person owns. It is the person's own setting, not the club's; off for every new link, and unlinking ends it. Each person reads and changes only their own (RLS, and no other column of the link can be changed). It works at once in both directions, without a question: while it is saved the card's buttons and the switch are disabled, then it shows the new state; a failed save keeps the old one and shows the error under the card. Not shown while the account is not linked, while the payments bot has no token (the page is told only that, never the token) or before the database has the setting; the rest of the card works then. Added 1 Jan 2027. | `OwnerTelegramCard.tsx`, `OwnerTelegramSection.tsx`, `page.tsx`, `src/lib/supabase/ownerTelegram.ts` | `src/app/(dashboard)/settings/OwnerTelegramCard.test.tsx`, `src/app/(dashboard)/settings/OwnerTelegramSection.test.tsx`, `src/lib/supabase/ownerTelegram.test.ts`, `src/lib/supabase/pageFailureNoticesMigration.test.ts`, `e2e: SET-009` (not shown without a bot), `qa: SET-014` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SET-R29 | Route loading shows `SettingsSkeleton` (sections with divided setting rows); before a club is known, each control shows its own skeleton; the internet day and presets show skeletons while loading; the owner Telegram card has `OwnerTelegramCardSkeleton` (the account's row and the switch of SET-R37) and the connected apps `ConnectedAppsCardSkeleton`. | `SettingsSkeleton.tsx`, `loading.tsx`, `OwnerTelegramCard.tsx`, `ConnectedAppsCard.tsx` | `src/app/(dashboard)/settings/OwnerTelegramCard.test.tsx`, `src/app/(dashboard)/settings/ConnectedAppsCard.test.tsx` (their own cards) |
| SET-R30 | Save errors appear as inline alerts under the club settings card, one per setting; presets and Telegram show a retry alert on a failed load; no planned expenses shows an empty state. | `SettingsPageClient.tsx`, `ExpensePresetsSection.tsx`, `OwnerTelegramCard.tsx` | `src/app/(dashboard)/settings/OwnerTelegramCard.test.tsx` |
| SET-R31 | Hours show as `HH:00`; dates and times in the app language (`formatDateOnly`, `formatTime`); money with thousands separators. All copy exists in en, ru and uz (`settings.*`). | `SettingsPageClient.tsx`, `OwnerTelegramCard.tsx` | `src/app/(dashboard)/settings/OwnerTelegramCard.test.tsx` (Telegram messages only) |

## Links into this page

- Sidebar profile block (name and role) opens `/settings` when the `settings` feature is allowed.
- Command palette entry "Settings" (`can('/settings')`).
- Edit history rows about `clubs` and `expense_presets` open `/settings` (`src/lib/entryHistory.ts`).

## Test coverage gaps

1. SET-R13: payment-method subset is only a manual case. Add an e2e that turns off `card`, checks the Daily cash and salary payment forms no longer offer it, that the last method cannot be turned off, and turns it back on.
2. SET-R12: business day hour. Add an e2e that sets a start hour after the current time and checks the dashboard's "today" moves to the previous date, then restores it.
3. SET-R24: non-owner view. Extend `e2e: AUTH-003` to open `/settings` as a viewer and check the club controls are disabled, no Save, no Add club, no health card.
4. SET-R10, SET-R15: club details save. Add an e2e that renames the test club and checks the club picker, and a component test for the "no row updated" error.
5. SET-R17, SET-R16: create and switch club. Add an e2e that creates a club in a disposable account and lands on it.
6. SET-R14: internet payment day. Add a component test for the unavailable state and an e2e for saving a day.
7. SET-R28: club switch resets drafts. Add a component test switching `selectedClub` with an unsaved draft.
8. SET-R29, SET-R30, SET-R01: page skeleton and error layout. Add component tests for `SettingsSkeleton` shape and each inline error.
9. SET-R11: logo type and size validation. Add a component test for `ClubLogoField`.
