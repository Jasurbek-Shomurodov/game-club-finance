// SHELL-R62: each prefetch is a server render billed as Vercel Active CPU, so
// the sidebar prefetches a link only on intent.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sidebar = readFileSync(new URL('./Sidebar.tsx', import.meta.url), 'utf8');
const bottomNav = readFileSync(new URL('./BottomNav.tsx', import.meta.url), 'utf8');

describe('sidebar prefetch policy', () => {
  it('never prefetches routes in bulk', () => {
    expect(sidebar).not.toMatch(/router\.prefetch\(/);
    expect(sidebar).not.toMatch(/PrefetchKind/);
  });

  it('prefetches a link on hover, focus or touch', () => {
    expect(sidebar).toMatch(/prefetch=\{prefetchOnIntent\}/);
    for (const handler of ['onMouseEnter', 'onFocus', 'onTouchStart']) {
      expect(sidebar).toContain(`${handler}={() => setPrefetchOnIntent(true)}`);
    }
  });

  it('never prefetches the dashboard from the bottom bar', () => {
    expect(bottomNav).toMatch(/prefetch=\{item\.href === DASHBOARD_PATH \? false : undefined\}/);
  });
});
