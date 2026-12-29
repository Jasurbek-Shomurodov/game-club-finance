import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import type { ConsentRequest, ConsentState } from '@/lib/mcp/consent';
import { ConsentCard } from './ConsentCard';

const t = messages.agentAccess;
const request: ConsentRequest = {
  authorizationId: 'a1', agentName: 'Claude', email: 'owner@example.test', clubs: ['Pixel, North 1', 'Pixel, South 2'], returnsTo: 'claude.ai', known: true,
};
const noop = () => undefined;
const render = (state: ConsentState) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <ConsentCard state={state} busy={null} onDecide={noop} onRetry={noop} onOtherAccount={noop} />
  </NextIntlClientProvider>,
);
/** The opening tag of the button with this label. */
const button = (html: string, label: string) => html.match(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/g)?.find((tag) => tag.includes(label));

describe('ConsentCard', () => {
  it('names the app, the account, the clubs and where the answer goes, and what the app can see', () => {
    const html = render({ kind: 'ask', request });
    for (const text of ['Claude wants to read your clubs’ data and record bar purchases.', 'owner@example.test', 'Pixel, North 1', 'Pixel, South 2', 'claude.ai', t.canSee, t.canChange, t.salaries, t.goesTo]) expect(html).toContain(text);
    expect(button(html, t.allow)).not.toMatch(/ disabled=/);
    expect(html).not.toContain(t.unknownAddress);
  });

  it('cannot allow an unknown address, only deny', () => {
    const html = render({ kind: 'ask', request: { ...request, returnsTo: 'evil.test', known: false } });
    expect(html).toContain(t.unknownAddress);
    expect(button(html, t.allow)).toMatch(/ disabled=/);
    expect(button(html, t.deny)).not.toMatch(/ disabled=/);
  });

  it('shows a nameless app as such, and its name as text', () => {
    expect(render({ kind: 'ask', request: { ...request, agentName: '' } })).toContain(t.unnamed);
    expect(render({ kind: 'ask', request: { ...request, agentName: '<img src=x>' } })).toContain('&lt;img src=x&gt;');
  });

  it('has a page for every other state', () => {
    expect(render({ kind: 'loading' })).toContain('class="skeleton ');
    expect(render({ kind: 'return', url: 'https://claude.ai' })).toContain('class="skeleton ');
    const refused = render({ kind: 'noAccess', email: 'admin@example.test' });
    expect(refused).toContain(t.noAccess);
    expect(refused).toContain('admin@example.test');
    expect(button(refused, t.otherAccount)).toBeDefined();
    expect(render({ kind: 'failed' })).toContain(messages.common.retry);
    for (const kind of ['missing', 'unknownAddress', 'denied'] as const) {
      const html = render({ kind });
      expect(html).toContain(t[kind]);
      expect(button(html, t.allow)).toBeUndefined();
    }
  });
});
