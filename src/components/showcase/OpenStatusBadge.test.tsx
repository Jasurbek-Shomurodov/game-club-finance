import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenStatusBadge, useOpenStatus } from './OpenStatusBadge';

// The probe renders nothing, so React DOM needs only a bare container and the few globals it reads.
const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;

describe('OpenStatusBadge (PUB-R15)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('window', {
      HTMLIFrameElement: class {}, event: undefined,
      setInterval: (run: () => void, ms: number) => setInterval(run, ms),
      clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    });
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('corrects a stored copy once shown, and again when the club closes', () => {
    vi.setSystemTime(new Date('2027-01-01T21:59:30+05:00'));
    const seen: string[] = [];
    function Probe() {
      seen.push(useOpenStatus('10:00 – 22:00', 'closed'));
      return null;
    }
    const root = createRoot(CONTAINER);
    act(() => root.render(<Probe />));
    // The HTML's own answer first, then the visitor's.
    expect([seen[0], seen.at(-1)]).toEqual(['closed', 'open']);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(seen.at(-1)).toBe('closed');
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('draws the status the page was rendered with', () => {
    const badge = (initial: 'open' | 'closed') => renderToStaticMarkup(
      <OpenStatusBadge hours="10:00 – 22:00" initial={initial} openLabel="Open now" closedLabel="Closed now" variant="chip" />,
    );
    expect(badge('open')).toContain('Open now');
    expect(badge('closed')).toContain('Closed now');
  });
});
