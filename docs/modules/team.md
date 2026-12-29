# Team: requirements

| | |
|---|---|
| Routes | `/team`. No query parameters. |
| Area and nav | Manage. Sidebar item "Team" (owners only) with the pending-requests count badge; tab row Team, Edit history (`SECTION_TABS.team`: `/team`, `/history`). Also in the command palette for owners. |
| Who | Owners of the selected club only: `team` is an `ownerOnly` feature in `src/lib/permissions.ts`, so `canAccessPath` blocks other roles and the page itself shows "access denied" to them. |
| Code | `src/app/(dashboard)/team/` (`TeamPageClient.tsx`, `useTeamMembers.ts`, `MemberAccessPanel.tsx`, `PendingRequestCard.tsx`, `AddAccessControls.tsx`, `TeamSkeleton.tsx`), `src/app/api/team/reject/route.ts`, `src/lib/team.ts`, `src/lib/permissions.ts`, `src/components/layout/usePendingTeamCount.ts`, `src/lib/activityNotices.ts`; `src/lib/repositories/team.ts` (`fetchTeamRows`, `fetchPendingAccessCount`: the page's rows and the badge's count) |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Who can open this club's admin, with which role and which pages, and who is
waiting to be let in.

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R01 | Header: title "Team", the Team / Edit history tabs, and one action "Invite". | `TeamPageClient.tsx` | `e2e: NAV-001` (tabs) |
| TEAM-R02 | Pending requests section (only when there are any): a heading "Pending approval" with the request count and, when there are two or more, a "Reject all" button (TEAM-R34); then one warning-toned card per request with avatar, name, email, "requested at" date-time, a role select (default viewer) with an Approve button, and a Reject button. | `PendingRequestCard.tsx`, `AddAccessControls.tsx` | gap |
| TEAM-R03 | Members card: heading "Members" with the count of this club's members, role filter chips, a search box, then a table (cards on phones) with Member (avatar, name, "You" badge for the signed-in user, email when it differs from the name), Role badge, Page access, and a Manage button. | `TeamPageClient.tsx` | gap |
| TEAM-R04 | Members are ordered by `membersOfClub`: highest role in this club first, then most pages, then name. | `src/lib/team.ts` | `src/lib/team.test.ts` |
| TEAM-R05 | Page access cell: a progress bar and "n of total pages" (or "Everything" for owners), and up to three page names plus "+n more"; the full list is the cell's tooltip. Total counts only grantable (non-owner-only, non-retired) features of `TEAM_FEATURES`. Hidden before the `feature_access` column exists. | `TeamPageClient.tsx` (`pageAccessFor`, `renderPageAccess`) | gap |
| TEAM-R06 | Manage expands a panel under the row (one member at a time): role select, a page-access checkbox per feature in `TEAM_FEATURES` (`FEATURE_DEFINITIONS` without retired ones: `reserve_deposit` since 2026-12-01) with its description, and Remove access. Owner-only features (Team) show a lock and are never checkable for non-owners; an owner's checkboxes are all checked and disabled. A close button collapses it. | `MemberAccessPanel.tsx` | gap |
| TEAM-R07 | "From your other clubs" card (when any): teammates from the owner's other clubs who are not in this club, with their club badges and a role select plus "Add to club" button. | `TeamPageClient.tsx` | gap |
| TEAM-R08 | Invite opens a modal with help text and this site's `/login` link in a read-only field with a Copy button (toast on success or failure). | `TeamPageClient.tsx` | gap |

### Figures and formulas

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R09 | A pending request is a profile with no club membership anywhere and no `access_rejected_at` (`isPendingRequest`); before migration 072 every member-less profile is pending. | `src/lib/team.ts` | `src/lib/team.test.ts` |
| TEAM-R10 | The member list is built by `buildTeamMembers(profiles, memberships, managedClubs)` from every readable membership, so a teammate from a club the caller does not own is never shown as a request; only active clubs the caller owns are managed. | `src/lib/team.ts`, `useTeamMembers.ts` | `src/lib/team.test.ts` |
| TEAM-R11 | Role chip counts are this club's members per role; chips with zero members are not shown; "All" shows the total. | `TeamPageClient.tsx` (`roleCounts`) | gap |

