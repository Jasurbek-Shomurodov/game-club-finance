import { describe, expect, it } from 'vitest';
import { parsePaymentsBotUpdate } from './update';

const group = { id: -100_500, type: 'supergroup', title: 'PIXEL &\nCLICK' };
const bot = { id: 700, is_bot: true, first_name: 'CLICKUZ', username: 'clickuz_bot' };
const person = { id: 42, is_bot: false, first_name: 'Admin' };
const parse = (message: Record<string, unknown>, field = 'message') => (
  parsePaymentsBotUpdate({ update_id: 1, [field]: { message_id: 5, chat: group, from: bot, ...message } })
);

describe('parsePaymentsBotUpdate', () => {
  it('reads a bot\'s message, its edit and its caption', () => {
    expect(parse({ text: 'a' })).toEqual({
      kind: 'bot', serviceId: 700, serviceName: 'CLICKUZ', serviceSearch: 'clickuz\nclickuz_bot', chatId: -100_500, chatTitle: 'PIXEL & CLICK', messageId: 5, editDate: 0, text: 'a',
    });
    expect(parse({ text: 'a', edit_date: 99 }, 'edited_message')).toMatchObject({ kind: 'bot', editDate: 99 });
    expect(parse({ photo: [], caption: 'b' })).toMatchObject({ text: 'b' });
    expect(parse({ photo: [] })).toMatchObject({ kind: 'bot', text: null });
    expect(parse({ text: 'a', from: { id: 701, is_bot: true, first_name: '\u0000 ' } })).toMatchObject({ serviceName: 'Бот 701' });
  });

  it('ignores people\'s messages, anonymous admins, channels, private chats and Telegram\'s notices', () => {
    expect(parse({ from: person, text: 'payment' })).toBeNull();
    expect(parse({ from: { id: 1_087_968_824, is_bot: true, first_name: 'Group' }, sender_chat: group, text: '/start square' })).toBeNull();
    expect(parse({ sender_chat: { id: -100_9, type: 'channel' }, text: 'a' })).toBeNull();
    expect(parse({ chat: { id: 42, type: 'private' }, from: person, text: '/start square' })).toBeNull();
    expect(parse({ new_chat_members: [bot] })).toBeNull();
    for (const update of [null, 'x', {}, { message: null }, { channel_post: { chat: group, text: 'a' } }]) expect(parsePaymentsBotUpdate(update)).toBeNull();
  });

  it('reads /start with its club, and the bot it names', () => {
    expect(parse({ from: person, text: '/start  square  beepul ' })).toEqual({
      kind: 'link', chatId: -100_500, chatTitle: 'PIXEL & CLICK', messageId: 5, telegramUserId: 42, botName: null, words: 'square beepul',
    });
    expect(parse({ from: person, text: '/start@Hoggish_Hisobchi_Bot алгоритм' })).toMatchObject({ botName: 'hoggish_hisobchi_bot', words: 'алгоритм' });
    expect(parse({ from: person, text: '/start' })).toMatchObject({ words: '' });
    expect(parse({ from: person, text: '/start', message_id: 0 })).toMatchObject({ kind: 'link', messageId: null });
    expect(parse({ from: person, text: '/started square' })).toBeNull();
    expect(parse({ from: person, text: '/start square', forward_origin: { type: 'user' } })).toBeNull();
    expect(parse({ from: person, text: '/start square', via_bot: bot })).toBeNull();
    expect(parse({ from: person, text: '/start square', edit_date: 9 }, 'edited_message')).toBeNull();
    expect(parse({ text: '/start square' })).toMatchObject({ kind: 'bot' });
  });

  it('reads /payments as it was written', () => {
    expect(parse({ from: person, text: '/payments@Hoggish_Hisobchi_Bot  1-25 декабря' })).toEqual({
      kind: 'payments', chatId: -100_500, messageId: 5, telegramUserId: 42, botName: 'hoggish_hisobchi_bot', text: '/payments@Hoggish_Hisobchi_Bot  1-25 декабря',
    });
    for (const text of ['/payment', '/paymentsx', 'payments', '/help']) expect(parse({ from: person, text }), text).toBeNull();
    const anonymous = { from: { id: 1_087_968_824, is_bot: true, first_name: 'Group' }, sender_chat: group };
    expect(parse({ ...anonymous, text: '/payments вчера' })).toMatchObject({ kind: 'payments', telegramUserId: null, text: '/payments вчера' });
    // What else an anonymous administrator writes is no bot's message; a channel or another group is no administrator.
    expect(parse({ ...anonymous, text: 'payment' })).toBeNull();
    expect(parse({ ...anonymous, text: '/payments', edit_date: 9 }, 'edited_message')).toBeNull();
    expect(parse({ ...anonymous, sender_chat: { id: -100_9, type: 'channel' }, text: '/payments' })).toBeNull();
    // A bot's own words never start an answer.
    expect(parse({ text: '/payments' })).toMatchObject({ kind: 'bot' });
    expect(parse({ from: person, text: '/payments', forward_origin: { type: 'user' } })).toBeNull();
    expect(parse({ from: person, text: '/payments', edit_date: 9 }, 'edited_message')).toBeNull();
  });

  it('follows a group to its new id, told from either side', () => {
    const moved = { kind: 'migration', oldChatId: -77, newChatId: -100_500 };
    expect(parse({ chat: { id: -77, type: 'group' }, migrate_to_chat_id: -100_500 })).toEqual(moved);
    expect(parse({ migrate_from_chat_id: -77 })).toEqual(moved);
  });
});
