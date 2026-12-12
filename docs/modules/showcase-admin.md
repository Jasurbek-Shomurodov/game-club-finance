# Public page admin (showcase): requirements

| | |
|---|---|
| Routes | `/showcase` (page settings, zones, offers, games), `/showcase/games` (game library), `/showcase/google` (Google Maps; reads `?google=<outcome>` once after the Google sign-in), `/showcase/brand` (owner's brand page) |
| Area and nav | Manage; sidebar item "Public page"; tab row `showcase` in `SECTION_TABS` (Page, Games, Google Maps, Brand page owner-only) |
| Who | Owners, and members an owner granted the `showcase` feature. Brand page: owners only. Google connect, reconnect, disconnect, choose listing, listing edits and the auto-reply switch: owners only. Posts, photos and videos: anyone with `showcase` |
| Code | `src/app/(dashboard)/showcase/*` (`ShowcasePage`, `ShowcaseSettingsFormCard`, `ShowcasePreview`, `ZoneEditor`, `OfferEditor`, `GameEditor`, `LocalizedTextField`, `ShowcaseImageField`, `GalleryField`, `BrandSettingsCard`, `ShowcaseSkeletons`, `games/*`, `google/*`, `brand/*`); `src/app/api/showcase/{refresh,price-card,price-feed}`; `src/app/api/google-business/*`; `src/app/api/cron/google-review-replies`; `src/lib/{showcase,showcaseGameLibrary,showcaseRefresh,indexNow}.ts`; `src/lib/supabase/{showcase,publicShowcase}.ts`; `src/lib/googleBusiness/*` |
| Verified against | Commit `4ed28ef`, `2026-11-30` |

## Purpose

Lets the owner edit what the public club page (`/club/<slug>`) and brand page
(`/brand/<slug>`) show, pick the club's games, and manage the club's Google
Maps listing (posts, photos, videos, listing info, review auto-replies).

## Requirements

### Layout and sections

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHOW-R01 | Every tab shows the page title and the showcase tab row; tabs follow access (`sectionTabs`), Brand page only for owners and placed after Google Maps | `ShowcaseTabs.tsx`, `navigation.ts` | `e2e: SET-006`, `src/lib/navigation.test.ts` |
| SHOW-R02 | `/showcase` shows, in order: Page settings card (with Published / Draft badge), then, once settings were saved, Zones, Offers and Games cards. Before the first save an info alert says to save settings first | `ShowcasePage.tsx` | gap |
| SHOW-R03 | Header action "Open public page" (new tab, `/club/<slug>`) shows only when the page is published | `ShowcasePage.tsx` | gap |
| SHOW-R04 | Page settings form (`ShowcaseSettingsFormCard`), in sections: Texts (localized headline 80, tagline 240, branch name 40); Location (localized address 160 and landmark 120, Yandex Maps link, Google Maps link, opening hours); Contacts (phone formatted with `formatPhone`, Telegram, Instagram, YouTube, email); Photos (hero image, gallery); What the club offers (amenities checkboxes, `SHOWCASE_AMENITIES`); Page address and publishing (slug required with the `/club/<slug>` hint, brand order, Publish checkbox). There is one address, per language: its first filled language is saved as the plain `address` column (`buildShowcaseSettingsPayload`), and a page saved with only the plain address opens it under Russian | `ShowcaseSettingsFormCard.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| SHOW-R52 | Page settings have one RU / UZ / EN switch (in the save bar) for every translated text; each language shows how many started texts lack it, and a field empty in the chosen language only shows a "No XX text" badge and the filled language's text as its placeholder. Zone and offer editors keep a switch per field | `ShowcaseSettingsFormCard.tsx`, `LocalizedTextField.tsx`, `lib/showcase.ts` (`settingsTranslationGaps`, `missingLanguages`) | `src/lib/showcase.test.ts` |
| SHOW-R53 | Beside the form, a checklist lists what the page lacks, in form order (`showcaseSettingsGaps`: translations, hero photo or a stock-site hero picture, address, Google Maps link, Yandex Maps link, phone, gallery), or "Everything is filled in"; tapping an item jumps to its field (translations switch to the language with most gaps). A hero picture from a stock photo site (`isStockImageUrl`) also shows a warning under the field | `ShowcaseSettingsFormCard.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| SHOW-R54 | A live preview of the top of the public page in the chosen language (hero photo, branch, headline or club name, tagline, address and landmark, hours, phone; empty languages fall back like `pickLocalized`); on a phone it comes before the form | `ShowcasePreview.tsx` | gap |
| SHOW-R55 | A sticky save bar holds the language switch and Save; it says "Unsaved changes" with Undo changes while the form differs from the saved page (`sameShowcaseSettings`), "All changes saved" otherwise, and Save is disabled while nothing changed (always enabled before the first save) | `ShowcaseSettingsFormCard.tsx` | `e2e: SET-008` |
| SHOW-R05 | Zones list: photo or icon, name, PC or console count badge, hourly price `formatCurrency` + currency, spec line (PC: GPU, CPU, RAM, monitor; PlayStation: console, controllers, TV); empty state when none; each row opens the zone editor | `ShowcasePage.tsx` | `e2e: SET-007` |
| SHOW-R06 | Zones header has "Add PlayStation" (opens prefilled: PS5, 2 controllers, preset picture) and "Add zone" (PC) | `ShowcasePage.tsx`, `lib/showcase.ts` | `e2e: SET-007` |
| SHOW-R07 | Zone editor: kind PC / PlayStation; localized name (60); count; price per hour (`CurrencyInput`, whole UZS); sort order; localized description (240); PlayStation: console PS3/PS4/PS5 only and controllers; PC: CPU, GPU, RAM and mouse, keyboard, headset, chair; monitor or TV model, size (inches), refresh (Hz); photo. Switching model changes the preset name and picture only when they are still the preset (the club's own name and photo are never replaced) | `ZoneEditor.tsx`, `lib/showcase.ts` (`applyPlaystationModel`, `switchZoneKind`) | `e2e: SET-007`, `src/lib/showcase.test.ts` |
| SHOW-R08 | Offers list: badge or icon, title, Hidden badge when inactive, price, time window and description; "Add offer" button; a warning replaces the card when the offers migration is missing | `ShowcasePage.tsx` | gap |
| SHOW-R09 | Offer editor: localized title and description, badge, time window, price (`CurrencyInput`), sort order, Active checkbox | `OfferEditor.tsx` | gap |
| SHOW-R10 | Games card: cover grid with title and genre; tapping opens the game editor (title, genre, cover, sort order); "Add game" links to `/showcase/games` | `ShowcasePage.tsx`, `GameEditor.tsx` | gap |
| SHOW-R11 | Game library (`/showcase/games`): every game of every club this person can edit, merged by title (`buildGameLibrary`), with search, genre chips (when more than one genre), "N of M selected", Select shown / Clear shown, and a "N clubs" count per game | `games/GameLibraryPage.tsx`, `lib/showcaseGameLibrary.ts` | `src/lib/showcaseGameLibrary.test.ts` |
| SHOW-R12 | Library selection starts as the club's current games; changed tiles show "Will add" / "Will remove"; a sticky bar with the pending counts offers Reset and Save | `GameLibraryPage.tsx` | `src/lib/showcaseGameLibrary.test.ts` |
| SHOW-R13 | Library "New game" modal: title (required), genre, cover; a title already in the library is refused (`libraryDuplicate`) | `games/NewGameModal.tsx` | gap |
| SHOW-R14 | Brand page (`/showcase/brand`, owner only): brand name (required, 60), slug (`/brand/<slug>`), localized tagline, hero image, Telegram channel and group, Instagram, YouTube, email, Publish brand; Published/Draft badge and "Open brand page" link when published. The brand belongs to the owner account, not the club | `brand/BrandPage.tsx`, `BrandSettingsCard.tsx` | `e2e: SET-006`, `e2e: AUTH-004` |
| SHOW-R15 | Google Maps page states, in order: outcome alert from `?google=` (connected = success, denied/failed/forbidden/not_configured/no_refresh_token = warning; the parameter is then removed from the address); not configured info; Connect empty state (button for owners, "only the owner" text for others); connection card | `google/GoogleBusinessPage.tsx` | `src/app/api/google-business/route.test.ts` |
| SHOW-R16 | Connection card: Google account, listing title, connected-at (`formatDateTime` in the app language); badge Ready / No listing; owners get Disconnect. Without a chosen listing: the Google error (quota, reconnect with a Reconnect button, forbidden), "no listings", an owner listing picker with Save, or an owner-only note | `GoogleBusinessPage.tsx` | `src/app/api/google-business/route.test.ts` |
| SHOW-R17 | With a chosen listing the page adds: Listing info card, Post composer, Photo card, Video card, Review replies card, Recent posts list | `GoogleBusinessPage.tsx` | gap |
| SHOW-R18 | Listing info card: description (max `DESCRIPTION_MAX`, counter; a textarea that grows with its text; line breaks are kept and sent to Google, `normalizeListingDescription` only tidies line-end spaces and runs of empty lines), phone (`formatPhone` while typing, `normalizeListingPhone` on blur and on save: always `+998 90 917 66 99`; a listing whose Google phone is in another format sends the formatted one with the next save), website, opening hours per weekday (Open, 24 hours, times, copy to all); split-hours warning; read-only fieldset with an info note for non-owners; only changed fields are sent (`changedListingFields`) | `google/GoogleListingCard.tsx`, `lib/googleBusiness/listing.ts` | `src/lib/googleBusiness/listing.test.ts` |
| SHOW-R19 | Post composer: kind update / event / offer; title (`TITLE_MAX` 58) and start/end `DatePicker` (min = club business today) for event and offer; summary (`SUMMARY_MAX` 1500, required for update); photo; offer coupon (58) and terms; button type (`CTA_TYPES`; offers only None or Learn more) with an https URL unless None or Call; language uz/ru/en defaulting to the app language | `google/GooglePostComposer.tsx`, `lib/googleBusiness/posts.ts` | `src/lib/googleBusiness/posts.test.ts` |
| SHOW-R20 | Photo card: upload, category (`PHOTO_CATEGORIES`, default Interior), Add photo (disabled until uploaded) | `google/GooglePhotoCard.tsx` | `src/app/api/google-business/route.test.ts` |
| SHOW-R21 | Video card: mp4 or mov only, at most 50 MB, 30 s, short side 720 px (`videoFileError`), uploaded to the public bucket first, then Add video | `google/GoogleVideoCard.tsx`, `lib/googleBusiness/posts.ts` | `src/lib/googleBusiness/posts.test.ts` |
| SHOW-R22 | Review replies card: auto-reply checkbox (owners; others see On/Off text) and the latest 20 replies (reviewer, stars, review text or "no text", reply) | `google/GoogleReviewRepliesCard.tsx`, `api/google-business/reviews` | gap |
| SHOW-R23 | Recent posts: kind badge, Pending badge when not LIVE, created time, title, summary (3 lines), photo, and a "View on Google" icon link when Google gives one | `GoogleBusinessPage.tsx` | gap |

### Actions and forms

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHOW-R24 | Save page settings validates (`validateShowcaseSettings`: slug pattern, sort order, Yandex/Google Maps links, Telegram, Instagram, YouTube, email, image links) and upserts `club_showcases` on `club_id`; a duplicate slug shows `error_slug_taken`; Save is disabled while an image uploads | `ShowcasePage.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| SHOW-R25 | Saving a zone, offer or game does not wipe unsaved page-settings edits (form resets only when the saved showcase row changes or the club changes) | `ShowcasePage.tsx` | `e2e: SET-008` |
| SHOW-R26 | Zone, offer and game editors validate (`validateShowcasePcZone`: name, count 1 to 1000, console model, controllers 1 to 20, monitor 10 to 100 inches, 30 to 1000 Hz, image, sort order; `validateShowcaseOffer`; `validateShowcaseGame`: title) and insert or update with `club_id` filter; zero affected rows counts as a failure | `ShowcasePage.tsx`, `lib/showcase.ts` | `src/lib/showcase.test.ts` |
| SHOW-R27 | Deleting a zone, offer or game asks a danger confirm first | `ShowcasePage.tsx` | gap |
| SHOW-R28 | Saving a library selection that removes games asks a danger confirm with the count; adds are inserted, removals deleted for the selected club only; a toast reports added and removed | `GameLibraryPage.tsx` | gap |
| SHOW-R29 | Image uploads go to the club's folder of the public bucket (`uploadShowcaseImage`): JPEG/PNG/WebP/AVIF/GIF (gallery without GIF), max 5 MB; a link can be pasted instead; gallery holds up to 12 photos and keeps the ones that uploaded when a later one fails | `ShowcaseImageField.tsx`, `GalleryField.tsx`, `lib/showcase.ts` | gap |
| SHOW-R30 | Brand save validates (`validateShowcaseBrand`: name, slug, contact links) and upserts `showcase_brands` on `owner_id`; duplicate slug shows `error_slug_taken` | `BrandSettingsCard.tsx` | `src/lib/supabase/brandOwnershipMigration.test.ts` |
| SHOW-R31 | Every successful save or delete on any showcase tab (settings, zone, offer, game, library, brand) calls `refreshPublicShowcase()`: `POST /api/showcase/refresh` (signed in and able to edit some public page: an owner of a club or a member granted `showcase` per `current_user_can_access_club_feature`; anyone else 403, a failed check 500, and nothing is cleared or pinged, qa 2026-12-12) clears the public page cache tag and pings IndexNow with every public URL after the response; failures are ignored | `lib/showcaseRefresh.ts`, `api/showcase/refresh/route.ts` | `src/app/api/showcase/refresh/route.test.ts`, `src/lib/showcaseRefresh.test.ts` |
| SHOW-R32 | Connect (owner): `GET /api/google-business/connect?clubId=` sets an httpOnly state nonce cookie (10 min) and redirects to Google consent; the callback verifies state, saves the encrypted refresh token, auto-selects a sole listing, keeps the old listing on a same-account reconnect during an outage, revokes the old account's token when another account connects, and returns to `/showcase/google?google=<outcome>` | `api/google-business/connect`, `callback` | `src/app/api/google-business/route.test.ts`, `src/lib/googleBusiness/oauth.test.ts` |
| SHOW-R33 | Disconnect (owner) asks a danger confirm, then revokes the token at Google (best effort) and deletes the connection row | `GoogleBusinessPage.tsx`, `api/google-business/route.ts` | `src/app/api/google-business/route.test.ts` |
| SHOW-R34 | Choose listing (owner): `PATCH /api/google-business` accepts only a listing of the connected account | `api/google-business/route.ts` | `src/app/api/google-business/route.test.ts` |
| SHOW-R35 | Publish post: client validates, then `POST /api/google-business/posts` validates again and creates the post on the chosen listing; on success the form clears (keeping the language), a toast shows and Recent posts reloads. There is no confirmation dialog before publishing: pressing Publish posts live to Google Maps at once. Agents must get the user's explicit yes before pressing it | `GooglePostComposer.tsx`, `api/google-business/posts` | `src/app/api/google-business/route.test.ts` |
| SHOW-R36 | Photo and video: `POST /api/google-business/photos` / `videos` require a public https URL (and a known photo category); Google downloads the file. No confirmation dialog | `api/google-business/{photos,videos}` | `src/app/api/google-business/route.test.ts` |
| SHOW-R37 | Listing save: `PATCH /api/google-business/listing` (owner only) sends only changed fields, keeps the listing's other phone numbers, and returns the fresh listing | `api/google-business/listing` | `src/lib/googleBusiness/listing.test.ts` |
| SHOW-R38 | Auto reply switch: `PATCH /api/google-business/reviews` (owner only). The cron `GET /api/cron/google-review-replies` (07:50 Tashkent, `CRON_SECRET` required) replies with AI to new reviews of every connected listing with auto reply on, then sends each club's Telegram group the review digest image (inside the album of the day's scheduled report when that report is still to go: it is sent with that report, held with it until the day is closed, and never rides a catch-up report) | `api/google-business/reviews`, `api/cron/google-review-replies` | `src/app/api/cron/google-review-replies/route.test.ts`, `src/lib/googleBusiness/reviewReplies.test.ts`, `src/lib/googleBusiness/reviewDigest.test.ts` |
| SHOW-R39 | Google errors map to translated messages (`errorMessageKey`): quota, reconnect, forbidden, invalid, not configured, not connected, no listing, validation codes, generic | `google/googleBusinessApi.ts` | gap |

### Links (what each tap opens)

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHOW-R40 | Zone row, offer row, game tile open their editor modal; "Add game" opens `/showcase/games`; "Open public page" and "Open brand page" open the public page in a new tab; "View on Google" opens the post's Google search link | `ShowcasePage.tsx`, `BrandSettingsCard.tsx`, `GoogleBusinessPage.tsx` | gap |
| SHOW-R41 | `GET /api/showcase/price-card/<slug>/<itemId>.png?v=` is public: draws a price card PNG of a published page item (immutable cache), redirects a stale version, 404 for unknown/unpublished, 503 uncached on failure. Used by the Yandex price list | `api/showcase/price-card/[slug]/[itemId]/route.ts` | `src/app/api/showcase/price-card/[slug]/[itemId]/route.test.ts` |
| SHOW-R51 | `GET /api/showcase/price-feed/<slug>.yml` (`.yml` optional) is public: the published page's price list (the Yandex items, price cards as pictures, hardware descriptions) as standard YML (`yml_catalog date`, shop name/company/url, UZS currency, available offers with url), `application/xml; charset=utf-8`, cached 5 min / 1 h at the edge; 404 for unknown/unpublished, 503 uncached on a failed read. Read by 2GIS from a link | `api/showcase/price-feed/[slug]/route.ts`, `lib/yandexMaps/priceFeed.ts` | `src/app/api/showcase/price-feed/[slug]/route.test.ts`, `src/lib/yandexMaps/priceFeed.test.ts`, `e2e: PUB-003` |

### Permissions and club scoping

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHOW-R42 | Without the `showcase` feature, `/showcase`, `/showcase/games` and `/showcase/google` show an "owner only" empty state (the shell normally redirects first) | `ShowcasePage.tsx`, `GameLibraryPage.tsx`, `GoogleBusinessPage.tsx`, `permissions.ts` | `src/lib/permissions.test.ts` |
| SHOW-R43 | `/showcase/brand` shows "only an owner can edit" for non-owners even with `showcase` granted | `brand/BrandPage.tsx` | `e2e: SET-006` |
| SHOW-R44 | All showcase reads and writes filter by the selected `club_id` (brand by `owner_id`); RLS decides; an open editor closes and library filters reset on club change | `ShowcasePage.tsx`, `GameLibraryPage.tsx`, `lib/supabase/showcase.ts` | `src/lib/supabase/showcaseMigration.test.ts` |
| SHOW-R45 | Google routes check access on the server (`authorizeClub`: `current_user_can_access_club_feature(showcase)` or `current_user_club_role = owner`); the refresh token is stored encrypted and never returned to the browser | `lib/googleBusiness/server.ts`, `api/google-business/*` | `src/app/api/google-business/route.test.ts` |

### States (loading, empty, error) and formatting

| ID | Requirement | Code | Covered by |
|---|---|---|---|
| SHOW-R46 | Each route has its own skeleton: `ShowcaseSkeleton`, `GameLibrarySkeleton`, `GoogleBusinessSkeleton`, `BrandSkeleton` (route `loading.tsx` and in-page) | `ShowcaseSkeletons.tsx`, `*/loading.tsx` | `src/app/(dashboard)/loadingSkeletons.test.tsx` |
| SHOW-R47 | Load failures show `LoadErrorAlert` with Retry; a missing showcase or brand migration shows a warning instead of the form | `ShowcasePage.tsx`, `BrandSettingsCard.tsx` | gap |
| SHOW-R48 | Empty states: no zones, no offers, no games, empty library (with New game), no library matches, no recent posts, no review replies | all tabs | gap |
| SHOW-R49 | Money (hourly price, offer price) uses `formatCurrency` with the currency label; inputs use `CurrencyInput` | `ShowcasePage.tsx`, `ZoneEditor.tsx`, `OfferEditor.tsx` | gap |
| SHOW-R50 | Successful saves show toasts (saved, deleted, library counts, listing saved, published, photo added, video added, location saved, disconnected) | all tabs | gap |

## Links into this page

- Sidebar "Public page" and the command palette (`/showcase`, `/showcase/games`, `/showcase/google`, `/showcase/brand` for owners).
- Google OAuth callback returns to `/showcase/google?google=<outcome>`.
- Team page grants the `showcase` feature that opens it for non-owners.

## Test coverage gaps

1. SHOW-R35 post publishing has no confirm step and no e2e: add a browser test that fills the composer against a mocked Google route and checks one POST, form reset and the Recent posts reload; decide with the user whether a confirm dialog is wanted.
2. SHOW-R27, SHOW-R28 destructive confirms: e2e that cancelling the delete or library-removal confirm leaves the rows.
3. SHOW-R24 duplicate slug and SHOW-R02 save-first flow: e2e on a test club.
4. SHOW-R29 upload limits: component test for the 5 MB refusal and gallery limit of 12.
5. SHOW-R22 review replies route GET/PATCH: route tests for owner-only PATCH and NOT_CONNECTED.
6. SHOW-R13 duplicate new game: component test for `libraryDuplicate`.
7. SHOW-R39 error message mapping: unit test for `errorMessageKey`.
8. SHOW-R47, SHOW-R48 states: component tests for migration-missing and empty states.
9. SHOW-R40, SHOW-R03 public links: e2e that the Open public page link appears only when published.
10. SHOW-R49, SHOW-R50 formatting and toasts: covered implicitly; add to an e2e on the zone editor.
