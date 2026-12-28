# Public domain and admin subdomain

One Vercel deployment serves both sites, split by hostname in `src/proxy.ts`
through `src/lib/publicSite.ts`:

| Host | Shows |
|---|---|
| `pixelgaming.uz`, `www.pixelgaming.uz` | `/` is the brand page (`/brand/<PUBLIC_SITE_BRAND_SLUG>`); `/club/<slug>` and `/brand/<slug>` work; every other path redirects to `ADMIN_SITE_URL`. The public pages show no sign-in link. |
| `admin.pixelgaming.uz` | The admin app. Its root opens `/dashboard`, which sends a signed-out visitor to `/login`. The Supabase daily-report cron (migration 110) calls its `/api/cron/daily-finance-report`. |

## Caching and phone performance

The public pages render on every visit (language comes from the visitor's
cookie), but the database read behind them is cached for 60 seconds per
page address and shared by every visitor and language
(`src/lib/supabase/publicShowcase.ts`). Saving on the admin Public page or
in the game library calls `POST /api/showcase/refresh`, which clears that
cache so the change shows on the next visit. Club name and logo changes made
in Settings appear within the minute.

On phones and tablets (`(hover: none), (max-width: 767px)` in
`src/app/(public)/showcase.css`) the page drops live blurs, blend modes and
animations that repaint every frame. iOS Safari showed blank screens while
scrolling with them on. Write only the standard `backdrop-filter` in that
file: the CSS build adds the `-webkit-` copy, and writing both made it keep
only the prefixed one, which Chrome ignores.

`game-club-finance.vercel.app` is detached from the project and must stay
detached; nothing calls it any more.

## Setup after buying the domain

1. **Vercel → Project → Settings → Domains**: add `pixelgaming.uz`,
   `www.pixelgaming.uz` and `admin.pixelgaming.uz`. Enter the DNS records
   Vercel shows at the registrar (or in Cloudflare) and wait for
   "Valid Configuration" on all three.
2. **Vercel → Settings → Environment Variables** (Production):
   - `PUBLIC_SITE_HOSTS=pixelgaming.uz,www.pixelgaming.uz`
   - `PUBLIC_SITE_BRAND_SLUG=<the brand page address saved on Public page>`
   - `ADMIN_SITE_URL=https://admin.pixelgaming.uz`

   Redeploy so the proxy reads them.
3. **Supabase → Authentication → URL Configuration**: add
   `https://admin.pixelgaming.uz/auth/callback` to the redirect URLs. Google
   sign-in and password reset use the address the page was opened on. Optionally
   set the Site URL to `https://admin.pixelgaming.uz`.
4. Check: `https://pixelgaming.uz` shows the brand page without login,
   `https://pixelgaming.uz/reports` lands on the admin login, and signing in
   at `https://admin.pixelgaming.uz` works with Google and email.

Migration 110 moved the daily-report cron off `game-club-finance.vercel.app`.
Apply it before detaching that address, or the 08:00 report stops.

## Search engines

- `/robots.txt` and `/sitemap.xml` (`src/app/robots.ts`, `src/app/sitemap.ts`)
  answer per host: the public host allows crawling and lists `/`, each
  published club and `/privacy`; the admin host disallows everything.
- Every page is `noindex` by default (root layout); the public pages opt in
  with a canonical address on the www host (`src/lib/seoServer.ts`), so
  `/brand/<landing slug>` and the bare domain fold into `https://www.pixelgaming.uz/`.
- The brand and club pages carry schema.org JSON-LD built in `src/lib/seo.ts`
  (organization, website, and each club as a local business with address,
  phone, hours and prices). Check it with Google's Rich Results Test.
- Each language has its own address: Russian at the plain path, Uzbek and
  English at `?lang=uz` / `?lang=en`. The proxy copies `lang` into the
  `x-app-locale` header that `src/i18n.ts` reads before the cookie; pages and
  the sitemap link the three versions with hreflang. Switching language on a
  `?lang=` page moves to the new language's address. A `?lang=` that is no
  language (for example `?lang=en-Home` from a pasted link) gets a 301 to the
  page without it, so Search Console stops listing such addresses (PUB-R46).
- Public pages ship only the `common`, `publicShowcase` and `privacy`
  translations (`PUBLIC_MESSAGE_NAMESPACES`); the proxy marks them with the
  `x-site-section` header the root layout reads. A public client component
  that needs another namespace must be added to that list.
- Club pages end with a "Questions and answers" section built from the club's
  data (`src/lib/showcaseFaq.ts`) and marked up as FAQPage.
- Saving on the admin Public page pings IndexNow (Bing, Yandex) with every
  public URL; the key is `public/indexnow-key.txt`, served on the public host.
- Titles come from `publicShowcase.seo.title`; descriptions from the brand and
  club taglines saved on the admin Public page, so write those in the page's
  language.
- After a domain change, resubmit the sitemap in Google Search Console and
  Yandex Webmaster. The Search Console property is `https://www.pixelgaming.uz/`,
  verified by the meta tag in `src/lib/seoServer.ts`; keep that tag. Bing
  Webmaster imports the site from Search Console; Yandex Webmaster is verified
  by the Yandex meta tag in the same file.
