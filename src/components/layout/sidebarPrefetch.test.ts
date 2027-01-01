// SHELL-R62: each prefetch is a server render billed as Vercel Active CPU, so
// in-app links prefetch only on intent (IntentLink), never while they merely
// sit on screen and never in bulk.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = new URL('../../', import.meta.url).pathname;
const read = (path: string) => readFileSync(join(src, path), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('prefetch policy', () => {
  it('imports next/link only inside IntentLink (type imports aside)', () => {
    const offenders = sourceFiles(src)
      .filter((path) => /import\s+(?!type\b)[^;]*from\s+'next\/link'/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(src, path));
    expect(offenders).toEqual(['components/PresentationFoundation/IntentLink.tsx']);
  });

  it('IntentLink keeps prefetch off until a hover, focus or touch', () => {
    const link = read('components/PresentationFoundation/IntentLink.tsx');
    expect(link).toContain('prefetch={allowed && wanted ? (prefetch ?? true) : false}');
    for (const handler of ['onMouseEnter', 'onFocus', 'onTouchStart']) expect(link).toMatch(new RegExp(`${handler}=\\{\\(event[^}]*want\\(\\)`));
    for (const handler of ['onMouseLeave', 'onBlur', 'onPointerCancel']) expect(link).toMatch(new RegExp(`${handler}=\\{\\(event[^}]*release\\(\\)`));
  });

  it('the sidebar never prefetches routes in bulk', () => {
    const sidebar = read('components/layout/Sidebar.tsx');
    expect(sidebar).not.toMatch(/router\.prefetch\(/);
    expect(sidebar).not.toMatch(/PrefetchKind/);
  });

  it('never prefetches the dashboard from the bottom bar', () => {
    expect(read('components/layout/BottomNav.tsx')).toMatch(/prefetch=\{item\.href === DASHBOARD_PATH \? false : undefined\}/);
  });
});
