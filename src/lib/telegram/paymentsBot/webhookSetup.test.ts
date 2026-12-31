import { describe, expect, it } from 'vitest';
import { BEEPUL_MESSAGE } from './__tests__/messages';
import {
  assertPeekPossible,
  assertWebhookReplaceable,
  describePeekedUpdates,
  parsePaymentsBotWebhookArgs,
  PAYMENTS_BOT_DEFAULT_WEBHOOK_URL as URL_DEFAULT,
  paymentsBotWebhookBody,
} from './webhookSetup';

describe('payments bot webhook script', () => {
  it('reads its arguments', () => {
    expect(parsePaymentsBotWebhookArgs(['info'])).toEqual({ command: 'info', url: URL_DEFAULT, dropPending: false, replace: false });
    expect(parsePaymentsBotWebhookArgs(['set', '--url', 'https://x.test/y', '--drop-pending', '--replace']))
      .toEqual({ command: 'set', url: 'https://x.test/y', dropPending: true, replace: true });
    for (const argv of [[], ['delete'], ['peek', '--url', 'https://x.test'], ['set', '--url'], ['set', '--url', 'http://x.test']]) {
      expect(() => parsePaymentsBotWebhookArgs(argv)).toThrow();
    }
  });

  it('asks only for messages and refuses a weak secret', () => {
    expect(paymentsBotWebhookBody({ url: URL_DEFAULT, secret: 'a'.repeat(16), dropPending: false }))
      .toEqual({ url: URL_DEFAULT, secret_token: 'a'.repeat(16), allowed_updates: ['message', 'edited_message', 'callback_query'], drop_pending_updates: false });
    expect(() => paymentsBotWebhookBody({ url: URL_DEFAULT, secret: 'short', dropPending: false })).toThrow(/TELEGRAM_PAYMENTS_BOT_WEBHOOK_SECRET/);
  });

  it('does not take over another address or peek past a webhook', () => {
    const other = { url: 'https://other.test/hook' };
    expect(() => assertWebhookReplaceable(other, { url: URL_DEFAULT, replace: false })).toThrow(/--replace/);
    expect(() => assertWebhookReplaceable(other, { url: URL_DEFAULT, replace: true })).not.toThrow();
    expect(() => assertWebhookReplaceable({ url: URL_DEFAULT }, { url: URL_DEFAULT, replace: false })).not.toThrow();
    expect(() => assertWebhookReplaceable({ url: '' }, { url: URL_DEFAULT, replace: false })).not.toThrow();
    expect(() => assertPeekPossible(other)).toThrow();
    expect(() => assertPeekPossible({ url: '' })).not.toThrow();
  });

  it('prints ids and the masked message only', () => {
    const lines = describePeekedUpdates([
      { message: { chat: { id: -5, type: 'group' }, from: { id: 700, is_bot: true, username: 'service_bot' }, text: BEEPUL_MESSAGE } },
      { edited_message: { chat: { id: -5, type: 'group' }, from: { id: 42, is_bot: false, first_name: 'Secret' } } },
      { my_chat_member: {} },
    ]);
    expect(lines[0]).toBe('message · chat -5 (group) · sender 700 · is_bot true · @service_bot');
    expect(lines.slice(-3)).toEqual(['edited message · chat -5 (group) · sender 42 · is_bot false · @-', '  (no text)', '(an update that is not a message)']);
    expect(lines.join('\n')).not.toMatch(/Vymyshlen|Klientov|Secret|0003|11246/);
    expect(describePeekedUpdates([])).toEqual(['No waiting messages.']);
  });
});
