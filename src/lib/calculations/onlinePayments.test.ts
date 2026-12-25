import { expect, it } from 'vitest';
import { businessRangeInstants } from '@/lib/utils';
import {
  addPaymentTotals,
  countPaymentFlags,
  coveringRange,
  mixedServiceNumbers,
  totalsOfRange,
  type PaymentTotalsRow,
} from './onlinePayments';

const day = (date: string, startHour = 6) => businessRangeInstants({ from: date, to: date }, startHour);
const row = (range: number, count: number, total: number | string, chat = -1, number: number | null = 7): PaymentTotalsRow => (
  { range, source: 'Click', payment_count: count, total, telegram_chat_id: chat, service_number: number }
);

it('totalsOfRange adds up a range\'s groups and service numbers, and no other range\'s', () => {
  const rows = [row(0, 2, '1000.10'), row(1, 1, 5), row(0, 1, 0.2, -2), row(0, 1, 1, -1, null)];
  expect(totalsOfRange(rows, 0)).toEqual({ count: 4, total: 1001.3 });
  expect(totalsOfRange(rows, 1)).toEqual({ count: 1, total: 5 });
  expect(totalsOfRange(rows, 2)).toEqual({ count: 0, total: 0 });
});

it('countPaymentFlags uses the message\'s own time, or its arrival when it had none', () => {
  const flags = [
    { paid_at: '2026-12-25T10:00:00Z', received_at: '2026-12-27T10:00:00Z' },
    { paid_at: null, received_at: '2026-12-25T11:00:00Z' },
    { paid_at: null, received_at: '2026-12-27T11:00:00Z' },
  ];
  expect(countPaymentFlags(flags, day('2026-12-25'))).toBe(2);
});

it('addPaymentTotals adds to the tiyin', () => {
  expect(addPaymentTotals([{ count: 1, total: 0.1 }, { count: 2, total: 0.2 }])).toEqual({ count: 3, total: 0.3 });
  expect(addPaymentTotals([])).toEqual({ count: 0, total: 0 });
});

it('mixedServiceNumbers names the numbers only of a group that has more than one', () => {
  expect(mixedServiceNumbers([row(0, 1, 1, -1, 7), row(0, 1, 1, -2, 8), row(0, 1, 1, -1, null)])).toEqual([]);
  expect(mixedServiceNumbers([row(0, 1, 1, -1, 9), row(0, 1, 1, -1, 7), row(0, 1, 1, -2, 8)])).toEqual([7, 9]);
});

it('coveringRange spans every range', () => {
  const range = coveringRange([day('2026-12-01'), day('2026-11-30')]);
  expect([range.start, range.end]).toEqual([day('2026-11-30').start, day('2026-12-01').end]);
});
