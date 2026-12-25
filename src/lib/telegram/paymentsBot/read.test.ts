import { describe, expect, it } from 'vitest';
import { BEEPUL_MESSAGE, CLICK_MESSAGE, CUSTOMER, PAYME_MESSAGE } from './__tests__/messages';
import { parseWrittenAmount, readPaymentMessage } from './read';

const swap = (from: string, to: string) => readPaymentMessage(CLICK_MESSAGE.replace(from, to));

describe('readPaymentMessage', () => {
  it('reads the three services\' messages', () => {
    expect(readPaymentMessage(CLICK_MESSAGE)).toEqual({
      paymentId: '5500000001', amount: 400_000, paidAt: '2026-12-25T16:15:35.000Z', serviceNumber: 105179, problem: null,
    });
    expect(readPaymentMessage(PAYME_MESSAGE)).toEqual({
      paymentId: '6b0000000000000000000001', amount: 30_000, paidAt: '2026-12-25T16:37:50.000Z', serviceNumber: null, problem: null,
    });
    expect(readPaymentMessage(BEEPUL_MESSAGE)).toEqual({
      paymentId: '01M00000000000000000000001', amount: 50_000, paidAt: '2026-10-29T16:19:41.000Z', serviceNumber: 11246, problem: null,
    });
  });

  it('does not depend on the order of lines, invisible characters or lines it does not know', () => {
    const lines = CLICK_MESSAGE.split('\n');
    expect(readPaymentMessage([lines[0], ...lines.slice(1).reverse()].join('\r\n')).problem).toBeNull();
    expect(readPaymentMessage(`${CLICK_MESSAGE}\n🎉 Спасибо, что вы с нами`).problem).toBeNull();
    expect(readPaymentMessage(CLICK_MESSAGE.replace('🆔 ', '🆔\uFE0F\u200B  ')).paymentId).toBe('5500000001');
    expect(swap('21:15:35 25.12.2026', '25.12.2026, 21:15')).toMatchObject({ paidAt: '2026-12-25T16:15:00.000Z', problem: null });
  });

  it.each(['Успешно оплачена', 'Успешно подтверждено', 'УСПЕШНО ПОДТВЕРЖДЁН.'])('takes "%s" as success', (status) => {
    expect(swap('Успешно подтвержден', status).problem).toBeNull();
  });

  it.each([
    'Не подтвержден', 'Неуспешно', 'Успешно отменен', 'Успешно подтвержден. Отменён', 'Возврат: успешно оплачен', 'Не успешно оплачен',
    'Ошибка', 'Успешно подтвержден, ожидает зачисления', 'Refunded', "To'lov bekor qilindi", 'Тўлов қайтарилди', 'Оплата', 'Подтвержден',
  ])('never counts "%s"', (status) => {
    expect(swap('Успешно подтвержден', status)).toMatchObject({ paymentId: '5500000001', amount: 400_000, problem: 'not_successful' });
  });

  it('lets one word of refund win wherever it stands', () => {
    expect(readPaymentMessage(`↩️ Возврат\n${CLICK_MESSAGE}`).problem).toBe('not_successful');
  });

  it.each(['Кутилов', 'Провалов', 'Возвратов Вымышлен', 'Ошибкина Нет', 'Ни Не', 'Отменова', 'Kutilov Failov', 'Provalova Void', 'Прерванный Сбоев', 'Не Ожидаев', 'КУТИЛОВ'])(
    'does not take the payer\'s name "%s" for a refusal', (name) => {
      for (const line of [`👤 ${name}`, `👤\uFE0F ${name}`, `👤${name}`, `Плательщик: ${name}`, `📛 Имя: ${name}`, `Mijoz: ${name}`]) {
        expect(readPaymentMessage(BEEPUL_MESSAGE.replace(`👤 ${CUSTOMER}`, line)), line).toMatchObject({ amount: 50_000, problem: null });
      }
    });

  it('does not take a surname on a line of nothing but a name for a refusal either', () => {
    for (const line of ['Кутилов Вымышлен', 'Вымышлен Возвратов', '🙂 ПРОВАЛОВА ВЫМЫШЛЕНА', 'Vymyshlen Failov', 'Ошибкин Вымышлен Возвратович']) {
      expect(readPaymentMessage(BEEPUL_MESSAGE.replace(`👤 ${CUSTOMER}`, line)).problem, line).toBeNull();
    }
  });

  it.each([
    '👤 Возврат', '👤 Vymyshlen Klientov ❌ отменен', '👤 Клиент: возврат', 'Плательщик: отказано', '👤 Кутилов\nВозврат', 'Возврат Кутилову', 'Платёж Отклонён',
    'Платеж Просрочен', 'Платёж Приостановлен', 'Платёж Возмещён', 'Payment Failed', 'Оплата Не Прошла', 'Провалов', 'возвратов: 1', "To'lov Bekor Qilindi", 'Статус: Возврат',
  ])('still refuses with "%s"', (line) => {
    expect(readPaymentMessage(BEEPUL_MESSAGE.replace(`👤 ${CUSTOMER}`, line)).problem).toBe('not_successful');
  });

  it('flags a missing, doubled or impossible fact instead of guessing', () => {
    for (const line of CLICK_MESSAGE.split('\n').filter((item) => /🆔|сум|🕓/.test(item))) {
      expect(readPaymentMessage(CLICK_MESSAGE.replace(`${line}\n`, '')).problem).toBe('unparsed');
      expect(readPaymentMessage(CLICK_MESSAGE.replace(line, `${line}\n${line}`)).problem).toBe('unparsed');
    }
    expect(readPaymentMessage(`${CLICK_MESSAGE}\nКомиссия 1 000 сум`)).toMatchObject({ amount: null, problem: 'unparsed' });
    expect(readPaymentMessage(`${CLICK_MESSAGE}\n✅ Успешно подтвержден`).problem).toBe('unparsed');
    expect(swap('25.12.2026', '31.02.2026')).toMatchObject({ paidAt: null, problem: 'unparsed' });
    expect(swap('21:15:35', '24:15:35').paidAt).toBeNull();
    expect(readPaymentMessage('')).toMatchObject({ problem: 'unparsed' });
  });

  it('never takes a phone, a card, a receipt or a name for the payment\'s id', () => {
    for (const id of ['998900000000', '+998900000000', '8600000000000000', '000000******0001', CUSTOMER, 'Klientov', '12345']) {
      expect(swap('5500000001', id)).toMatchObject({ paymentId: null, problem: 'unparsed' });
    }
    expect(readPaymentMessage(PAYME_MESSAGE.replace('🆔 6b0000000000000000000001\n', ''))).toMatchObject({ paymentId: null });
    expect(swap('(105179)', '(998900000000)')).toMatchObject({ serviceNumber: null, problem: null });
  });

  it('never returns a word of the message beside the id', () => {
    expect(JSON.stringify(readPaymentMessage(BEEPUL_MESSAGE))).not.toMatch(/Vymyshlen|Klientov|Primer|0003/);
  });
});

