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

  const PHOTO = [{ file_id: 'small', width: 90, height: 60 }, { file_id: 'large', width: 1_280, height: 960 }, { file_id: 'middle', width: 320, height: 240 }];

  it('reads a person\'s own photo whose caption calls the bot with "terminal"', () => {
    const photo = (caption?: string, over: Record<string, unknown> = {}) => parse({ from: person, photo: PHOTO, ...(caption === undefined ? {} : { caption }), ...over });
    expect(photo('/terminal 31.12.2026')).toEqual({
      kind: 'terminalPhoto', chatId: -100_500, messageId: 5, telegramUserId: 42, botName: null, fileId: 'large', words: '31.12.2026',
    });
    expect(photo('/Terminal')).toMatchObject({ kind: 'terminalPhoto', botName: null, words: '' });
    expect(photo('/terminal@Hoggish_Hisobchi_Bot\n31.12.2026')).toMatchObject({ botName: 'hoggish_hisobchi_bot', words: '31.12.2026' });
    expect(photo('@hoggish_hisobchi_bot terminal вчера')).toMatchObject({ botName: 'hoggish_hisobchi_bot', words: 'вчера' });
    for (const caption of [undefined, '', '31.12.2026', '/terminals', 'terminal 31.12.2026', '/payments', '@hoggish_hisobchi_bot 31.12.2026', 'фото /terminal']) expect(photo(caption), caption).toBeNull();
    // Not their own, not new, not a photo, or nobody to approve it.
    expect(photo('/terminal', { forward_origin: { type: 'user' } })).toBeNull();
    expect(photo('/terminal', { via_bot: bot })).toBeNull();
    expect(photo('/terminal', { chat: { id: 42, type: 'private' } })).toBeNull();
    expect(photo('/terminal', { photo: [] })).toBeNull();
    // Sent in the group's own name by an anonymous administrator: read, with Telegram's sender for the group, so only an administrator can approve it.
    const unnamed = { from: { id: 1_087_968_824, is_bot: true, first_name: 'Group' }, sender_chat: group };
    expect(photo('/terminal 31.12.2026', unnamed)).toMatchObject({ kind: 'terminalPhoto', telegramUserId: 1_087_968_824, words: '31.12.2026' });
    expect(photo('/terminal', { ...unnamed, sender_chat: { id: -100_9, type: 'channel' } })).toBeNull();
    expect(parse({ from: person, photo: PHOTO, caption: '/terminal', edit_date: 9 }, 'edited_message')).toBeNull();
    expect(parse({ from: person, text: '/terminal 31.12.2026' })).toBeNull();
    // A bot's photo is a service's message as before.
    expect(parse({ photo: PHOTO, caption: '/terminal' })).toMatchObject({ kind: 'bot', text: '/terminal' });
  });

  it('reads a press of the terminal buttons in a group, and no other', () => {
    const id = '0b9c1c9e-3f5d-4a51-9a57-0123456789ab';
    const press = (over: Record<string, unknown> = {}, message: Record<string, unknown> = {}) => parsePaymentsBotUpdate({
      update_id: 1, callback_query: { id: 'q1', from: { ...person, last_name: 'One\n' }, data: `tr:a:${id}`, message: { message_id: 6, chat: group, text: 'Сумма', ...message }, ...over },
    });
    expect(press()).toEqual({
      kind: 'terminalDecision', callbackId: 'q1', chatId: -100_500, messageId: 6, telegramUserId: 42, personName: 'Admin One', decision: 'approved', photoId: id, text: 'Сумма',
    });
    expect(press({ data: `tr:d:${id}` }, { text: undefined })).toMatchObject({ decision: 'denied', text: null });
    expect(press({ data: `tr:w:${id}` })).toMatchObject({ decision: 'withdrawn', photoId: id });
    expect(press({ from: { id: 42, is_bot: false, username: 'pixel' } })).toMatchObject({ personName: 'pixel' });
    for (const data of [undefined, '', 'v1:yes:x', `tr:x:${id}`, 'tr:a:', 'tr:a:1', `tr:a:${id}0`]) expect(press({ data }), data).toBeNull();
    expect(press({ from: bot })).toBeNull();
    expect(press({ message: undefined })).toBeNull();
    expect(press({}, { chat: { id: 42, type: 'private' } })).toBeNull();
  });
});
