import type { Metadata, Viewport } from 'next';
import { Onest } from 'next/font/google';
import { Analytics } from '@vercel/analytics/next';
import './globals.css';
import { getLocale, getMessages } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { AppIntlProvider } from '@/components/i18n/AppIntlProvider';
import { AppThemeProvider } from '@/components/theme/AppThemeContext';
import { THEME_COOKIE, parseAppTheme, themeAttribute } from '@/lib/theme';
import { publicSiteOrigin, readPublicSiteConfig } from '@/lib/publicSite';
import { KEEP_BROWSER_BUILTINS_SCRIPT } from '@/lib/browserBuiltins';
import { PUBLIC_MESSAGE_NAMESPACES, PUBLIC_SITE_SECTION, SITE_SECTION_HEADER, pickNamespaces } from '@/lib/locale';

// Cyrillic-first geometric sans; the variable font covers every weight used.
const onest = Onest({ subsets: ['latin', 'cyrillic'], variable: '--font-sans', display: 'swap' });
const siteOrigin = publicSiteOrigin(readPublicSiteConfig(process.env));
const supabaseOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
  : null;

export const metadata: Metadata = {
  title: 'Game Club Finance',
  description: 'Finance & Accounting for Game Club',
  // Public pages replace this with the club's own logo.
  icons: { icon: '/default-club.svg' },
  // Canonical and Open Graph addresses resolve against the public site.
  metadataBase: siteOrigin ? new URL(siteOrigin) : undefined,
  // The admin app, sign-in and error pages stay out of search; public pages opt in.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Lets env(safe-area-inset-*) pad the top bar, sheets and toasts on notched phones.
  viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f7f3eb' }, { media: '(prefers-color-scheme: dark)', color: '#101412' }],
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [locale, allMessages, cookieStore, headerStore] = await Promise.all([getLocale(), getMessages(), cookies(), headers()]);
  const theme = parseAppTheme(cookieStore.get(THEME_COOKIE)?.value);
  // Public pages (marked by the proxy) ship only their own translations, not the admin app's.
  const isPublicPage = headerStore.get(SITE_SECTION_HEADER) === PUBLIC_SITE_SECTION;
  const messages = isPublicPage ? pickNamespaces(allMessages, PUBLIC_MESSAGE_NAMESPACES) : allMessages;

  return (
    <html lang={locale} data-theme={themeAttribute(theme)}>
      <head>
        {/* First, before any of the app's scripts: see src/lib/browserBuiltins.ts. */}
        {isPublicPage ? null : <script dangerouslySetInnerHTML={{ __html: KEEP_BROWSER_BUILTINS_SCRIPT }} />}
        {supabaseOrigin ? (
          <>
            <link rel="dns-prefetch" href={supabaseOrigin} />
            <link rel="preconnect" href={supabaseOrigin} crossOrigin="anonymous" />
          </>
        ) : null}
      </head>
      <body className={`${onest.variable} font-sans`}>
        <AppThemeProvider initialTheme={theme}>
          <AppIntlProvider initialLocale={locale} initialMessages={messages} prefetchOtherLocales={!isPublicPage}>
            {children}
          </AppIntlProvider>
        </AppThemeProvider>
        {/* Vercel Web Analytics: cookieless page views. Its script is served only on Vercel, so other builds skip it. */}
        {process.env.VERCEL ? <Analytics /> : null}
      </body>
    </html>
  );
}
