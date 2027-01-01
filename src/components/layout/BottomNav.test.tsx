import { act, useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import { useTypingInField } from './BottomNav';

/** The bars that step aside while a field is typed in (CLS-R13). */
let typing: boolean;
function Host() {
  const now = useTypingInField();
  useEffect(() => { typing = now; }, [now]);
  return null;
}

const listeners: Record<string, () => void> = {};
let changed: (() => void) | null;
const field = { matches: () => true };
const body = { matches: () => false };

beforeEach(() => {
  stubFakeDom();
  changed = null;
  Object.assign(document, { body, activeElement: body, addEventListener: (name: string, run: () => void) => { listeners[name] = run; } });
  vi.stubGlobal('MutationObserver', class {
    constructor(private run: () => void) {}
    observe() { changed = this.run; }
    disconnect() { changed = null; }
  });
});
afterEach(() => vi.unstubAllGlobals());

it('ends when the field is taken off the page without a focusout, as in Safari', async () => {
  await mountFake(<Host />);
  expect(typing).toBe(false);
  // Nothing is watched until a field has focus.
  expect(changed).toBeNull();
  Object.assign(document, { activeElement: field });
  act(() => listeners.focusin());
  expect(typing).toBe(true);
  act(() => changed?.());
  expect(typing).toBe(true);
  Object.assign(document, { activeElement: body });
  act(() => changed?.());
  expect(typing).toBe(false);
  expect(changed).toBeNull();
});
