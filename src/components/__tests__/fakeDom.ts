import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

/**
 * Test-only: just enough of a document for React DOM to run a component's
 * effects. The repo has no DOM test environment, so a test reads what a
 * component does from the props it gives its (mocked) children.
 */
class FakeNode {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  textContent = '';
  style = {};
  constructor(public tagName: string, public ownerDocument: unknown) {}
  get nodeName() { return this.tagName; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  appendChild(child: unknown) { return child; }
  insertBefore(child: unknown) { return child; }
  removeChild(child: unknown) { return child; }
}

/** Stubs `window` and `document`; undo with `vi.unstubAllGlobals()`. */
export function stubFakeDom() {
  const fakeDocument = {
    nodeType: 9,
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    createElement: (tag: string): FakeNode => new FakeNode(tag.toUpperCase(), fakeDocument),
    createTextNode: (): FakeNode => new FakeNode('#text', fakeDocument),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {
    HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, location: { search: '' }, history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
  });
  vi.stubGlobal('document', fakeDocument);
}

/** Mounts `node` with its effects run; returns the unmount. Call after `stubFakeDom()`. */
export async function mountFake(node: ReactNode): Promise<() => void> {
  const container = (document.createElement('div') as unknown) as Element;
  const root = createRoot(container);
  await act(async () => root.render(node));
  return () => act(() => root.unmount());
}