describe('amounts', () => {
  it.each([
    ['400,000.00', 400_000], ['30 000,00', 30_000], ['50 000.00', 50_000], ['1.234.567,89', 1_234_567.89], ['30.000', 30_000], ['30,000', 30_000],
    ['30000', 30_000], ['30000.50', 30_000.5], ['1 000 000', 1_000_000], ['0.50', 0.5], ['500', 500],
  ])('reads %s', (written, amount) => expect(parseWrittenAmount(written)).toBe(amount));

  it.each(['30 00', '1,000,00', '1 000,000', '1,0000', '12.5', '012', '0', '0.00', '1 00 000', '30 000.', '.50', '1000 000', '1000000000000'])(
    'refuses %s', (written) => expect(parseWrittenAmount(written)).toBeNull());

  it.each([
    ['30\u202F000 сўм', 30_000], ["30 000 so'm", 30_000], ['30 000 so‘m', 30_000], ['30 000 UZS', 30_000], ['30 000uzs', 30_000], ['Сумма: 30 000 сум', 30_000], ['Сумма:30 000 сум', 30_000],
    ['-30 000 сум', null], ['− 30 000 сум', null], ['x2 30 000 сум', null], ['21:30 000 сум', null], ['5 400,000.00 сум', null],
    ['Сумма заказа', null], ['30 000 суммарно', null], ['UZS 30 000', null], ['30 000 USD', null],
  ])('finds in "%s"', (line, amount) => {
    expect(swap('🇺🇿 400,000.00 сум', line).amount).toBe(amount);
  });
});
