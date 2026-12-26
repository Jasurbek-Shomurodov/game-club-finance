import { describe, expect, it } from 'vitest';
import { ASSISTANT_SYSTEM_PROMPT, assistantContextPrompt } from './prompt';

describe('ASSISTANT_SYSTEM_PROMPT', () => {
  it('defines income, expenses and profit per side and never as one combined figure', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Game club income = computers + PlayStation + new customer debts');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Game club profit = game club income - game club expenses');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Bar profit = bar sales - bar cost - bar expenses');
    // The bar's three figures by the names every screen uses.
    for (const name of ['"Bar profit"', '"Bar left for <period>"', '"In the bar till now"']) expect(ASSISTANT_SYSTEM_PROMPT).toContain(name);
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

  it('explains shortages charged to staff and repaid from salary, and says neither is cash (228, AI-R24)', () => {
    for (const key of ['barChargedToStaff', 'gameClubSalaryRepaidShortages', 'barSalaryRepaidShortages']) expect(ASSISTANT_SYSTEM_PROMPT).toContain(key);
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('barCost is already net of it');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('Neither is cash');
  });

  it('names the day the bar till counts from (230)', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('everything since 1 December 2026');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('plus the bar profit the owner carried over from November 2026');
  });

  it('says the money dataset counts only expenses that left the till', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("The money dataset's expenses are only what left the till");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('owner reserve or in dollars');
  });
});

describe('assistantContextPrompt', () => {
  it('explains the QR payments only for a club with the QR field: every other one is told nothing new', () => {
    const context = (hasQr: boolean) => assistantContextPrompt({ clubName: 'Square', businessToday: '2026-12-26', locale: 'en', datasets: ['money'], hasQr });
    expect(ASSISTANT_SYSTEM_PROMPT + context(false)).not.toMatch(/QR|qr[A-Z]/);
    expect(context(true).startsWith(`${context(false)}\n`)).toBe(true);
    for (const words of ['qrPayments', 'qrCollected', 'name it "Terminal + QR"']) expect(context(true)).toContain(words);
  });
});
