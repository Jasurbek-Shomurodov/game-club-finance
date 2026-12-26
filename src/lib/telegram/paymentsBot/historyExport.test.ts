import { describe, expect, it } from 'vitest';
import { paymentCalendar } from '../../calculations/paymentDays';
import { asParts, CLICK_ID, clickText, exported, exportFile, PERSON_ID, PRIVATE, sampleMessages } from './__tests__/exportFile';
import { BEEPUL_MESSAGE, CLICK_MESSAGE, PAYME_MESSAGE } from './__tests__/messages';
import { historyDays, readGroupExport, readHistory, totalOf } from './historyExport';
import { readPaymentMessage } from './read';

const historyOf = (messages: unknown[]) => readHistory(readGroupExport(exportFile(messages)).messages);

describe('a Telegram Desktop export', () => {
  it('names the group by the id bots see', () => {
    expect(readGroupExport(exportFile([]))).toEqual({ chatId: -1001234567890, title: 'Pixel Click', messages: [] });
    expect(readGroupExport(exportFile([], { type: 'public_supergroup' })).chatId).toBe(-1001234567890);
    expect(readGroupExport(exportFile([], { type: 'private_group', id: 55 })).chatId).toBe(-55);
  });

  it('is refused, without a word of it, when it is not one group\'s', () => {
    const wrong = [
      '', '{oops Klientov', 'null', '[]', '5', '"Klientov"', '{}', exportFile([], { type: 'personal_chat', name: 'Vymyshlen Klientov' }), exportFile([], { type: 'bot_chat' }),
      exportFile([], { type: 'private_channel' }), exportFile([], { id: 'Klientov' }), exportFile([], { id: -5 }), exportFile([], { messages: 'Klientov' }),
      JSON.stringify({ personal_information: { first_name: 'Vymyshlen' }, chats: { list: [] } }),
    ];
    for (const content of wrong) {
      let message = '';
      try { readGroupExport(content); } catch (error) { message = (error as Error).message; }
      expect(message, content).not.toBe('');
      for (const secret of PRIVATE) expect(message).not.toContain(secret);
    }
  });

  it('reads a text written as a list of parts as the same text', () => {
    for (const text of [CLICK_MESSAGE, clickText('5500000009', '04')]) {
      const [whole, parts] = [text, asParts(text)].map((written) => historyOf([exported(written, { id: 9 })]).senders[0].payments);
      expect(parts).toEqual(whole);
      expect(whole).toHaveLength(1);
    }
    const [first] = readGroupExport(exportFile([exported(['a', { type: 'bold', text: 'b' }, 5, null, { type: 'x' }, 'c'])])).messages;
    expect(first.text).toBe('abc');
  });

  it('gives every service\'s payment as the webhook reads it', () => {
    for (const text of [CLICK_MESSAGE, PAYME_MESSAGE, BEEPUL_MESSAGE]) {
      const { paymentId, amount, paidAt, serviceNumber } = readPaymentMessage(text);
      expect(historyOf([exported(text, { id: 77 })]).senders[0].payments).toEqual([{ payment_id: paymentId, amount, paid_at: paidAt, service_number: serviceNumber, message_id: 77 }]);
    }
  });

  it('has each payment once per sender, and counts what it did not read by shape', () => {
    const { senders, unread } = historyOf(sampleMessages());
    expect(senders).toEqual([expect.objectContaining({ senderId: CLICK_ID, service: 'click', repeated: 1, conflicting: 1 })]);
    expect(senders[0].payments.map(({ payment_id: id, amount }) => [id, amount])).toEqual([['5500000001', 400_000], ['5500000002', 50_000], ['5500000003', 7_000], ['5500000004', 400_000]]);
    expect(totalOf(senders[0].payments)).toEqual({ count: 4, total: 857_000 });
    // The refund and the photo of the bot, and a person's message that looks like a payment; not the other chatter.
    expect(unread.reduce((sum, { count }) => sum + count, 0)).toBe(3);
    expect(unread).toContainEqual({ shape: '(no text)', count: 1 });
  });

  it('keeps the same payment id of two senders apart, and never gives a sender\'s name', () => {
    const { senders } = historyOf([
      exported(CLICK_MESSAGE), exported(CLICK_MESSAGE, { from: 'Vymyshlen Klientov', from_id: `user${PERSON_ID}` }), exported(CLICK_MESSAGE, { from: null, from_id: null }), exported(CLICK_MESSAGE, { from_id: 'channel7' }),
    ]);
    expect(senders.map(({ senderId, service }) => [senderId, service])).toEqual([[CLICK_ID, 'click'], [PERSON_ID, null]]);
    expect(JSON.stringify(senders)).not.toMatch(/Vymyshlen|Klientov/);
  });

  it('gives nothing private in any part', () => {
    const { senders, unread } = historyOf(sampleMessages());
    for (const secret of PRIVATE.filter((item) => item !== '0001')) expect(JSON.stringify([senders, unread])).not.toContain(secret);
    expect(JSON.stringify(unread)).not.toMatch(/\d{2,}/);
  });

  it('leaves out messages that are not what Telegram writes', () => {
    expect(readGroupExport(exportFile([null, 5, 'text', [], {}, { type: 'message' }, { type: 'message', id: 'x' }, exported(5), exported({ a: 1 })])).messages.map(({ text }) => text)).toEqual(['', '']);
    expect(historyOf([exported(CLICK_MESSAGE, { from_id: 'user-1' }), exported(CLICK_MESSAGE, { from_id: 'user1e9' })]).senders).toEqual([]);
  });

  it('puts payments on the days /payments counts by', () => {
    const [{ payments }] = historyOf(sampleMessages()).senders;
    expect(historyDays(payments, paymentCalendar(6, { counts: [], saves: [] }, new Date('2026-12-26T00:00:00Z')))).toEqual([{ date: '2026-12-02', count: 3, total: 457_000 }, { date: '2026-12-03', count: 1, total: 400_000 }]);
    // Closed at 23:00: what came at 23:30 and at night is the next day's.
    expect(historyDays(payments, paymentCalendar(6, { counts: [], saves: [{ date: '2026-12-02', created_at: '2026-12-02T18:00:00Z' }] }, new Date('2026-12-26T00:00:00Z'))))
      .toEqual([{ date: '2026-12-02', count: 1, total: 400_000 }, { date: '2026-12-03', count: 3, total: 457_000 }]);
  });
});
