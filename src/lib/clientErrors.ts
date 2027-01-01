/**
 * What is kept of an error in the admin app's browser (SHELL-R64). The record is
 * built from an allowlist: each value is taken by pattern or replaced, so the
 * error's message, a query string, a person, a club, an amount or anything typed
 * never gets in. record_client_error (migration 270) checks the same shapes;
 * change them together.
 */
export type ClientErrorSource = 'page' | 'chart';

export interface ClientErrorRecord {
  source: ClientErrorSource;
  /** The path only, with ids in it masked: `/salaries/employees/:id`. */
  page: string;
  /** The error's class: `TypeError`, `ChunkLoadError`. */
  name: string;
  /** Next.js's number for an error thrown on the server; the server's log has the same one. */
  digest: string | null;
  /** The script file that did not load. */
  chunk: string | null;
  /** Our own script files in the stack, newest call first: `page-0123456789abcdef.js:1:2345`. */
  frames: string[];
  /** `Chrome 143, Windows`. */
  browser: string;
}

const MAX_FRAMES = 10;
const MAX_PAGE_SEGMENTS = 8;
const MAX_LINE_LENGTH = 1000;
/** A built script file: its name, then the 16 hex digits of its content hash. */
const SCRIPT_URL = /\/_next\/static\/chunks\/(?:[^\s?#:]*\/)?([A-Za-z0-9_-]{1,60}[.-][0-9a-f]{16}\.js)/;
/** The same with its place in the file; Vercel adds `?dpl=…` to the address. */
const SCRIPT_PLACE = new RegExp(`${SCRIPT_URL.source}(?:\\?[^\\s:]*)?:(\\d{1,7}):(\\d{1,7})(?!\\d)`);

/** A path segment is kept only when it reads like one of our route names; anything else (an id) is masked. */
function maskedPage(path: string): string {
  const segments = path.split(/[?#]/)[0].split('/').filter(Boolean).slice(0, MAX_PAGE_SEGMENTS);
  return `/${segments.map((segment) => (/^[a-z][a-z-]{0,39}$/.test(segment) ? segment : ':id')).join('/')}`;
}

// The first match wins: most browsers also name Chrome or Safari, which they are built on.
const BROWSERS: readonly [name: string, version: RegExp][] = [
  ['Edge', /\b(?:Edg|EdgA|EdgiOS)\/(\d{1,4})/],
  ['Opera', /\b(?:OPR|OPiOS)\/(\d{1,4})/],
  ['Yandex', /\bYaBrowser\/(\d{1,4})/],
  ['Samsung Internet', /\bSamsungBrowser\/(\d{1,4})/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(\d{1,4})/],
  ['Chrome', /\b(?:Chrome|CriOS)\/(\d{1,4})/],
  ['Safari', /\bVersion\/(\d{1,4})\S* (?:Mobile\/\S+ )?Safari\//],
];
const SYSTEMS: readonly [name: string, pattern: RegExp][] = [
  ['iOS', /\b(?:iPhone|iPad|iPod)\b/],
  ['Android', /\bAndroid\b/],
  ['Windows', /\bWindows\b/],
  ['ChromeOS', /\bCrOS\b/],
  ['macOS', /\bMacintosh\b/],
  ['Linux', /\bLinux\b/],
];

function browserName(userAgent: string): string {
  const system = SYSTEMS.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? 'Other';
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) return `${name} ${version}, ${system}`;
  }
  return `Other, ${system}`;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function buildClientErrorRecord(
  source: ClientErrorSource,
  error: unknown,
  { path, userAgent }: { path: string; userAgent: string },
): ClientErrorRecord {
  const thrown = (typeof error === 'object' && error !== null ? error : {}) as Record<'name' | 'message' | 'stack' | 'digest' | 'request', unknown>;
  const name = /^[A-Za-z]{1,60}$/.test(text(thrown.name)) ? text(thrown.name) : 'Error';
  const message = text(thrown.message);
  // webpack puts the address of the file that failed in `request` and in the message of its own error.
  const failedFile = text(thrown.request) || (name === 'ChunkLoadError' ? message : '');
  // Chrome and Edge begin the stack with the message.
  const stack = text(thrown.stack).replace(message, '');
  return {
    source,
    page: maskedPage(path),
    name,
    digest: /^\d{1,20}(?:@E\d{1,6})?$/.test(text(thrown.digest)) ? text(thrown.digest) : null,
    chunk: SCRIPT_URL.exec(failedFile.slice(0, MAX_LINE_LENGTH))?.[1] ?? null,
    frames: stack.split('\n').flatMap((line) => {
      const place = SCRIPT_PLACE.exec(line.slice(0, MAX_LINE_LENGTH));
      return place ? [`${place[1]}:${place[2]}:${place[3]}`] : [];
    }).slice(0, MAX_FRAMES),
    browser: browserName(userAgent),
  };
}
