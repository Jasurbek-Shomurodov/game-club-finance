import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isReportablePage, pageFailureText } from './pageFailures';

const failure = { page: '/debts', part: false, club: 'Square', person: 'Али', role: 'viewer' as const, browser: 'Other, Other', at: new Date('2027-01-01T09:05:00Z') };
const APP = join(process.cwd(), 'src/app/(dashboard)');

describe('pageFailureText', () => {
  it('starts every line with an emoji and has nothing of the error', () => {
    const text = pageFailureText(failure).split('\n');
    expect(text).toEqual([
      '🚨 <b>Не открылась страница «Долги»</b>', '🏠 Square', '👤 Али · Наблюдатель', '💻 Другой браузер, другая система', '🕒 1 января 2027 · 14:05',
    ]);
    for (const line of text) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
  });

  it('leaves out a club whose name could not be read, and cuts a long name without breaking an escaped sign', () => {
    const text = pageFailureText({ ...failure, club: null, person: '&'.repeat(5_000) });
    expect(text).not.toContain('🏠');
    expect(text).toContain(`👤 ${'&amp;'.repeat(100)} · `);
  });
});

it('knows every page of the admin app that draws something, and nothing else', () => {
  const pages = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter((file) => /(^|\/)page\.tsx$/.test(file)).map((file) => ({
    path: `/${file.replace(/\/?page\.tsx$/, '').replace(/\[[^\]]+\]/g, ':id')}`,
    // A page that only sends its visitor on never fails in a browser.
    redirects: /^\s*(?:redirect|permanentRedirect)\(|return (?:redirect|permanentRedirect)\(/m.test(readFileSync(join(APP, file), 'utf8')) && !/return\s*\(?\s*</.test(readFileSync(join(APP, file), 'utf8')),
  }));
  expect(pages.length).toBeGreaterThan(30);
  expect(pages.filter(({ path }) => !isReportablePage(path)).map(({ path }) => path).sort()).toEqual(pages.filter(({ redirects }) => redirects).map(({ path }) => path).sort());
  for (const other of ['/', '/login', '/privacy', '/toString', null, 5]) expect(isReportablePage(other)).toBe(false);
});
