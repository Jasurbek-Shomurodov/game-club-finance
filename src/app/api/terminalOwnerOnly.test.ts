import { describe, expect, it } from 'vitest';
import { exchangeErrorCode, exchangeErrorResponse } from './exchanges/errors';
import { expenseErrorCode, expenseErrorResponse } from './expenses/errors';
import { salaryErrorCode, salaryErrorResponse } from './salaries/errors';

/** What the 262 trigger raises: its text names a club owner, as other refusals do, so the hint decides. */
const refusal = { code: '42501', message: 'Only a club owner can spend Terminal money.', hint: 'terminal_owner_only' };

describe('a refused Terminal payment has a code of its own (262)', () => {
  it.each([
    ['expenses', expenseErrorCode, expenseErrorResponse],
    ['salaries', salaryErrorCode, salaryErrorResponse],
    ['exchanges', exchangeErrorCode, exchangeErrorResponse],
  ] as const)('%s', (_route, codeOf, responseOf) => {
    expect(codeOf(refusal)).toBe('TERMINAL_OWNER_ONLY');
    expect(codeOf({ code: '42501', message: 'permission denied', hint: null })).toBe('FORBIDDEN');
    expect(responseOf('TERMINAL_OWNER_ONLY').status).toBe(403);
  });
});
