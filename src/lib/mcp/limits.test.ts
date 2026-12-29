import { describe, expect, it } from 'vitest';
import { createAgentLimits, createRequestLimit } from './limits';

describe('createAgentLimits', () => {
  it('lets so many reads run at a time, gives a failed one\'s place back, and so many questions a minute per account', async () => {
    let time = 0;
    let running = 0;
    let most = 0;
    const limited = createAgentLimits({ perMinute: 5, concurrent: 2, now: () => time });
    const read = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return 'ok';
    };
    await expect(limited('u1', async () => { throw new Error('db'); })).rejects.toThrow('db');
    expect(await Promise.all([1, 2, 3, 4].map(() => limited('u1', read)))).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(most).toBe(2);
    await expect(limited('u1', read)).rejects.toThrow(/at most 5/);
    expect(await limited('u2', read)).toBe('ok');
    time = 60_001;
    expect(await limited('u1', read)).toBe('ok');
  });

  it('is 30 questions a minute unless told otherwise', async () => {
    const limited = createAgentLimits({ now: () => 0 });
    for (let question = 0; question < 30; question += 1) await limited('u1', async () => question);
    await expect(limited('u1', async () => 30)).rejects.toThrow(/at most 30/);
  });
});

describe('createRequestLimit', () => {
  it('counts 120 requests a minute per account, then says how long to wait', () => {
    let time = 1_000;
    const count = createRequestLimit({ now: () => time });
    for (let request = 0; request < 120; request += 1) expect(count('u1')).toBe(0);
    expect(count('u1')).toBe(60);
    expect(count('u2')).toBe(0);
    time += 45_500;
    expect(count('u1')).toBe(15);
    // Refused requests are not counted, so waiting that long is enough.
    time += 15_000;
    expect(count('u1')).toBe(0);
  });
});
