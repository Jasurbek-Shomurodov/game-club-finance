import { expect, it } from 'vitest';
import { paymentsAdminUserId } from './config';

it('accepts one Telegram user id and nothing else', () => {
  expect(paymentsAdminUserId({ TELEGRAM_PAYMENTS_ADMIN_USER_ID: ' 42 ' })).toBe(42);
  for (const value of [undefined, '', '0', '-42', '4 2', '42,43', '1'.repeat(16)]) {
    expect(paymentsAdminUserId({ TELEGRAM_PAYMENTS_ADMIN_USER_ID: value })).toBeNull();
  }
});
