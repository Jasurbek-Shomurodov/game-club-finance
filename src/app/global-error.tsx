'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { isPublicPath } from '@/lib/publicSite';
import { DASHBOARD_PATH } from '@/lib/routes';

/**
 * The whole screen when the root layout or the shell itself failed (SHELL-R68),
 * on any page of the app and of the public site. Nothing of the app can be
 * counted on here: no providers, messages, shared components, fields or
 * stylesheet, so it has its own words in all three languages and the browser's
 * own colours.
 */
const copy = [
  { lang: 'ru', text: 'Страница не открылась. Обновите её.' },
  { lang: 'uz', text: 'Sahifa ochilmadi. Uni yangilang.' },
  { lang: 'en', text: 'The page did not open. Reload it.' },
];

const actionStyle: CSSProperties = {
  display: 'flex', boxSizing: 'border-box', width: '100%', minHeight: 48, alignItems: 'center', justifyContent: 'center', padding: '8px 16px',
  border: '1px solid CanvasText', borderRadius: 12, font: 'inherit', fontWeight: 600, textAlign: 'center', textDecoration: 'none', cursor: 'pointer',
};

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  // Known in the browser only; the server's markup is the public one.
  const [isAdminPage, setIsAdminPage] = useState(false);

  useEffect(() => {
    console.error(error);
    // Errors of public pages are not recorded: the database takes them from signed-in people only.
    if (isPublicPath(window.location.pathname)) return;
    setIsAdminPage(true);
    // Loaded only now: this file comes with every page, the public ones too, and the screen works without the record.
    import('@/lib/supabase/clientErrors')
      .then(({ reportClientError }) => reportClientError('page', error))
      .catch(() => undefined);
  }, [error]);

  return (
    <html lang="ru" style={{ colorScheme: 'light dark' }}>
      <head>
        <title>Ошибка · Xatolik · Error</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body style={{ margin: 0, background: 'Canvas', color: 'CanvasText', fontFamily: 'system-ui, sans-serif', fontSize: 16, lineHeight: 1.5 }}>
        <main style={{ display: 'flex', minHeight: '100vh', boxSizing: 'border-box', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ width: '100%', maxWidth: 400, textAlign: 'center' }}>
            <div role="alert">
              {copy.map(({ lang, text }) => <p key={lang} lang={lang} style={{ margin: '0 0 8px' }}>{text}</p>)}
            </div>
            <div style={{ display: 'grid', gap: 8, marginTop: 24 }}>
              <button type="button" onClick={() => window.location.reload()} style={{ ...actionStyle, background: 'CanvasText', color: 'Canvas' }}>
                Обновить · Yangilash · Reload
              </button>
              {/* A full load, not an in-app move: the app on this page has failed. */}
              {isAdminPage && <a href={DASHBOARD_PATH} style={{ ...actionStyle, color: 'CanvasText' }}>На главную · Bosh sahifa · Dashboard</a>}
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
