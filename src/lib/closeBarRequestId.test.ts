import { describe, expect, it } from 'vitest';
import { closeBarRequestId } from './closeBarRequestId';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';

describe('closeBarRequestId', () => {
  it('is a valid UUID, the same for the same state', async () => {
    const id = await closeBarRequestId(CLUB, '2026-12-02', 0, 436_501);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await closeBarRequestId(CLUB.toUpperCase(), '2026-12-02', 0, 436_501)).toBe(id);
  });

  it('differs by club, day, money already collected that day and sum', async () => {
    const ids = await Promise.all([
      closeBarRequestId(CLUB, '2026-12-02', 0, 100),
      closeBarRequestId('00000000-0000-4000-8000-000000000001', '2026-12-02', 0, 100),
      closeBarRequestId(CLUB, '2026-12-03', 0, 100),
      closeBarRequestId(CLUB, '2026-12-02', 100, 100),
      closeBarRequestId(CLUB, '2026-12-02', 0, 200),
    ]);
    expect(new Set(ids).size).toBe(5);
  });
});
