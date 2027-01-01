/**
 * What is kept of an error in the admin app's browser (SHELL-R64). The record is
 * built from an allowlist: each value is taken by pattern or replaced, so the
 * error's message, a query string, a person, a club, an amount or anything typed
 * never gets in. record_browser_error (migration 271) checks the same shapes and
 * lists; change them together.
 */
export type ClientErrorSource = 'page' | 'chart';
/** The part of a page that failed while the rest of it worked (`SectionBoundary`). */
export type ClientErrorSection =
  | 'figures' | 'glance' | 'cards' | 'table' | 'ingredients'
  | 'bulk_update' | 'product' | 'write_off' | 'write_off_details' | 'confirm';
/** What a browser's own fixed message says went wrong. */
export type ClientErrorReason =
  | 'stack_overflow' | 'invalid_date' | 'invalid_time_zone' | 'invalid_locale' | 'invalid_array_length'
  | 'invalid_string_length' | 'invalid_digits' | 'out_of_memory' | 'dom_node_missing';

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
  /** Null when the whole page failed, or a part of it with no name here (the command palette, a search box). */
  section: ClientErrorSection | null;
  /** Null when the message is not one of the browsers' own. */
  reason: ClientErrorReason | null;
  /**
   * The places in the stack that are not in our files, newest call first: the
   * kind, the host of an extension or a site, and the function's name, such as
   * `extension <id> wrap()`, `other_site cdn.example.com`, `inline run()`,
   * `native map()`. Every readable line is here or in `frames`, so both empty
   * means the error had no stack to read.
   */
  outside: string[];
}

const MAX_FRAMES = 10;
const MAX_OUTSIDE = 10;
const MAX_PAGE_SEGMENTS = 8;
const MAX_MESSAGE_LENGTH = 300;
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

/** The browser's name, major version and system: `Chrome 143, Windows`, `Other, Other`. */
export function browserName(userAgent: string): string {
  const system = SYSTEMS.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? 'Other';
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) return `${name} ${version}, ${system}`;
  }
  return `Other, ${system}`;
}

// The fixed messages of Chrome (and the browsers built on it), Safari and Firefox, matched whole. What a
// message quotes (a time zone, a language tag) is matched and dropped with the rest of it.
const REASONS: readonly [reason: ClientErrorReason, message: RegExp][] = [
  ['stack_overflow', /^(?:Maximum call stack size exceeded\.?|too much recursion)$/],
  ['invalid_date', /^(?:Invalid time value|invalid date|(?:date value|startDate or endDate) is not finite(?: in DateTimeFormat[. ]?\w*(?:\(\))?)?)$/i],
  ['invalid_time_zone', /^invalid time zone(?: specified| in DateTimeFormat\(\))?: .+$/i],
  ['invalid_locale', /^(?:Incorrect locale information provided|invalid language tag: .+)$/i],
  ['invalid_array_length', /^(?:invalid array length|Array size is not a small enough positive integer\.?|Array length must be a positive integer of safe magnitude\.?)$/i],
  ['invalid_string_length', /^(?:Invalid string length|allocation size overflow|repeat count must be less than infinity and not overflow maximum string size)$/],
  ['invalid_digits', /^(?:to(?:Fixed|Precision|Exponential)\(\) (?:digits )?argument must be between \d+ and \d+|precision \S+ out of range|(?:maximum|minimum)(?:Fraction|Significant|Integer)Digits(?: value)? is out of range\.?|invalid digits value: \S+)$/],
  ['out_of_memory', /^(?:out of memory|Array buffer allocation failed)$/i],
  ['dom_node_missing', /^(?:(?:Failed to execute '(?:removeChild|insertBefore|replaceChild)' on 'Node': |Node\.(?:removeChild|insertBefore|replaceChild): )(?:The node (?:to be removed|to be replaced|before which the new node is to be inserted)|Child to (?:insert before|be replaced)) is not a child of this node\.?|The object can not be found here\.)$/],
];

const reasonOf = (message: string): ClientErrorReason | null => (
  message.length > MAX_MESSAGE_LENGTH ? null : REASONS.find(([, pattern]) => pattern.test(message))?.[0] ?? null
);

