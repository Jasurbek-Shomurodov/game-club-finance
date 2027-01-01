import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';

/** The route's error card (SHELL-R55). The repo has no DOM test environment: its buttons are read by their props. */
const mocks = vi.hoisted(() => ({ report: vi.fn(), buttons: {} as Record<string, () => void> }));
vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: mocks.report }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/PresentationFoundation', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  EmptyState: ({ action }: { action: ReactNode }) => action,
  Button: ({ children, onClick }: { children: string; onClick: () => void }) => { mocks.buttons[children] = onClick; return null; },
  ButtonLink: () => null,
}));
import DashboardError from './error';

beforeEach(() => { stubFakeDom(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('records the error once, and Retry reloads the page', async () => {
  const reload = vi.fn();
  Object.assign(window.location, { reload });
  const error = new Error('Loading chunk 2925 failed.');
  const unmount = await mountFake(<DashboardError error={error} />);
  expect(mocks.report.mock.calls).toEqual([['page', error]]);
  expect(reload).not.toHaveBeenCalled();
  mocks.buttons.retry();
  expect(reload).toHaveBeenCalledTimes(1);
  unmount();
});
