import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every date a person reads (admin app, public site, Telegram notices, the
 * daily report and review digests) is written by `src/lib/formatters.ts`.
 * This fails when a file outside it starts formatting dates on its own.
 */
const SRC = join(__dirname, '..');

// Files that build machine dates or read wall-clock parts, never a label.
const ALLOWED: Record<string, string> = {
  'lib/formatters.ts': 'the shared date formatter itself',
  'lib/utils.ts': 'business-date helpers read the club time zone',
  'lib/showcase.ts': 'reads the Tashkent wall clock to say open or closed',
  'lib/yandexMaps/priceFeed.ts': 'the YML feed date Yandex requires ("YYYY-MM-DD HH:mm")',
};

const FORBIDDEN: { pattern: RegExp; what: string }[] = [
  { pattern: /\.toLocaleDateString\(/, what: 'toLocaleDateString' },
  { pattern: /\.toLocaleTimeString\(/, what: 'toLocaleTimeString' },
  { pattern: /Intl\.DateTimeFormat\(/, what: 'Intl.DateTimeFormat' },
  { pattern: /\.toLocaleString\([^)]*\b(day|month|weekday):/, what: 'toLocaleString with date parts' },
  { pattern: /\.split\(['"]-['"]\)\.reverse\(\)/, what: 'a hand-built DD.MM.YYYY date' },
  { pattern: /\$\{[^}]+\}\.\$\{[^}]+\}\.\$\{[^}]+\}/, what: 'a hand-built dotted date' },
  { pattern: /['"](?:января|янв|January|Jan|yanvar|yan)['"]\s*,/, what: 'a month-name list' },
];

// date-fns `format` may only write machine dates (yyyy-MM, yyyy-MM-dd).
const DATE_FNS_FORMAT_IMPORT = /import\s*\{[^}]*\bformat\b[^}]*\}\s*from\s*['"]date-fns['"]/;
const DISPLAY_PATTERN = /['"`]((?=[^'"`]*[dMyHhmE])[dMyHhmsEaLo .,:/-]{2,})['"`]/g;
const MACHINE_PATTERNS = new Set(['yyyy-MM', 'yyyy-MM-dd']);

function dateFnsDisplayFormats(text: string): string[] {
  if (!DATE_FNS_FORMAT_IMPORT.test(text)) return [];
  return [...text.matchAll(/\bformat\([^;]*?,\s*(['"`][^'"`]*['"`])/g)]
    .map((match) => match[1])
    .filter((literal) => DISPLAY_PATTERN.test(literal) && (DISPLAY_PATTERN.lastIndex = 0, !MACHINE_PATTERNS.has(literal.slice(1, -1))))
    .map((literal) => `date-fns format ${literal}`);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'messages' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('date formatting', () => {
  it('goes through src/lib/formatters.ts everywhere', () => {
    const offenders = sourceFiles(SRC).flatMap((path) => {
      const file = relative(SRC, path);
      if (file in ALLOWED) return [];
      const text = readFileSync(path, 'utf8');
      return [
        ...FORBIDDEN.filter(({ pattern }) => pattern.test(text)).map(({ what }) => what),
        ...dateFnsDisplayFormats(text),
      ].map((what) => `${file}: ${what}`);
    });
    expect(offenders).toEqual([]);
  });
});
