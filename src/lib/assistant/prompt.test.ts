import { describe, expect, it } from 'vitest';
import { ASSISTANT_SYSTEM_PROMPT } from './prompt';

describe('ASSISTANT_SYSTEM_PROMPT', () => {
  it('defines income, expenses and profit per side and never as one combined figure', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Game club income = computers + PlayStation + new customer debts');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Game club profit = game club income - game club expenses');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Bar profit = bar sales - bar cost - bar expenses');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Never add the two sides together');
    // The old combined definitions are gone.
    expect(ASSISTANT_SYSTEM_PROMPT).not.toMatch(/^- Income =/m);
    expect(ASSISTANT_SYSTEM_PROMPT).not.toMatch(/^- Profit = income/m);
    expect(ASSISTANT_SYSTEM_PROMPT).not.toContain('bar sales + new customer debts');
  });

  it('names the dataset keys it explains and the rows the money dataset really has', () => {
    for (const key of ['gameClubProfit', 'barProfit']) expect(ASSISTANT_SYSTEM_PROMPT).toContain(key);
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('There is no total row');
    expect(ASSISTANT_SYSTEM_PROMPT).not.toContain('gameClub, bar and total');
  });

  it('says the money dataset counts only expenses that left the till', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("The money dataset's expenses are only what left the till");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('owner reserve or in dollars');
  });
});
