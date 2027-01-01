import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';

/** The screen for a failure of the root layout or the shell (SHELL-R68). The repo has no DOM test environment: links are read as they are set. */
const mocks = vi.hoisted(() => ({ report: vi.fn(), recordFails: false }));
vi.mock('@/lib/supabase/clientErrors', () => ({
  get reportClientError() { if (mocks.recordFails) throw new Error('This script did not load.'); return mocks.report; },
}));
import GlobalError from './global-error';

const error = Object.assign(new Error('boom'), { digest: '42' });
let links: string[];

/** The screen as the page at `pathname` shows it. */
async function openAt(pathname: string) {
  links = [];
  Object.assign(window.location, { pathname });
  const create = document.createElement.bind(document);
  (document as { createElement: unknown }).createElement = (tag: string) => Object.assign(create(tag), {
    setAttribute: (name: string, value: string) => { if (name === 'href') links.push(value); },
  });
  const unmount = await mountFake(<GlobalError error={error} />);
  await vi.dynamicImportSettled();
  unmount();
}

beforeEach(() => {
  stubFakeDom();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.report.mockReset();
  mocks.recordFails = false;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('says it in the three languages with a reload button, and nothing of the admin app before it knows the page', () => {
  const html = renderToStaticMarkup(<GlobalError error={error} />);
  expect(html).toMatch(/^<html lang="ru"/);
  for (const lang of ['ru', 'uz', 'en']) expect(html).toContain(`<p lang="${lang}"`);
  expect(html).toContain('Обновить · Yangilash · Reload</button>');
  expect(html).not.toMatch(/<a |<input|class=|boom|Dashboard/);
});

it('records the error of an admin page and links to the dashboard', async () => {
  await openAt('/closing-stock');
  expect(mocks.report.mock.calls).toEqual([['page', error]]);
  expect(links).toEqual(['/dashboard']);
});

it('neither records nor links anywhere on a public page', async () => {
  for (const path of ['/', '/club/pixel', '/prices']) {
    await openAt(path);
    expect(links).toEqual([]);
  }
  expect(mocks.report).not.toHaveBeenCalled();
});

it('stands when the error cannot be recorded', async () => {
  mocks.recordFails = true;
  await openAt('/dashboard');
  expect(links).toEqual(['/dashboard']);
});
