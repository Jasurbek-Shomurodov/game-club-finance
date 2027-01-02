import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const reads = vi.hoisted(() => ({ entries: vi.fn(), closings: vi.fn() }));
vi.mock('@/lib/repositories/dailyCash', () => ({ fetchDailyCashEntryDates: reads.entries }));
vi.mock('@/lib/supabase/dailyCashCollections', () => ({ fetchDailyCashCollections: reads.closings }));

import { loadMonthCloseReview } from './monthClose';

const db = {} as SupabaseClient;

describe('loadMonthCloseReview', () => {
  beforeEach(() => {
    reads.entries.mockReset().mockResolvedValue(['2026-11-01', '2026-11-02']);
    reads.closings.mockReset().mockResolvedValue([{ date: '2026-11-01' }]);
  });

  it('reads the month\'s own days of the club, and leaves the sides\' figures as the page has them', async () => {
    expect(await loadMonthCloseReview(db, 'club-1', '2026-11', { game_club: -5, bar: 10 }))
      .toEqual({ notClosed: [[2, 2]], withoutEntry: [[3, 30]], overdrawn: [{ source: 'game_club', amount: 5 }] });
    const [, club, days] = reads.entries.mock.calls[0];
    expect([club, days.length, days[0], days[29]]).toEqual(['club-1', 30, '2026-11-01', '2026-11-30']);
    expect(reads.closings).toHaveBeenCalledWith(db, 'club-1', '2026-11-01', '2026-11-30');
  });

  it('fails when a read does, so the question is never asked without what it should say', async () => {
    reads.closings.mockRejectedValue(new Error('down'));
    await expect(loadMonthCloseReview(db, 'club-1', '2026-11', { game_club: 0, bar: 0 })).rejects.toThrow('down');
  });
});
