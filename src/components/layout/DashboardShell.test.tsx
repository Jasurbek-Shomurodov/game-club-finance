import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import type { ClubMembership } from '@/types';

/** The shell's two windows that open over any page (SHELL-R67). The repo has no DOM test environment: they are read by their props. */
const shell = vi.hoisted(() => ({
  broken: null as string | null,
  failure: new RangeError('Maximum call stack size exceeded'),
  reported: [] as unknown[][],
  palette: null as { open: boolean } | null,
  quickAdd: null as { open: boolean } | null,
  openQuickAdd: null as (() => void) | null,
  page: 0,
}));
vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: (...args: unknown[]) => { shell.reported.push(args); } }));
vi.mock('next/navigation', () => ({ usePathname: () => '/closing-stock', useRouter: () => ({ replace() {}, refresh() {} }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('./Sidebar', () => ({ Sidebar: () => null }));
vi.mock('./usePendingTeamCount', () => ({ usePendingTeamCount: () => 0 }));
vi.mock('./BottomNav', () => ({
  useTypingInField: () => false,
  BottomNav: ({ onQuickAdd }: { onQuickAdd: () => void }) => { shell.openQuickAdd = onQuickAdd; return null; },
}));
vi.mock('./CommandPalette', () => ({
  CommandPalette: (props: { open: boolean }) => { if (props.open && shell.broken === 'palette') throw shell.failure; shell.palette = props; return null; },
  QuickAddSheet: (props: { open: boolean }) => { if (props.open && shell.broken === 'quickAdd') throw shell.failure; shell.quickAdd = props; return null; },
}));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  const through = ({ children }: { children?: ReactNode }) => children ?? null;
  return { ...await original<typeof import('@/components/PresentationFoundation')>(), Button: nothing, IconButton: nothing, ThemeToggle: nothing, InlineAlert: nothing, Card: through };
});
import { DashboardShell } from './DashboardShell';

function Page() { shell.page += 1; return null; }
const membership = { role: 'owner', feature_access: null, clubs: { id: 'club-1', name: 'Arena', is_active: true } } as unknown as ClubMembership;
let pressed: ((event: object) => void)[];
const shortcut = () => act(() => { for (const press of pressed) press({ ctrlKey: true, key: 'k', preventDefault() {} }); });
let unmount: () => void;

beforeEach(async () => {
  stubFakeDom();
  Object.assign(document, { createElementNS: (_namespace: string, tag: string) => document.createElement(tag) });
  pressed = [];
  Object.assign(window, {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (name: string, run: (event: object) => void) => { if (name === 'keydown') pressed.push(run); },
  });
  vi.stubGlobal('navigator', { onLine: true, platform: 'Win32', userAgent: '' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.assign(shell, { broken: null, reported: [], palette: null, quickAdd: null, openQuickAdd: null, page: 0 });
  unmount = await mountFake(<DashboardShell initialUserId="user-1" initialMembershipRows={[membership]} initialSelectedClubId="club-1"><Page /></DashboardShell>);
});
afterEach(() => { unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each<[string, () => void, () => { open: boolean } | null]>([
  ['palette', shortcut, () => shell.palette],
  ['quickAdd', () => act(() => shell.openQuickAdd?.()), () => shell.quickAdd],
])('closes the %s when it fails, keeps the page, and opens it the next time', (name, open, shown) => {
  expect(shown()).toMatchObject({ open: false });
  shell.broken = name;
  open();
  expect(shell.reported).toEqual([['page', shell.failure, null]]);
  expect(shown()).toMatchObject({ open: false });
  expect(shell.page).toBeGreaterThan(0);
  // Broken still, it fails again and no more than that.
  open();
  expect(shell.reported).toHaveLength(2);
  shell.broken = null;
  open();
  expect(shown()).toMatchObject({ open: true });
});