/** A Chrome extension's id, or the id Firefox and Safari give one. */
const EXTENSION_ID = /^(?:[a-p]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const SITE_HOST = /^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){0,8}$/;

/** A stack line that is not in our files, reduced to its kind, host and function name; null when it is not a place. */
function outsidePlace(line: string, ownHost: string): string | null {
  // Chrome: `    at async wrap (https://…:1:2)`, the brackets only with a name. Safari and Firefox: `wrap@https://…:1:2`.
  const chrome = /^\s*at (?:(.*?) \()?(.+?)\)?$/.exec(line);
  const gecko = chrome ? null : /^([^@]*)@(.+)$/.exec(line);
  const calledAs = (chrome ?? gecko)?.[1] ?? '';
  const where = (chrome ?? gecko)?.[2] ?? line.trim();
  // `async Object.wrap [as run]` is called `wrap`.
  const called = calledAs.replace(/ \[as [^\]]*\]$/, '').replace(/^(?:async |new )+/, '').split('.').pop() ?? '';
  const name = /^[A-Za-z_$][A-Za-z0-9_$]{0,39}$/.test(called) ? ` ${called}()` : '';

  const extension = /\b(?:[a-z]+-)*extension:\/\/([^\s/:?#]*)/i.exec(where);
  if (extension) {
    const id = extension[1].toLowerCase();
    return `extension${EXTENSION_ID.test(id) ? ` ${id}` : ''}${name}`;
  }
  const site = /\bhttps?:\/\/([^\s/?#]*)([^\s?#]*)/i.exec(where);
  if (site) {
    const host = site[1].replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase();
    // A script written into our page has the page's own address; a file of our host that is not the app's does not.
    if (host === ownHost && !/\.m?js\b/.test(site[2])) return `inline${name}`;
    return `other_site${SITE_HOST.test(host) ? ` ${host}` : ''}${name}`;
  }
  if (/^(?:\[native code\]|native|<anonymous>|self-hosted(?::\d+)*)$/.test(where)) return `native${name}`;
  // Code with no address of its own: `<anonymous>:1:2`, `eval at …`, `blob:`, `data:`, `VM12:1:2`.
  return (chrome || gecko) && /:\d+(?::\d+)?$/.test(where) ? `inline${name}` : null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function buildClientErrorRecord(
  source: ClientErrorSource,
  error: unknown,
  { path, host, userAgent, section = null }: { path: string; host: string; userAgent: string; section?: ClientErrorSection | null },
): ClientErrorRecord {
  const thrown = (typeof error === 'object' && error !== null ? error : {}) as Record<'name' | 'message' | 'stack' | 'digest' | 'request', unknown>;
  const name = /^[A-Za-z]{1,60}$/.test(text(thrown.name)) ? text(thrown.name) : 'Error';
  const message = text(thrown.message);
  // webpack puts the address of the file that failed in `request` and in the message of its own error.
  const failedFile = text(thrown.request) || (name === 'ChunkLoadError' ? message : '');
  // Chrome and Edge begin the stack with the message.
  const stack = text(thrown.stack).replace(message, '');
  const frames: string[] = [];
  const outside: string[] = [];
  for (const whole of stack.split('\n')) {
    const line = whole.slice(0, MAX_LINE_LENGTH);
    const place = SCRIPT_PLACE.exec(line);
    if (place) {
      frames.push(`${place[1]}:${place[2]}:${place[3]}`);
      continue;
    }
    const elsewhere = outsidePlace(line, host);
    if (elsewhere) outside.push(elsewhere);
  }
  return {
    source,
    page: maskedPage(path),
    name,
    digest: /^\d{1,20}(?:@E\d{1,6})?$/.test(text(thrown.digest)) ? text(thrown.digest) : null,
    chunk: SCRIPT_URL.exec(failedFile.slice(0, MAX_LINE_LENGTH))?.[1] ?? null,
    frames: frames.slice(0, MAX_FRAMES),
    browser: browserName(userAgent),
    section,
    reason: reasonOf(message),
    outside: outside.slice(0, MAX_OUTSIDE),
  };
}
