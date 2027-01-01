# Shell, navigation and permissions: requirements

| | |
|---|---|
| Routes | Every admin route under `src/app/(dashboard)`; `/login` (`?next=`, `?error=oauth`), `/forgot-password`, `/update-password`, `/auth/callback`; redirect-only `/expense`, `/expenses`, `/balance`, `/income`; admin host root `/` |
| Area and nav | Wraps every admin area: sidebar (desktop), drawer and bottom bar (phone), top bar, command palette, quick-add sheet |
| Who | Every signed-in user. Members with no active club see the pending-approval screen. Page access per role is the matrix below |
| Code | `src/app/(dashboard)/layout.tsx`, `loading.tsx`, `error.tsx`; `src/app/global-error.tsx`; `src/components/layout/{DashboardShell,Sidebar,BottomNav,CommandPalette,SectionTabs,usePendingTeamCount,useSignOut}.tsx`; `src/app/(auth)/*`, `src/app/auth/callback/route.ts`; `src/proxy.ts`; `src/lib/{permissions,navigation,commands,quickActions,routes,publicSite,locale,appInstall,theme}.ts`; `src/lib/supabase/{dashboardBootstrap,memberships,commandSearch}.ts`; `src/i18n.ts`; `src/components/i18n/AppIntlProvider.tsx`; `PresentationFoundation/{LanguageSwitcher,ThemeToggle}.tsx`; `src/lib/repositories/team.ts` (`fetchOwnProfile`, the shell's own name and role; `fetchPendingAccessCount`, the Team badge) |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Gets a signed-in person into the right club, shows only the pages their role
and feature grants allow, and lets them reach any screen or everyday action in
one or two taps.

## Role and page matrix

Source: `FEATURE_DEFINITIONS`, `ROLE_DEFAULTS`, `featureForPath`,
`canAccessPath` in `src/lib/permissions.ts`. "Default" means the role's
default when the membership has no saved `feature_access`; an owner who saves an
explicit list for a member replaces the default (`featureAccessForMembership`).
Owners always have every feature. "Grant" means off by default, opens only when
an owner ticks it on Team.

| Page (route) | Feature key | Owner | Admin | Viewer |
|---|---|---|---|---|
| `/dashboard`, `/financial-analysis`, `/game-club-money-details`, `/bar-money-details` | `dashboard` | yes | default | default |
| `/assistant` | `assistant` | yes | grant | grant |
| `/daily-cash` (and `/income` redirect) | `daily_cash` | yes | default | grant |
| `/closing-stock`, `/write-offs`, `/promotions` | `closing_stock` | yes | default | grant |
| `/stock-purchase` | `stock_purchase` | yes | default | grant |
| `/products` | `inventory` | yes | default | default |
| `/reports` | `reports` OR `expenses` | yes | default | default |
| `/reports?view=writeOffs` tab | owner only (`ownerOnly` tab) | yes | no | no |
| `/collected`, `/daily-report`, `/monthly-report` | `reports` | yes | default | default |
| `/expense`, `/expenses`, `/balance` (redirects) | `expenses` | yes | default | grant |
| `/money-taken` | `owner_profit` | yes | default | default |
| `/debts` | `debts` | yes | default | default |
| `/salaries`, `/salaries/*` | none: always open; `salaries` grants editing | yes | open (edit by grant) | open (edit by grant) |
| `/showcase`, `/showcase/games`, `/showcase/google` | `showcase` | yes | grant | grant |
| `/showcase/brand` | `showcase` + owner-only tab | yes | no tab | no tab |
| `/team`, `/history`, `/reserve`, `/test-checklist` | `team` (`ownerOnly`) | yes | never | never |
| `/settings` | `settings` | yes | default | default |
| Tick a date collected (Reports) | `collection` | yes | grant | grant |
| ~~Move entry to reserve (Reports)~~ Removed (2026-12-01, the Reports entry sheet now collects instead): `reserve_deposit` stays a valid stored key (194) but grants nothing in the app and Team no longer lists it (`TEAM_FEATURES`); `canMoveEntryToReserve` is gone | `reserve_deposit` (retired) | yes | never offered | never |
| Any unmapped path | none (`featureForPath` null) | yes | yes | yes |

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R01 | The dashboard layout server-loads the account with `getDashboardBootstrap` (one `get_dashboard_bootstrap` RPC, validated by `auth.getUser()`), and redirects to `/login` when there is no user | `(dashboard)/layout.tsx`, `supabase/dashboardBootstrap.ts` | `src/lib/supabase/dashboardBootstrap.test.ts`, `e2e: AUTH-001` |
| SHELL-R02 | A bootstrap read failure that is not a missing RPC throws (error boundary) instead of returning null, so a valid session never loops between `/login` and the dashboard | `dashboardBootstrap.ts` | `src/lib/supabase/dashboardBootstrap.test.ts` |
| SHELL-R03 | Desktop (>= 1024 px): fixed 16rem left sidebar; ⌘B / Ctrl+B or the panel button collapses it fully off-canvas (inert, aria-hidden) and the top-bar menu button reappears | `DashboardShell.tsx`, `Sidebar.tsx` | gap |
| SHELL-R04 | Phone: fixed 3.5rem top bar with the menu button, the page title (portalled by `PageHeader`) or, when no page sets one, the club name with a gamepad tile; the menu opens the sidebar as a left `Drawer` (`id="mobile-nav"`). The bar is opaque with no backdrop blur, and its height adds the top safe area, so iOS Safari fills the strip behind the clock with the bar's colour in both themes and no page content shows above it (27 Dec 2026) | `DashboardShell.tsx`, `Sidebar.tsx` | `e2e: NAV-002` |
| SHELL-R05 | Desktop top bar is sticky and hosts the page title and the page's actions (`TopBarActionsSlot`); when they would overflow one line (`useTopBarCrowded`) the actions move back into the page and stay there until resize or another page | `DashboardShell.tsx` | gap |
| SHELL-R06 | Top bar right side: Search button with the shortcut hint (`⌘K` on Apple devices, `Ctrl K` elsewhere) on desktop, a search icon on phones, and the `ThemeToggle`; search shows only once the shell is ready | `DashboardShell.tsx` | `e2e: CMD-001` |
| SHELL-R07 | Sidebar groups, in order: (no label) Dashboard, Financial analysis, Assistant; Every day: Daily cash, Bar; Money: Reports, Owner profit, Reserve, Debts, Salaries; Manage: Public page (`/showcase`), Team. Items the member cannot open are hidden; empty groups are hidden | `Sidebar.tsx` | `e2e: NAV-001` |
| SHELL-R08 | Section items (Bar, Owner profit, Team) lead to the first tab the member can open (`sectionHome`) and are hidden when there is none | `Sidebar.tsx`, `navigation.ts` | `src/lib/navigation.test.ts`, `e2e: NAV-001` |
| SHELL-R09 | Exactly one sidebar item is lit per page (`isSidebarItemActive`): a section item on all its tabs; Reports on `reports` and `expenses` pages; Dashboard not on Financial analysis; Reserve lights only Reserve; `/test-checklist` lights Team | `navigation.ts` | `src/lib/navigation.test.ts` |
| SHELL-R10 | Team item shows the open access-request count badge (owners only, `usePendingTeamCount`: `count_pending_access_requests` RPC with legacy fallback); re-counted on club change, on `TEAM_CHANGED_EVENT`, and on focus at most once a minute | `usePendingTeamCount.ts` | `qa: AUTH-006` |
| SHELL-R11 | Sidebar footer: language switcher, profile row (avatar, full name, role label) that opens `/settings` when the member has `settings` (plain row otherwise), and a Sign out button | `Sidebar.tsx` | gap |
| SHELL-R12 | Sign out first disconnects the person's AI apps (MCP-R30), waiting 2 s at most and going on after any failure, then calls `auth.signOut()` (every session of the account) and hard-navigates (`location.replace('/login')`) even on network failure, dropping the router cache | `useSignOut.ts` | `src/components/layout/useSignOut.test.ts` |
| SHELL-R13 | Phone bottom bar (below 1024 px, once a club is loaded): up to 4 screens from `primaryNavItems` (dashboard, daily cash, bar, reports, owner profit, debts, salaries in that priority), or 3 plus a centred "+" quick-add when the member has quick actions, then a More button that opens the drawer and carries the access-request badge | `BottomNav.tsx`, `navigation.ts` | `e2e: NAV-002`, `src/lib/navigation.test.ts` |
| SHELL-R14 | The bottom bar hides while a text field has focus (`useTypingInField`) and while the drawer is open; pages reserve room for it through `--bottom-nav` | `BottomNav.tsx`, `DashboardShell.tsx` | `e2e: NAV-002` |
| SHELL-R15 | Section tab rows (`SectionTabs`, `SECTION_TABS`): bar (closing stock, write-offs, stock purchase, products, promotions), ownerMoney (owner profit, history), team (team, history), reports (closeout, collected, write-offs owner-only, day, month), salaries (employees, daily operations, history), showcase (page, games, Google, brand owner-only). Only tabs the member can open; the row is hidden when fewer than 2 | `navigation.ts`, `SectionTabs.tsx` | `src/lib/navigation.test.ts`, `e2e: NAV-001` |
| SHELL-R16 | The active tab is the deepest matching route; pages whose tabs share a route (Reports views, Salaries) pass `active` and may switch in place via `onSelect` | `navigation.ts` (`activeSectionTab`), `SectionTabs.tsx` | `src/lib/navigation.test.ts` |
| SHELL-R17 | Skip-to-content link, `main#main-content` gets focus on phone route changes; a thin top progress bar shows while a navigation is pending (cleared after 10 s if the route never changes) | `DashboardShell.tsx` | gap |
| SHELL-R18 | Route changes close the drawer, palette and quick-add sheet | `DashboardShell.tsx` | gap |
| SHELL-R19 | Page content is capped at `max-w-screen-2xl` and enters with `.page-enter` | `DashboardShell.tsx` | `e2e: UI-001` |
| SHELL-R20 | The admin and sign-in layouts export `APP_INSTALL_METADATA` (manifest `/admin.webmanifest`, app icons, iOS web-app meta), no service worker | `layout.tsx`, `(auth)/layout.tsx`, `appInstall.ts` | `src/lib/appInstall.test.ts` |

### Club switcher and club context

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R21 | The club switcher at the top of the sidebar (native select overlay with club logo, name and role) lists only memberships whose club `is_active`, sorted by name | `Sidebar.tsx`, `DashboardShell.tsx` (`membershipOptions`) | `e2e: AUTH-002` |
| SHELL-R22 | Initial club: the server picks the `SELECTED_CLUB_COOKIE` club if the user is a member, else the first membership; the client then prefers the current, then the localStorage club, else the first | `dashboardBootstrap.ts`, `DashboardShell.tsx` | `src/lib/supabase/dashboardBootstrap.test.ts` |
| SHELL-R23 | Switching club writes localStorage and the cookie (1 year), closes the drawer, and calls `router.refresh()` on every page except `/dashboard` (which refetches on its own) | `DashboardShell.tsx` | `e2e: AUTH-002`, `qa: AUTH-005` |
| SHELL-R24 | `useClub()` exposes the account, selected club, role, feature access, `businessDayStartHour` (normalized), enabled payment methods (`normalizePaymentMethods`), loading and `refreshClubs`; every page scopes reads and writes to `selectedClubId` | `DashboardShell.tsx` | `e2e: AUTH-002` |
| SHELL-R25 | `refreshClubs` re-reads profile and memberships in place (the page stays mounted); only the very first load shows the skeleton. A failed membership read throws and is shown as an error, never as "no memberships" | `DashboardShell.tsx`, `supabase/memberships.ts` | `src/lib/supabase/memberships.test.ts` |
| SHELL-R26 | The role used for permissions is the selected membership's role, falling back to the profile role | `DashboardShell.tsx` | gap |

### Permissions and redirects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R27 | Role defaults and feature keys follow the matrix above; owners always get every feature; `team` is owner-only even when granted | `permissions.ts` | `src/lib/permissions.test.ts` |
| SHELL-R28 | Opening a page the member cannot access replaces the URL with `defaultPathForAccess` (first feature page they have, `/reports` for expenses-only, else `/salaries`) and shows a skeleton meanwhile; with no fallback it shows an "Access denied" card | `DashboardShell.tsx`, `permissions.ts` | `e2e: SYS-002` (viewer on /test-checklist), `src/lib/permissions.test.ts` |
| SHELL-R29 | UI hiding is not the boundary: every write is refused by RLS / API for a member without the feature | server, RLS | `e2e: AUTH-003 EXP-002` |
| SHELL-R30 | `/expense`, `/expenses`, `/balance` redirect to `/reports`; `/income` redirects to `/daily-cash` (server `redirect`) | `(dashboard)/{expense,expenses,balance,income}/page.tsx` | `src/lib/permissions.test.ts` (feature mapping); redirect itself gap |
| SHELL-R31 | A signed-in user with no active club membership sees the pending-approval card (name, "only an owner can grant access", Sign out) on any path, and no club page | `DashboardShell.tsx` (`PendingApproval`) | `e2e: AUTH-004`, `qa: AUTH-004` |

### Command palette and quick add

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R32 | ⌘K / Ctrl+K toggles the command palette from anywhere; the search resets on every opening | `DashboardShell.tsx`, `CommandPalette.tsx` | `e2e: CMD-001` |
| SHELL-R33 | Empty query lists Quick actions then Pages. Quick actions (`quickActions`), only those allowed: Add expense (`expenses`, opens the expense form on `/reports`), Enter cash, Count stock, Record purchase (owner/admin), Add debt (`canManageDebts`, opens the debt form) | `commands.ts` | `src/lib/commands.test.ts`, `e2e: CMD-001` |
| SHELL-R34 | Pages (`commandPages`) list every screen the member can open in sidebar order, section tabs labelled "Page: Tab"; owner-only `/test-checklist` and `/showcase/brand` are listed for owners only | `commands.ts` | `src/lib/commands.test.ts`, `e2e: SYS-001`, `e2e: SYS-002` |
| SHELL-R35 | Matching (`filterCommands`): every typed word must appear in label or English keywords, case and apostrophes ignored; labels starting with the query rank first | `commands.ts` | `src/lib/commands.test.ts` |
| SHELL-R36 | From 2 typed characters the palette also searches product names and debtors (with remaining debt formatted `formatCurrency` + currency) of the selected club, max 6 each, only if the member can open `/products` / `/debts`; picking one opens that page with the name in its search box (`requestPageSearch`). Products are found by any of their names in any language and listed by the name of the app's language (`filterProductCommands`, the rule of PROD-R41; since 25 Dec 2026). The debtors are `loadDebtors` (`usecases/debts.ts`: `fetchOpenDebtorRows`, then `namedDebtors`), the same people and sums as the Debts page; a failed read shows no debtors. | `CommandPalette.tsx`, `supabase/commandSearch.ts`, `usecases/debts.ts`, `quickActions.ts` | `src/lib/supabase/commandSearch.test.ts`, `src/lib/usecases/debts.golden.test.ts`, `src/lib/usecases/agreement.test.ts`, `src/lib/commands.test.ts` |
| SHELL-R37 | Arrow keys move the selection (wrapping), Enter runs it, Esc closes; "No results" shows when nothing matches | `CommandPalette.tsx` | `e2e: CMD-001` |
| SHELL-R38 | Quick-action form requests live in memory only (not the URL), are consumed once, and expire after 10 s | `quickActions.ts` | `src/lib/commands.test.ts` |
| SHELL-R39 | Phone "+" opens the Quick add sheet with the same quick actions as large buttons | `CommandPalette.tsx` (`QuickAddSheet`) | `e2e: NAV-003` |

### Language and theme

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R40 | Language switcher offers RU, UZ, EN (sidebar footer and sign-in pages); switching loads the catalog, sets `<html lang>` and the `locale` and `NEXT_LOCALE` cookies (1 year), without a reload and keeping page state | `LanguageSwitcher.tsx`, `AppIntlProvider.tsx` | `qa: I18N-003` |
| SHELL-R41 | Locale resolution: `?lang=` header (public pages only), then the `locale` cookie, then Accept-Language best match; no header gives Russian, unsupported languages give English. Time zone is `Asia/Tashkent` | `src/i18n.ts`, `locale.ts` | `src/lib/locale.test.ts` |
| SHELL-R42 | Theme toggle flips light/dark (from System it flips against the current system scheme), stores the `THEME_COOKIE` for a year and sets `<html data-theme>` so the server renders the same theme | `ThemeToggle.tsx`, `theme/AppThemeContext.tsx`, `theme.ts` | `src/lib/theme.test.ts`, `qa: UI-002` |

### Sign-in, proxy and domains

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R43 | Proxy: a protected path with no `sb-*-auth-token` cookie redirects to `/login` without calling Auth, keeping the full path and query in `next` (not for `/` or `/dashboard`) | `src/proxy.ts` | `src/proxy.test.ts`, `e2e: AUTH-001` |
| SHELL-R44 | Proxy: a protected path with an auth cookie passes through; the layout validates it | `src/proxy.ts` | `src/proxy.test.ts` |
| SHELL-R45 | Proxy: `/login` with a valid session redirects to the safe `next` or `/dashboard`; external or protocol-relative `next` values are dropped (`safeRedirectPath`) | `src/proxy.ts`, `lib/validation` | `src/proxy.test.ts`, `src/lib/validation/index.test.ts` |
| SHELL-R46 | `/`, `/club/*`, `/brand/*` and `PUBLIC_PAGES` (`/privacy`, robots, sitemap, indexnow key) are public; `/forgot-password` and `/auth/callback` work signed out; `/update-password` needs the recovery session; `/.well-known/*` never redirects to login (machines ask it, MCP-R06) | `src/proxy.ts`, `publicSite.ts` | `src/proxy.test.ts` |
| SHELL-R47 | Host split (`routePublicSite`): on `PUBLIC_SITE_HOSTS` the root rewrites to `/brand/<PUBLIC_SITE_BRAND_SLUG>`, club/brand/public pages pass, every other path redirects to `ADMIN_SITE_URL` + path + query (or `/` if unset); the admin host root redirects to `/dashboard`; with no env every host is the admin app | `publicSite.ts`, `src/proxy.ts` | `src/lib/publicSite.test.ts`, `src/proxyPublicSite.test.ts` |
| SHELL-R48 | Login page: Google button (OAuth via `/auth/callback`, deep link carried in `LOGIN_NEXT_COOKIE` for 10 min), email and password form, "Forgot password" link, a no-access help box; wrong credentials show `auth.loginError`, a network failure `auth.networkError`, `?error=` shows `auth.oauthError` (provider text never shown); success goes to `next` or `/dashboard` | `(auth)/login/page.tsx` | `e2e: AUTH-001` |
| SHELL-R49 | `/auth/callback` exchanges the code for a session and redirects to the cookie's safe `next` or `/dashboard`; on error or a failed exchange it redirects to `/login?error=oauth` (keeping `next`); with no code to `/login`; it always clears the cookie | `auth/callback/route.ts` | gap |
| SHELL-R50 | Forgot password: sends `resetPasswordForEmail` with redirect to `/auth/callback` and sets the `next` cookie to `/update-password` for an hour; shows "sent to <email>" on success, an error otherwise, and a Back to login link | `(auth)/forgot-password/page.tsx` | gap |
| SHELL-R51 | Update password: two fields, minimum 8 characters and must match (inline errors), `auth.updateUser`; on success a confirmation, then `/dashboard` after 1.2 s | `(auth)/update-password/page.tsx` | gap |
| SHELL-R52 | Sign-in layout: brand panel on desktop (hidden on phones), theme toggle and language switcher at the top of the form column; login shows a skeleton while search params resolve | `(auth)/AuthLayout.tsx`, `login/page.tsx` | gap |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHELL-R53 | While the layout's bootstrap is pending, `ShellSkeleton` draws the same frame (sidebar, phone top bar, paddings) with a `PageSkeleton` | `(dashboard)/layout.tsx` | gap |
| SHELL-R54 | Route `loading.tsx` shows `PageSkeleton` inside the shell; pages with their own layout must ship their own skeleton | `(dashboard)/loading.tsx` | `src/app/(dashboard)/loadingSkeletons.test.tsx` |
| SHELL-R55 | Route error boundary keeps the shell: a card with "Retry" and "Back to dashboard", saying that what was already saved is safe (not what was only typed; changed 1 Jan 2027). Retry reloads the page (`window.location.reload()`): rendering it again in place never recovers from a script that did not load, because React keeps the failed import. The error is recorded once (source `page`, SHELL-R64). Changed 1 Jan 2027: Retry was `reset`. | `(dashboard)/error.tsx` | `src/app/(dashboard)/error.test.tsx` |
| SHELL-R56 | When the browser goes offline a warning alert (`nav.offlineTitle`/`offlineBody`) shows above the page and leaves when the connection returns | `DashboardShell.tsx` (`useOnline`) | `e2e: NET-001` |
| SHELL-R57 | A client-side membership load failure shows a danger alert with a Retry button that reloads the page | `DashboardShell.tsx` | gap |
| SHELL-R58 | Removed (2026-12-24, the bulk prefetch cost about thirty server renders on every app open, billed against the Vercel Hobby Active CPU allowance; replaced by SHELL-R62) | | |
| SHELL-R59 | Every core page fits 375 px with no horizontal scroll | shell + pages | `e2e: UI-001` |
| SHELL-R60 | Every date and month picker takes "today" from the club's business date (`PickerTodayProvider` in the shell, fed by `useBusinessToday(businessDayStartHour)`; a picker's own `today` prop wins; outside the shell the device's date): the ring on today's cell, the Today / This week / This month presets (never past `max`), and the month or year an empty picker opens on (qa 2026-12-12) | `DashboardShell.tsx`, `PresentationFoundation/CalendarPicker.tsx` | gap |
| SHELL-R61 | A page holding unsaved work can ask before it is left inside the app (`LeaveGuardProvider` in the shell, `useLeaveGuard` on the page): the club switcher, section tabs and the command palette await it, and a click on any in-app link is held until the page answers; declining keeps the page and the club. Only one page guards at a time; with none, nothing is asked (qa 2026-12-12). | `LeaveGuard.tsx`, `DashboardShell.tsx`, `SectionTabs.tsx`, `CommandPalette.tsx` | `e2e: STOCK-011` |
| SHELL-R62 | No in-app link prefetches while it merely sits on screen, and nothing prefetches in bulk: every link (sidebar, bottom bar, tappable cards, tabs, buttons, text links) goes through `IntentLink`, which prefetches its route in full only on intent (hover, focus or touch), because each prefetch is a server render billed as Active CPU; `/dashboard` is never prefetched by the bottom bar | `PresentationFoundation/IntentLink.tsx`, `Sidebar.tsx`, `BottomNav.tsx` | `src/components/layout/sidebarPrefetch.test.ts` |
| SHELL-R63 | A chart loaded on demand whose file does not load never takes the page down: the file is asked for once more after a second, then a short note (`charts.loadFailed`) stands in the chart's place, the error is recorded (source `chart`, SHELL-R64) and the rest of the page works. Every `dynamic()` chart loads through `loadChart` (the reserve explorer and the assistant's chart included). Added 1 Jan 2027. | `src/components/charts/lazyChart.tsx` | `src/components/charts/lazyChart.test.tsx`, `e2e: STOCK-019` |
| SHELL-R64 | Errors in the admin app's browsers are recorded in `client_errors` (migrations 270, 271), the same one once per page load, without waiting and without ever throwing. Kept: `page` or `chart`, the path with ids masked (`/salaries/employees/:id`), the error's class name, Next.js's digest, our own script file names with line and column, the browser's name, major version and system, the section that failed (SHELL-R65), a fixed reason code for a browser's own fixed message (`stack_overflow`, `invalid_date` and seven more), and at most ten stack places that are not in our files: the kind (`extension`, `other_site`, `inline`, `native`), the extension's id or the site's host, and the function's name when it is a plain identifier. No place of either sort means the error had no readable stack. Never kept: the error's message, an address's path or query string, a person, a club, an amount or anything typed; both the app and the database take only values of the expected shape. At most 200 in 24 hours for the whole app, deleted after 90 days; no browser can read them. Added 1 Jan 2027; section, reason and outside places added the same day. | `src/lib/clientErrors.ts`, `src/lib/supabase/clientErrors.ts`, migrations 270, 271 | `src/lib/clientErrors.test.ts`, `src/lib/supabase/clientErrors.test.ts`, `src/lib/supabase/clientErrorsMigration.test.ts`, `src/lib/supabase/browserErrorDetailsMigration.test.ts`, `e2e: STOCK-019`, `e2e: STOCK-020` |
| SHELL-R65 | A page can keep an error in one of its sections from taking the page down: `SectionBoundary` puts a fallback in the section's place, empties the failed box if it could not be taken out of the page, records the error once with the section's name, or none for a part that has no name there (source `page`, SHELL-R64), and tries the section again when its `resetKey` changes or the page shows it anew. It covers drawing the section, putting it into the page and taking it or its skeleton out. For that the boundary has to be on the page before the section: it stays mounted, with the skeleton in `loading` and null for a section not shown, and draws its first content one step after itself (`placeholder` stands there until then, which on a page the server drew is until its scripts run). The fallback has a boundary of its own: one the page refuses too is tried once, and nothing stands in the section's place. Not covered: a skeleton being put into the page, errors in event handlers, a dialog's window that cannot be taken out (it stays on screen), and everything outside a boundary. A new section name goes into `ClientErrorSection` and the list in `record_browser_error` together. Used by Closing Stock (CLS-R72, CLS-R73) and the shell (SHELL-R67). Added 1 Jan 2027. | `src/components/layout/SectionBoundary.tsx` | `src/components/layout/SectionBoundary.test.tsx`, `e2e: STOCK-020` |
| SHELL-R66 | In the admin app and on the sign-in pages `Object.getOwnPropertyDescriptor` and `Reflect.getOwnPropertyDescriptor` stay the browser's own: an inline script in the head, before the app draws anything, puts the original behind a property that ignores later replacements; replaced earlier, it is taken from an empty frame or built from `Reflect` or `Object.getOwnPropertyDescriptors`. React calls it for every input, so an extension or antivirus that replaces it with code that never ends would otherwise stop every page with inputs (Closing Stock on 1 Jan 2027). When none of these is the browser's own the page is left as it is. A replacement is told by its source text and by whether it works, so one that hides itself and works when the page opens is kept. Other browser functions are not protected; the public pages do not have the script. Added 1 Jan 2027. | `src/lib/browserBuiltins.ts`, `src/app/layout.tsx` | `src/lib/browserBuiltins.test.ts`, `e2e: STOCK-022` |
| SHELL-R67 | The command palette and the quick-add sheet are each behind a boundary (SHELL-R65) with no name in the record: one that cannot be shown closes, leaves the page with everything typed on it, and is tried again the next time it is opened. Added 1 Jan 2027. | `DashboardShell.tsx` | `src/components/layout/DashboardShell.test.tsx`, `e2e: CMD-002` |
| SHELL-R68 | When the root layout or the shell itself fails, one screen takes the whole page's place, on the admin app, the sign-in pages and the public site: a short text in Russian, Uzbek and English together and a button that reloads the page. Every page but the public ones (`isPublicPath`) also gets a link to the dashboard, as a full load, and its error is recorded when the person is signed in (source `page`, no section, SHELL-R64); a public page says nothing of the admin app and records nothing. It uses none of the app: no providers, messages, shared components, fields or stylesheet, only the browser's own colours, light or dark as the device is. Its words are in the file, the one exception to the message files. Added 1 Jan 2027. | `src/app/global-error.tsx`, `isPublicPath` in `src/lib/publicSite.ts` | `src/app/global-error.test.tsx`, `src/lib/publicSite.test.ts`, `e2e: SYS-003`, `e2e: PUB-006` |
| SHELL-R69 | When a page, or a part of it, fails in someone's browser (an error with source `page`, SHELL-R64; not a chart that did not load), the browser also asks `POST /api/page-failures` to tell the club's owners, without waiting and without ever throwing, once per page load for a club's page (a part of it and all of it apart). It names the club this tab shows (the cookie's when the shell never came up), the page with ids masked and whether the rest of the page works. The route checks the signed-in user (401), the body (400: a UUID, one of the app's own pages, a yes or no) and the membership (403), reads the person's name, role and browser itself, and sends after the answer. Every owner of the club who linked Telegram and switched it on (SET-R37; off by default) gets one private message from the payments bot, never a group: the page's Russian name, all of it or a part, the club, who it happened to and their role, the browser, and the time in Tashkent. Never an amount, the error's text or anything typed; names are escaped. At most one message per club and page on a business date for a part of the page and one for all of it, so a small failure never hides a later big one, claimed in the database before it is sent and given back only when Telegram certainly posted it to nobody. Who it was is not stored. Without the bot's token, or before the database has it, nothing is sent and the rest works. A new page goes into `PAGE_NAMES`. Added 1 Jan 2027. | `src/lib/pageFailures.ts`, `src/lib/supabase/clientErrors.ts`, `DashboardShell.tsx` (`persistSelectedClubId`), `src/app/api/page-failures/route.ts`, `src/lib/telegram/paymentsBot/pageFailures.ts`, migration `page_failure_notices` | `src/lib/pageFailures.test.ts`, `src/lib/supabase/clientErrors.test.ts`, `src/app/api/page-failures/route.test.ts`, `src/lib/telegram/paymentsBot/pageFailures.test.ts`, `src/lib/supabase/pageFailureNoticesMigration.test.ts`, `e2e: STOCK-020`, `qa: TG-008` |

## Entry points

- `/` on the admin host and the post-login redirect open `/dashboard` (`DASHBOARD_PATH`).
- `/login?next=<path>` from the proxy; `/login?error=oauth` from `/auth/callback`.
- Recovery email link goes through `/auth/callback` to `/update-password`.
- Old bookmarks `/expense`, `/expenses`, `/balance` (to `/reports`) and `/income` (to `/daily-cash`).
- Public host paths that are not public pages redirect to `ADMIN_SITE_URL`.

## Test coverage gaps

1. SHELL-R49 auth callback: a route test for code exchange success, provider error, failed exchange and the `next` cookie.
2. SHELL-R30 redirect-only routes: an e2e that opens `/expenses` and `/income` signed in and lands on `/reports` and `/daily-cash`.
3. SHELL-R26 role fallback and SHELL-R28 access-denied card without fallback: a DashboardShell component test.
4. SHELL-R12 sign out: an e2e that signs out and checks Back does not show cached totals (the order and the failures have a unit test).
5. SHELL-R50, SHELL-R51 password reset flow: component tests for validation (8 characters, mismatch) and the cookie.
6. SHELL-R57 error state: a component test for the membership-load alert.
7. SHELL-R03, SHELL-R05 sidebar collapse and top-bar crowding: an e2e at 1280 px pressing Ctrl+B.
8. SHELL-R11, SHELL-R17, SHELL-R18 profile link, skip link and drawer closing on navigation: extend `e2e: NAV-002`.
9. SHELL-R62 prefetch policy: a network check that opening a page prefetches none of its in-app links (sidebar, bottom bar, cards, tabs) until one is hovered, focused or touched.
10. SHELL-R52, SHELL-R53 skeleton and sign-in layout: snapshot tests.
