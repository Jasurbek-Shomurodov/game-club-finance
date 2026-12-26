import { describe, expect, it } from 'vitest';
import { closeDayRequestId } from './closeDayRequestId';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';

describe('closeDayRequestId', () => {
  it('is a valid UUID, the same for the same state in any order', async () => {
    const id = await closeDayRequestId('gameClub', CLUB, '2026-12-02', ['a', 'b'], { cash: 100, terminal: 5 });
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await closeDayRequestId('gameClub', CLUB.toUpperCase(), '2026-12-02', ['b', 'a'], { terminal: 5, cash: 100, card: 0 })).toBe(id);
  });

  it('differs by side, club, day, the day\'s collections and each line\'s sum', async () => {
    const ids = await Promise.all([
      closeDayRequestId('gameClub', CLUB, '2026-12-02', [], { cash: 100 }),
      closeDayRequestId('bar', CLUB, '2026-12-02', [], { cash: 100 }),
      closeDayRequestId('gameClub', '00000000-0000-4000-8000-000000000001', '2026-12-02', [], { cash: 100 }),
      closeDayRequestId('gameClub', CLUB, '2026-12-03', [], { cash: 100 }),
      closeDayRequestId('gameClub', CLUB, '2026-12-02', ['a'], { cash: 100 }),
      closeDayRequestId('gameClub', CLUB, '2026-12-02', ['b'], { cash: 100 }),
      closeDayRequestId('gameClub', CLUB, '2026-12-02', [], { terminal: 100 }),
      closeDayRequestId('gameClub', CLUB, '2026-12-02', [], { cash: 200 }),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
