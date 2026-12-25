import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { exportFile, PRIVATE, sampleMessages } from './__tests__/exportFile';
import { readGroupExport, readHistory } from './historyExport';
import { describeHistory, gitCheckoutOf, importHistory, parseClosings, parseHistoryImportArgs } from './historyImport';

const NO_CLOSES = { counts: [], saves: [] };

describe('the command line', () => {
  it('only reads unless told to save', () => {
    expect(parseHistoryImportArgs(['a.json', 'b.json'])).toEqual({ files: ['a.json', 'b.json'], apply: false, closings: null, startHour: 6 });
    expect(parseHistoryImportArgs(['--closings', 'c.json', 'a.json', '--start-hour', '0'])).toEqual({ files: ['a.json'], apply: false, closings: 'c.json', startHour: 0 });
    expect(parseHistoryImportArgs(['a.json', '--apply'])).toMatchObject({ files: ['a.json'], apply: true });
  });

  it.each([[[]], [['--apply']], [['a.json', '--aply']], [['a.json', '--start-hour', '24']], [['a.json', '--start-hour']], [['a.json', '--closings']], [['a.json', '--apply', '--closings', 'c.json']], [['a.json', '--apply', '--start-hour', '6']]])(
    'refuses %j', (argv) => expect(() => parseHistoryImportArgs(argv)).toThrow(/^Usage/));

  it('finds the git checkout a file is in, a worktree too', () => {
    const has = (...paths: string[]) => (path: string) => paths.includes(path);
    expect(gitCheckoutOf('/home/me/repo/data/result.json', has('/home/me/repo/.git'))).toBe('/home/me/repo');
    expect(gitCheckoutOf('/home/me/export/result.json', has('/home/me/repo/.git'))).toBeNull();
    expect(gitCheckoutOf('/result.json', has('/.git'))).toBe('/');
  });
});

describe('the closings file', () => {
  it('is what the runbook\'s query gives', () => {
    const file = { startHour: 5, counts: [{ date: '2026-12-02', counted_from: '2026-12-01T18:00:00+00:00', counted_until: '2026-12-02T18:00:00+00:00' }], saves: [{ date: '2026-12-01', created_at: '2026-12-01T18:00:00+00:00' }] };
    expect(parseClosings(JSON.stringify(file))).toEqual(file);
    expect(parseClosings('{"counts": [], "saves": []}').startHour).toBeNull();
  });

  it.each(['', 'null', '[]', '{}', '{"counts": []}', '{"counts": [], "saves": [{"date": "01.12.2026", "created_at": "2026-12-01T18:00:00Z"}]}', '{"counts": [], "saves": [{"date": "2026-12-01"}]}', '{"counts": [], "saves": [null]}', '{"startHour": 24, "counts": [], "saves": []}'])(
    'refuses %s', (content) => expect(() => parseClosings(content)).toThrow('closings file'));
});

describe('what a dry run prints', () => {
  const group = readGroupExport(exportFile(sampleMessages()));
  const print = (closes: Parameters<typeof describeHistory>[2]) => describeHistory(group, readHistory(group.messages), closes, 6);

  it('has the group, the span, the sources and their days, and the unread messages by shape', () => {
    const lines = print({ counts: [], saves: [{ date: '2026-12-02', created_at: '2026-12-02T19:00:00Z' }] });
    expect(lines[0]).toMatch(/^Group "Pixel Click" \(-1001234567890\): 11 messages, 2026-12-\d\d \d\d:\d\d to 2026-12-\d\d \d\d:\d\d$/);
    expect(lines.slice(1, 6)).toEqual([
      '  Click (sender 700001): 4 payments, 857 000 UZS',
      '    1 messages repeat a payment and are left out',
      '    1 messages repeat a payment id with another amount or time: the first one is taken',
      '    2026-12-02  2 payments, 450 000 UZS  (until 2026-12-03 00:00, closed)',
      '    2026-12-03  2 payments, 407 000 UZS  (until 2026-12-04 06:00, no closing known: normal business day)',
    ]);
    expect(lines[6]).toBe('  Not read as payments: 3 messages, by masked shape:');
    expect(print(NO_CLOSES)[4]).toBe('    2026-12-02  3 payments, 457 000 UZS  (until 2026-12-03 06:00, no closing known: normal business day)');
  });

  it('has no name, phone, card or message in it', () => {
    const text = print(NO_CLOSES).join('\n');
    for (const secret of PRIVATE) expect(text.replaceAll('700001', '')).not.toContain(secret);
    expect(describeHistory({ ...group, messages: [] }, readHistory([]), NO_CLOSES, 6)).toEqual(['Group "Pixel Click" (-1001234567890): 0 messages', '  No payments found.', '  Not read as payments: 0 messages']);
  });
});

it('importHistory stops where the database refuses, without the details of a row', async () => {
  const answers: unknown[] = [{ data: [{ status: 'imported', saved: 500, already_saved: 0, conflicting: 0 }], error: null }, { data: [{ status: 'not_linked', saved: 0, already_saved: 0, conflicting: 0 }], error: null }];
  const sizes: number[] = [];
  const db = { rpc: async (_name: string, args: { p_payments: unknown[] }) => { sizes.push(args.p_payments.length); return answers.shift(); } } as unknown as SupabaseClient;
  const payments = Array.from({ length: 1_100 }, (_, index) => ({ payment_id: `id${10_000 + index}`, amount: 1, paid_at: '2026-12-02T10:00:00.000Z', service_number: null, message_id: index }));
  await expect(importHistory(db, -5, 7, payments)).rejects.toThrow('not linked');
  expect(sizes).toEqual([500, 500]);
  answers.push({ data: null, error: { message: 'violates check', details: 'Failing row contains (Klientov)' } });
  await expect(importHistory(db, -5, 7, payments.slice(0, 1))).rejects.toThrow(/^payments_bot_import failed: violates check$/);
});