### Period, filters and search

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R12 | Role chips filter the Members table to one role. Search matches name or email, case-insensitive in the app locale, and filters both the Members table and the other-clubs list. Neither is in the URL. | `TeamPageClient.tsx` | gap |
| TEAM-R13 | When the filters match no member, a compact empty state offers "Clear search", which resets both search and role filter. | `TeamPageClient.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R14 | Approve and Add to club insert a `club_memberships` row (`club_id` = selected club, chosen role) directly through Supabase under RLS; refused when the selected club is not one the caller owns ("select club first"). Granting owner asks for confirmation first. | `TeamPageClient.tsx` (`addClubAccess`), `useTeamMembers.ts` (`addAccess`) | `qa: AUTH-006` |
| TEAM-R15 | Changing a member's role updates their membership in this club; promoting to or demoting from owner asks for confirmation. `roleChangeBlock` refuses self-demotion, changing a club's last owner, and clubs the caller does not own, with a translated reason. | `TeamPageClient.tsx`, `src/lib/team.ts` | `src/lib/team.test.ts` |
| TEAM-R16 | Page access toggles save immediately (`updateFeatureAccessSelection` → `club_memberships.feature_access`), optimistically; a failure puts the previous value back and shows an error toast. Owners, owner-only features and retired features cannot be toggled. | `TeamPageClient.tsx`, `useTeamMembers.ts` (`updateFeatureAccess`), `src/lib/permissions.ts` | `src/lib/permissions.test.ts` |
| TEAM-R17 | Remove access deletes this club's membership after a confirmation; `removalBlock` refuses removing yourself, the last owner, or a member of a club you do not own. | `TeamPageClient.tsx`, `useTeamMembers.ts` (`removeAccess`), `src/lib/team.ts` | `src/lib/team.test.ts` |
| TEAM-R18 | Every membership write checks that a row actually changed (`.select()` returned rows); RLS silently skipping a row is an error, not success. | `useTeamMembers.ts` | gap |
| TEAM-R19 | Reject asks for confirmation, then `POST /api/team/reject { userId }`: the route validates with `auth.getUser()`, refuses the caller themself, calls `reject_access_request` (locks the profile, re-checks memberships, marks it rejected; legacy path before 074), then deletes the sign-up with the service client; a sign-up with history is kept hidden. Responses: 409 already has access, 404 not pending, 403 not an owner. | `useTeamMembers.ts` (`reject`), `src/app/api/team/reject/route.ts` | `src/app/api/team/reject/route.test.ts` |
| TEAM-R34 | Reject all asks for confirmation (danger tone, names the count, says it cannot be undone), then rejects every listed request one by one through the same `POST /api/team/reject` as TEAM-R19 (`rejectMany`), so each gets the owner check and row lock; the list reloads once. Toasts: "n requests rejected", and an error toast with the count that failed (or "has access" when some were skipped for that). While it runs, every other approve/reject button is disabled. | `TeamPageClient.tsx` (`rejectAllPending`), `useTeamMembers.ts` (`rejectMany`) | gap |
| TEAM-R20 | Messages after each write: "access added", "saved", "removed", "rejected", "page access saved"; "has access" and generic errors as error toasts; a request someone else already closed just refreshes the list. | `TeamPageClient.tsx` | gap |
| TEAM-R21 | While one write runs, the controls for that person are disabled (`savingId`); a reject in progress disables other approve/reject buttons. | `TeamPageClient.tsx`, `PendingRequestCard.tsx` | gap |

### Telegram and other side effects

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R22 | Add, role change, page access change and removal call `announceActivity(clubId)`, which asks `/api/activity` to send the club's pending activity notices (migration 183), coalesced per club within a second. Reject does not. | `useTeamMembers.ts`, `src/lib/activityNotices.ts` | `src/lib/activityNotices.test.ts` |
| TEAM-R23 | Add, removal and reject fire `notifyTeamChanged()`, which makes the sidebar badge recount. | `useTeamMembers.ts`, `src/lib/team.ts` | gap |
| TEAM-R35 | Removing access, taking the AI assistant away or changing the role ends the person's connected AI apps when no club gives them the assistant any more (MCP-R28). The database does it with the membership's change; the page does nothing for it and does not show it, and it never makes the change fail (MCP-R29). | `migrations/254_end_agent_access_with_membership.sql` | `src/lib/supabase/endAgentAccessMigration.test.ts` |

### Pending count badge

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R24 | Owners see the number of open requests as a badge on the Team sidebar item and on the mobile menu button; non-owners never load it. | `src/components/layout/DashboardShell.tsx`, `Sidebar.tsx`, `usePendingTeamCount.ts` | `qa: AUTH-006` |
| TEAM-R25 | The count comes from the `count_pending_access_requests` RPC (migration 149), falling back to reading profiles and memberships and `countPendingRequests`. It recounts on club change, on the team-changed event, and on window focus at most once a minute. | `usePendingTeamCount.ts`, `src/lib/team.ts` | `src/lib/team.test.ts` (counting rule) |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R26 | The page has no figure links; the "Edit history" tab opens `/history`. Rows expand in place rather than opening another page. | `TeamPageClient.tsx` | `e2e: NAV-001` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R27 | A non-owner who reaches `/team` sees the header and an "access denied" card, no data load. | `TeamPageClient.tsx` | gap |
| TEAM-R28 | The page manages only the club chosen in the club switcher; RLS (migration 074) limits reads to the caller's profile, people sharing a club, and open requests, and writes to clubs the caller owns. | `useTeamMembers.ts`, migration 074 | `qa: AUTH-006` |
| TEAM-R29 | Role names are translated (`team.roles.*`) in every locale. | `src/messages/*.json` | `qa: SAL-006` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| TEAM-R30 | Route loading, club switching and data loading show `TeamSkeleton` (table header and member rows). | `TeamSkeleton.tsx`, `loading.tsx` | gap |
| TEAM-R31 | A failed load shows a retry alert; the "no members" empty state is then not shown. With no members and no error: empty state "no members". | `TeamPageClient.tsx` | gap |
| TEAM-R32 | Before `feature_access` (old databases) the page access column and panel section are hidden and members keep role defaults; before `access_rejected_at` the loader retries without it. | `useTeamMembers.ts` | gap |
| TEAM-R33 | Request times use `formatDateTime` in the app language. | `PendingRequestCard.tsx` | gap |

## Links into this page

- Sidebar "Team" item (owners) and its pending badge; command palette (`can('/team')`).
- `/history` tab row returns here.
- Edit history rows about memberships open `/team` (`src/lib/entryHistory.ts`).
- Salaries "View only" note tells non-editors to ask an owner to grant salary editing on Team (text only, no link).

## Test coverage gaps

1. TEAM-R14, TEAM-R19, TEAM-R24: approving and rejecting a request has no browser test. Add an e2e that signs up a fresh account, sees the badge count 1 as owner, approves it as viewer in this club (badge drops, member appears only in this club), and another that rejects one.
2. TEAM-R16, TEAM-R18: page-access toggles. Add an e2e that grants an admin `salaries`, reloads, and checks the admin can then record a salary payment; and a failure case that reverts the checkbox.
3. TEAM-R15, TEAM-R17: guard rails in the UI (self-demotion, last owner, self-removal disabled). Add an e2e on the owner's own row checking the role select and Remove are disabled with the reason.
4. TEAM-R27: non-owner access denied. Extend `e2e: AUTH-003` to open `/team` as viewer and admin.
5. TEAM-R12, TEAM-R13, TEAM-R11: search and role chips. Add a component test of `TeamPageClient` with seeded members.
6. TEAM-R23, TEAM-R25: badge recount after a change. Add a hook test for `usePendingTeamCount` firing on `TEAM_CHANGED_EVENT` and throttling focus.
7. TEAM-R30, TEAM-R31, TEAM-R32: skeleton, error and legacy-column states. Add component tests.
8. TEAM-R08: invite link copy. Add a component test that the field holds `<origin>/login`.
