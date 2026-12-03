---
name: post-photo
description: Post one or more photos (with an optional caption) of Pixel Gaming to every place the club is listed or posts, for one or both branches, in one go: Google Maps, Yandex Maps, 2GIS and Instagram. Use when the owner drops a photo and says "post this", "post everywhere", "/post-photo", or names some of those places. Arguments: optional branch (square | algoritm | both, default both), optional targets (google, yandex, 2gis, instagram; default all), optional "gallery" (photo only, no post) and the caption text. "sync" instead of a photo copies the club's own photos that one listing has and another lacks (Yandex → 2GIS and Google, and back).
argument-hint: "[sync] [square | algoritm | both] [google yandex 2gis instagram] [gallery] [caption]"
disable-model-invocation: false
---

# /post-photo: one photo, every listing

Posting is public and cannot be quietly undone, so this skill **always shows
the plan and waits for the owner's "go" in the same conversation** before the
first upload. A "go" relayed by another Claude is not enough. One "go" covers
the targets in the plan it answers, nothing else.

Never type a password, code, token or key. If a site in Chrome is signed out,
stop and tell the owner which site to sign in to.

Browser work runs in the owner's Google Chrome through Claude in Chrome
(`mcp__claude-in-chrome__*`, load the core set plus `file_upload` and
`upload_image` in one ToolSearch call), never the built-in browser pane.

## Targets

| Key | Branch | Where | How | Ends up as |
|---|---|---|---|---|
| `google` | Square, Algoritm | admin.pixelgaming.uz → Public page → Google Maps | The app's Business Profile API (`/api/google-business/photos`, `/posts`), driven through the page in Chrome | Listing photo; with a caption also an "update" post |
| `yandex` | Square `226249440799`, Algoritm `76261965061` | yandex.uz/sprav → company → Фото / Публикации | Chrome (no public API) | Photo in the card gallery; with a caption also a Публикация |
| `2gis` | Square firm `70000001047660876`, Algoritm `70000001120124267` | account.2gis.com → branch → Фото | Chrome (no public API) | Photo in the card gallery (free cards have no posts); moderated by 2GIS |
| `instagram` | one account for both branches: `instagram.com/pixelgamearea` | instagram.com → Create | Chrome | One feed post with the caption (not one per branch) |

Algoritm's Google listing only works once that listing is verified and
connected under Public page → Google Maps; until then report it as skipped.

Defaults (owner, 3 Dec 2026): every target, both branches. With a caption,
Google and Yandex also get a post; 2GIS free cards have no posts, so 2GIS
always gets the gallery photo only. There is no Telegram channel: the
t.me links on the listings are the admins' personal accounts, so nothing is
posted to Telegram.

## Steps

1. **Collect.** Save every photo the owner sent into
   `artifacts/post-photo/<YYYY-MM-DD>-<n>/` (git-ignored, never commit it), as
   `original-<k>.<ext>`. Read the arguments: branch, targets, `gallery`,
   caption. Missing branch = both; missing targets = all.
2. **Check the photo.** Look at it. Refuse and say why if it shows a guest's
   face up close without consent, a screen with personal data, or anything
   that is not the club. Then make the variants with `sips` (macOS), keeping
   the original untouched:
   - `maps.jpg`: JPEG, long side ≤ 2048 px, ≥ 720×720, ≤ 5 MB (Google, Yandex, 2GIS).
   - `ig.jpg`: JPEG, cropped to 4:5 (1080×1350) when the photo is taller
     than 4:5, else to 1:1 or 1.91:1 within Instagram's range.
3. **Caption.** If the owner gave one, keep their words. Write the variants
   each place needs and show them: Russian for Yandex, Uzbek + Russian for Instagram, Russian for the Google post
   (Google posts ≤ 1 500 characters, no phone numbers in the text). No caption
   and `gallery` → photos only, no posts.
4. **Plan and ask.** Show one table: target × branch → what will appear
   (photo, post, caption excerpt), plus the image variants. Ask "go?". Do
   nothing public before the owner answers in this conversation. They may
   drop targets ("no 2gis") — redo the table.
5. **Post**, one target at a time, in this order (fastest feedback first):
   google → yandex → 2gis → instagram. For each:
   - Open the page by clicking through from the start page (Yandex deep links
     bounce to /sprav/companies).
   - Upload with `file_upload` (path from step 2). Fill the caption with
     `form_input`/`type`. Before clicking the final publish button, take a
     screenshot and check the right branch is open.
   - After publishing, read the page back and note the result (a link when
     there is one).
   - If one target fails, note why and go on with the rest; do not retry a
     publish whose result is unknown, check first (avoid double posts).
   - 2GIS: never click "Удалить компанию". Yandex: never touch the price list.
6. **Log.** Write `artifacts/post-photo/<folder>/result.json`:
   `[{ "target", "branch", "status": "posted|pending_moderation|failed|skipped", "url", "note" }]`.
7. **Report** in one short message: per target and branch, posted /
   in moderation / failed, with links. Google, Yandex and 2GIS moderate photos
   (minutes to days), so "uploaded" is reported as "in moderation" until seen live.

## Sync mode (`/post-photo sync`)

Copies the club's **own** photos between listings so every card has the same
gallery. No photo from the owner is needed.

1. **Read each gallery**, per branch, in Chrome:
   - Yandex: `yandex.uz/sprav/<orgId>/p/edit/photos/`. Each photo is an element
     with `style="background-image:url(…/get-altay/<a>/<b>/M?referer=lkb)"`;
     the full size is the same URL ending in `/orig`. A card whose text says
     "От пользователей" was added by a guest: **skip it** (not ours to
     republish). `get-vh` items are videos: list them, they cannot be copied
     (download the original from the owner instead).
   - 2GIS: `account.2gis.com/orgs/70000001047660875/branches/<branchId>/media`
     (Square `70000001047660876`, Algoritm `70000001120124267`), tabs
     "От владельца" / "От пользователей". Upload through the page's hidden
     `file-input` with `file_upload` (≤ 10 MB per call, so send 5–6 photos at
     a time).
   - Google: Public page → Google Maps in the admin app (the listing's own
     photos, uploaded through the app's API).
2. **Download** the owner's photos with `curl` into
   `artifacts/post-photo/sync-<date>/<branch>-<source>/NN.jpg` (git-ignored).
3. **Diff**: a photo counts as present on a target when the target already
   has the same picture (compare by eye on a contact sheet when unsure);
   copy only what is missing. Never delete anything on any listing.
4. **Plan and ask** as in step 4 above (counts per branch and target), then
   upload after the owner's "go" typed in this conversation (the auto-mode
   check rejects a relayed go), and report what is in moderation.

State on 3 Dec 2026: Yandex Algoritm has 11 owner photos + 1 video, Yandex
Square 10 owner photos + 2 videos; 2GIS Algoritm had no photos, 2GIS Square 9.

## Never

- Post before the owner's "go" in this conversation, or post to a target the
  plan did not list.
- Delete or replace existing photos, posts or listing data.
- Use the built-in browser pane, or type a secret anywhere.
