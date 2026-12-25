import { CLICK_MESSAGE } from './messages';

/** A Telegram Desktop export of a group, as its JSON file is written. Everything in it is invented. */

export const CLICK_ID = 700_001;
export const PERSON_ID = 700_002;
export const EXPORT_GROUP_ID = 1_234_567_890;
/** Names and numbers that must never come out of an export. */
export const PRIVATE = ['Vymyshlen', 'Klientov', 'Kassirov', '0001', '901112233', '8600'];

/** "4 декабря 21:15:35" is ('04', '21:15:35'). */
export const clickText = (id: string, day: string, time = '21:15:35', amount = '400,000.00') => CLICK_MESSAGE
  .replace('5500000001', id).replace('25.12.2026', `${day}.12.2026`).replace('21:15:35', time).replace('400,000.00', amount);

/** The same text as Telegram Desktop writes one with a phone, a card and a bold word in it. */
export function asParts(text: string): Array<string | { type: string; text: string }> {
  const [before, phone, after] = text.split(/(\+998\S+)/);
  const [head, ...rest] = before.split('\n');
  return [{ type: 'bold', text: head }, `\n${rest.join('\n')}`, { type: 'phone', text: phone }, after];
}

let nextId = 1;
export const exported = (text: unknown, over: Record<string, unknown> = {}) => ({
  id: (nextId += 1), type: 'message', date: '2026-12-04T21:15:40', date_unixtime: '1796400940', from: 'CLICKUZ', from_id: `user${CLICK_ID}`, text, text_entities: [], ...over,
});

export const exportFile = (messages: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({
  name: 'Pixel Click', type: 'private_supergroup', id: EXPORT_GROUP_ID, messages, ...over,
});

/** Two business days of Click, a copy, a refund, and people talking. */
export const sampleMessages = () => [
  { id: 1, type: 'service', date: '2026-12-01T10:00:00', date_unixtime: '1796101200', actor: 'Vymyshlen Klientov', actor_id: `user${PERSON_ID}`, action: 'create_group', title: 'Pixel Click', text: '', text_entities: [] },
  exported(clickText('5500000001', '02')),
  exported(asParts(clickText('5500000002', '02', '23:30:00', '50,000.00'))),
  // 02:00 at night: still the 2nd by the club's day.
  exported(clickText('5500000003', '03', '02:00:00', '7,000.00')),
  exported(clickText('5500000004', '03', '12:00:00'), { edited: '2026-12-03T12:01:00', edited_unixtime: '1796281260' }),
  // The same message posted again, and one with the id of another payment.
  exported(clickText('5500000004', '03', '12:00:00')),
  exported(clickText('5500000004', '03', '12:00:00', '1,000.00')),
  exported(clickText('5500000005', '03').replace('Успешно подтвержден', 'Отменён')),
  exported('Vymyshlen Klientov, 901112233', { from: 'Kassirov Vymyshlen', from_id: `user${PERSON_ID}` }),
  exported('перевёл 5 000 сум 8600 0000 0000 0001 в 21:30 04.12.2026', { from: 'Kassirov Vymyshlen', from_id: `user${PERSON_ID}` }),
  exported('Объявление', { from: 'Канал', from_id: 'channel55' }),
  exported('', { photo: 'photos/1.jpg' }),
];
