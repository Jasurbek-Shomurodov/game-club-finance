import { describe, expect, it } from 'vitest';
import { businessRangeInstants } from '@/lib/utils';
import {
  addPaymentTotals,
  countPaymentFlags,
  coveringRange,
  mixedServiceNumbers,
  sumMonitoredPayments,
  type MonitoredPaymentRow,
} from './onlinePayments';

const day = (date: string, startHour = 6) => businessRangeInstants({ from: date, to: date }, startHour);
const row = (paidAt: string, amount: number | string, chat = -1, number: number | null = 7): MonitoredPaymentRow => (
  { source: 'Click', paid_at: paidAt, amount, telegram_chat_id: chat, service_number: number }
);

describe('sumMonitoredPayments', () => {
  it('counts a payment at 05:59:59 in the day before and one at 06:00 in the new day', () => {
    // Tashkent is UTC+5.
    const rows = [row('2026-12-25T00:59:59Z', 1000), row('2026-12-25T01:00:00+00:00', '2000.50'), row('2026-12-26T00:59:59Z', 0.1)];
    expect(sumMonitoredPayments(rows, day('2026-12-24'))).toEqual({ count: 1, total: 1000 });
    expect(sumMonitoredPayments(rows, day('2026-12-25'))).toEqual({ count: 2, total: 2000.6 });
    expect(sumMonitoredPayments(rows, day('2026-12-26'))).toEqual({ count: 0, total: 0 });
  });

  it('uses midnight for a club that starts its day at 0', () => {
    const rows = [row('2026-12-24T18:59:59Z', 1), row('2026-12-24T19:00:00Z', 2)];
    expect(sumMonitoredPayments(rows, day('2026-12-25', 0))).toEqual({ count: 1, total: 2 });
  });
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
  const at = '2026-12-25T10:00:00Z';
  expect(mixedServiceNumbers([row(at, 1, -1, 7), row(at, 1, -2, 8), row(at, 1, -1, null)])).toEqual([]);
  expect(mixedServiceNumbers([row(at, 1, -1, 9), row(at, 1, -1, 7), row(at, 1, -2, 8)])).toEqual([7, 9]);
});

it('coveringRange spans every range', () => {
  const range = coveringRange([day('2026-12-01'), day('2026-11-30')]);
  expect([range.start, range.end]).toEqual([day('2026-11-30').start, day('2026-12-01').end]);
});
