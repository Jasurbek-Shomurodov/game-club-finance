import { expect, it } from 'vitest';
import { russianCount } from './russianCount';

it('picks the noun by the count', () => {
  const words = [1, 2, 4, 5, 11, 14, 21, 22, 111].map((count) => russianCount(count, 'платёж', 'платежа', 'платежей'));
  expect(words).toEqual(['1 платёж', '2 платежа', '4 платежа', '5 платежей', '11 платежей', '14 платежей', '21 платёж', '22 платежа', '111 платежей']);
});
