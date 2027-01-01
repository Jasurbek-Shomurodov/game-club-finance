import { SELECTED_CLUB_COOKIE } from '@/lib/supabase/memberships';

/**
 * Asks the server to tell the club's owners that a page failed in this browser
 * (SHELL-R69). It runs outside React, when the page or the shell itself may be
 * gone, so the shell leaves the club it shows here.
 */

/** The club this tab shows; null while the shell was not on the page. */
let openClub: string | null = null;

/** The shell showed this club, "" for none. */
export function rememberOpenClub(clubId: string): void {
  openClub = clubId;
}

/** The club this tab shows, or, when the shell never came up, the one it would have opened with. */
function openClubId(): string {
  // The cookie is every tab's: it names the club chosen last, perhaps in another one.
  return openClub ?? decodeURIComponent(new RegExp(`(?:^|; )${SELECTED_CLUB_COOKIE}=([^;]*)`).exec(document.cookie)?.[1] ?? '');
}

/** What this page load has asked for. */
const told = new Set<string>();

/**
 * `page` is the path with ids masked, as in the error's record; `part`: the
 * rest of the page works. Once per page load for a club's page, a part of it and
 * all of it apart. Nobody waits
 * for it, and it never throws.
 */
export function announcePageFailure(page: string, part: boolean): void {
  // A page that fails as it opens reports it before the shell around it has said which club it shows.
  setTimeout(() => {
    try {
      const clubId = openClubId();
      const key = `${clubId} ${page} ${part}`;
      if (!clubId || told.has(key)) return;
      told.add(key);
      void fetch('/api/page-failures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clubId, page, part }),
        // The person reloads a page that failed.
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Telling the owners is never worth a second error.
    }
  });
}
