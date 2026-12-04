import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  closedBusinessDates,
  REPORT_CATCH_UP_DAYS,
  scheduledReportCandidates,
  scheduledReportDueAt,
  settledScheduledDates,
} from './reportSchedule';

/** Tashkent wall-clock time (UTC+05:00) as a Date. */
function tashkent(isoLocal: string): Date {
  return new Date(`${isoLocal}+05:00`);
}

describe('scheduledReportDueAt', () => {
  it('is 08:00 Tashkent of the next day for a club whose day starts at 08:00', () => {
    expect(scheduledReportDueAt('2026-12-03', 8)).toEqual(tashkent('2026-12-04T08:00:00'));
  });

  it('is never before 08:00 for a club whose day starts earlier', () => {
    expect(scheduledReportDueAt('2026-12-03', 6)).toEqual(tashkent('2026-12-04T08:00:00'));
    expect(scheduledReportDueAt('2026-12-03', 0)).toEqual(tashkent('2026-12-04T08:00:00'));
  });

  it('is a day later for a club whose day starts after 08:00', () => {
    expect(scheduledReportDueAt('2026-12-03', 10)).toEqual(tashkent('2026-12-05T08:00:00'));
  });
});

describe('scheduledReportCandidates', () => {
  it(`looks back ${REPORT_CATCH_UP_DAYS} business days`, () => {
    expect(REPORT_CATCH_UP_DAYS).toBe(3);
  });

  describe('a club whose day starts at 08:00', () => {
    it('still offers the day before at 07:59', () => {
      expect(scheduledReportCandidates(tashkent('2026-12-04T07:59:00'), 8))
        .toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    });

    it('makes yesterday the primary date from 08:00', () => {
      expect(scheduledReportCandidates(tashkent('2026-12-04T08:00:00'), 8))
        .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
      expect(scheduledReportCandidates(tashkent('2026-12-04T09:00:00'), 8))
        .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    });

    it('keeps yesterday until the next day\'s 08:00', () => {
      expect(scheduledReportCandidates(tashkent('2026-12-05T07:00:00'), 8))
        .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
      expect(scheduledReportCandidates(tashkent('2026-12-05T07:59:59'), 8))
        .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
      expect(scheduledReportCandidates(tashkent('2026-12-05T08:00:00'), 8))
        .toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    });
  });

  it('holds yesterday until 08:00 for a club whose day starts at 06:00', () => {
    expect(scheduledReportCandidates(tashkent('2026-12-04T07:00:00'), 6))
      .toEqual(['2026-12-01', '2026-12-02']);
    expect(scheduledReportCandidates(tashkent('2026-12-04T08:00:00'), 6))
      .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('reports the day before yesterday at 08:00 for a club whose day starts at 10:00', () => {
    expect(scheduledReportCandidates(tashkent('2026-12-05T07:59:00'), 10))
      .toEqual(['2026-12-01', '2026-12-02']);
    expect(scheduledReportCandidates(tashkent('2026-12-05T08:00:00'), 10))
      .toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    // From 10:00 the club is on 5 December, yet 4 December is not due until the next 08:00.
    expect(scheduledReportCandidates(tashkent('2026-12-05T10:00:00'), 10))
      .toEqual(['2026-12-02', '2026-12-03']);
  });
});

interface RecordedQuery {
  table: string;
  select?: string;
  eq: Array<[string, unknown]>;
  in: Array<[string, unknown[]]>;
}

function fakeClient(result: { data: unknown; error: unknown }) {
  const queries: RecordedQuery[] = [];
  const client = {
    from(table: string) {
      const query: RecordedQuery = { table, eq: [], in: [] };
      queries.push(query);
      const builder = {
        select(columns: string) { query.select = columns; return builder; },
        eq(column: string, value: unknown) { query.eq.push([column, value]); return builder; },
        in(column: string, values: unknown[]) { query.in.push([column, values]); return builder; },
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, queries };
}

const CLUB_ID = '290c5c33-9dfa-464a-a072-ef5a231f5308';

describe('closedBusinessDates', () => {
  it('returns the dates with a daily cash entry of that club', async () => {
    const { client, queries } = fakeClient({ data: [{ date: '2026-12-02' }], error: null });

    const closed = await closedBusinessDates(client, CLUB_ID, ['2026-12-02', '2026-12-03']);

    expect([...closed]).toEqual(['2026-12-02']);
    expect(queries).toEqual([{
      table: 'daily_cash_entries',
      select: 'date',
      eq: [['club_id', CLUB_ID]],
      in: [['date', ['2026-12-02', '2026-12-03']]],
    }]);
  });

  it('throws when the read fails', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'down' } });
    await expect(closedBusinessDates(client, CLUB_ID, ['2026-12-03'])).rejects.toEqual({ message: 'down' });
  });

  it('reads nothing for no dates', async () => {
    const { client, queries } = fakeClient({ data: [], error: null });
    expect((await closedBusinessDates(client, CLUB_ID, [])).size).toBe(0);
    expect(queries).toHaveLength(0);
  });
});

describe('settledScheduledDates', () => {
  it('returns the dates whose scheduled report for the target was sent or is in manual review', async () => {
    const { client, queries } = fakeClient({ data: [{ business_date: '2026-12-01' }], error: null });

    const settled = await settledScheduledDates(client, 'main', CLUB_ID, ['2026-12-01', '2026-12-02']);

    expect([...settled]).toEqual(['2026-12-01']);
    expect(queries).toEqual([{
      table: 'telegram_report_deliveries',
      select: 'business_date',
      eq: [['club_id', CLUB_ID], ['target_key', 'main'], ['delivery_key', 'scheduled']],
      in: [['business_date', ['2026-12-01', '2026-12-02']], ['status', ['sent', 'manual_review']]],
    }]);
  });

  it('throws when the read fails', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'down' } });
    await expect(settledScheduledDates(client, 'main', CLUB_ID, ['2026-12-01'])).rejects.toEqual({ message: 'down' });
  });

  it('reads nothing for no dates', async () => {
    const { client, queries } = fakeClient({ data: [], error: null });
    expect((await settledScheduledDates(client, 'main', CLUB_ID, [])).size).toBe(0);
    expect(queries).toHaveLength(0);
  });
});
