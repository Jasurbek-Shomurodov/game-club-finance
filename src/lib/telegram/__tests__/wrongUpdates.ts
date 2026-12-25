/** What can follow a command and is no club, source or period. */
export const WRONG_WORDS = {
  'a day without its month': '25',
  'a year': '2026',
  'a club nobody has': 'bunker',
  'too many words': 'square click payme uzum сегодня',
  'two clubs': 'square algoritm',
  'an emoji': '🙂',
  'an emoji of several characters': '👨‍👩‍👧‍👦 🇺🇿',
  'another script': '广场 ميدان',
  'signs only': '«» — !!! \\ %_ \'; drop table clubs; --',
  'markup': '<b>square</b> *x* [y](z) {{word}}',
  'a very long word': 'ы'.repeat(4_000),
  'very many words': 'square '.repeat(600),
  'emoji cut at the limit': `a${'🙂'.repeat(500)}`,
  'half a character': 'x\ud83d y\udc00',
  'control characters': '\u0000\u0007\u001b[31m',
} as const;

/** A period, which only /payments takes. */
export const PERIOD_WORDS = {
  'a date': '2 декабря',
  'a written date': '02.12.2026',
  'a range of dates': '1-25 december',
  'a month': 'декабрь',
} as const;

/** Messages a person sends that are no text: none is a command. */
export const NOT_TEXT = {
  photo: { photo: [{ file_id: 'f', width: 1, height: 1 }], caption: '/start square click' },
  sticker: { sticker: { file_id: 'f', emoji: '🙂' } },
  voice: { voice: { file_id: 'f', duration: 1 } },
  video: { video_note: { file_id: 'f' } },
  file: { document: { file_id: 'f' }, caption: '/payments' },
  place: { location: { latitude: 1, longitude: 1 } },
  contact: { contact: { phone_number: '+998000000000', first_name: 'Vymyshlen' } },
  poll: { poll: { id: 'p', question: '?' } },
  joined: { new_chat_members: [{ id: 51, is_bot: false }] },
  left: { left_chat_member: { id: 51, is_bot: false } },
  pinned: { pinned_message: { message_id: 1 } },
  title: { new_chat_title: 'x' },
} as const;

/** Bodies that are not the update Telegram describes. */
export const BROKEN_BODIES: ReadonlyArray<readonly [string, string]> = [
  ['nothing', ''], ['not JSON', '{oops'], ['cut JSON', '{"update_id":1,"message":{"text":"/st'],
  ...([
    null, 0, 'text', true, [], [{ message: {} }], {}, { update_id: 'x' }, { message: null }, { message: 'text' }, { message: [] }, { message: {} },
    { message: { text: '/start square' } }, { message: { chat: null, from: null, text: '/start' } }, { message: { chat: [], from: [], text: [] } },
    { message: { chat: { id: '5', type: 'group' }, from: { id: 42, is_bot: false }, text: '/start square' } },
    { message: { chat: { id: -5, type: 7 }, from: { id: 42 }, text: '/payments' } },
    { message: { chat: { id: -5, type: 'group' }, from: { id: 1e300, is_bot: false }, text: '/start square' } },
    { message: { chat: { id: 42, type: 'private' }, from: { id: 42.5 }, text: '/payments' } },
    { message: { chat: { id: 42, type: 'private' }, from: { id: 42 }, text: { a: 1 } } },
    { message: { chat: { id: -5, type: 'group', title: {} }, from: { id: 700, is_bot: true, first_name: 5 }, message_id: 'x', text: 9 } },
    { edited_message: 5 }, { callback_query: 5 }, { callback_query: { id: 5, from: 'x' } }, { channel_post: { text: '/start' } }, { my_chat_member: {} }, { poll: {} },
    { message: { chat: { id: -5, type: 'group' }, migrate_to_chat_id: 'x', from: { id: 42, is_bot: false } } },
  ].map((body) => [JSON.stringify(body), JSON.stringify(body)] as const)),
];
