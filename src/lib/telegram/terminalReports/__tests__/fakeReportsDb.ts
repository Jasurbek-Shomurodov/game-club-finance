import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

/**
 * The two terminal report tables and `clubs` in memory, with just the calls
 * the bot makes: insert, update and select with eq/gte/in/order, the unique
 * message, the count, and a reading's photo joined to it, and the database
 * function that approves a photo. `failing` names the calls that fail
 * ("table.insert", "table.update", "table.select", "rpc name").
 */
export function fakeReportsDb({ clubs = [{ id: 'sq', business_day_start_hour: 6 }], photos = [], readings = [] }: { clubs?: Row[]; photos?: Row[]; readings?: Row[] } = {}) {
  const tables: Record<string, Row[]> = { clubs, terminal_report_photos: photos, terminal_report_readings: readings };
  const failing = new Set<string>();
  const calls: string[] = [];
  let next = 1;

  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let action: 'select' | 'insert' | 'update' = 'select';
    let values: Row = {};
    let added: Row[] = [];
    let counts = false;
    let newestFirst = false;
    const valueOf = (row: Row, column: string) => {
      const [joined, field] = column.split('.');
      return field ? (row[joined] as Row)[field] : row[column];
    };
    const joinedRows = () => (table === 'terminal_report_readings'
      ? tables[table].map((row) => ({ ...row, terminal_report_photos: tables.terminal_report_photos.find(({ id }) => id === row.photo_id) }))
      : tables[table]);
    const run = (): { data: Row[] | null; count?: number; error: { code: string; message: string } | null } => {
      calls.push(`${table}.${action}`);
      if (failing.has(`${table}.${action}`)) return { data: null, error: { code: '57P01', message: 'Failing row contains (secret)' } };
      if (action === 'insert') {
        if (table === 'terminal_report_photos' && added.some((row) => tables[table].some((old) => old.chat_id === row.chat_id && old.message_id === row.message_id))) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } };
        }
        const rows = added.map((row) => ({ id: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`, created_at: new Date().toISOString(), ...row }));
        tables[table].push(...rows);
        return { data: rows, error: null };
      }
      const rows = joinedRows().filter((row) => filters.every((fits) => fits(row)));
      if (action === 'update') rows.forEach((row) => Object.assign(row, values));
      if (newestFirst) rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return counts ? { data: null, count: rows.length, error: null } : { data: rows.map((row) => ({ ...row })), error: null };
    };
    const one = () => {
      const { data, error } = run();
      return Promise.resolve({ data: data?.[0] ?? null, error });
    };
    const builder = {
      select(_columns: string, options?: { count?: string }) { counts = options?.count === 'exact'; return builder; },
      insert(rows: Row | Row[]) { action = 'insert'; added = Array.isArray(rows) ? rows : [rows]; return builder; },
      update(row: Row) { action = 'update'; values = row; return builder; },
      eq(column: string, value: unknown) { filters.push((row) => valueOf(row, column) === value); return builder; },
      gte(column: string, value: string) { filters.push((row) => String(valueOf(row, column)) >= value); return builder; },
      in(column: string, list: unknown[]) { filters.push((row) => list.includes(valueOf(row, column))); return builder; },
      order(_column: string, { ascending = true }: { ascending?: boolean } = {}) { newestFirst = !ascending; return builder; },
      single: one,
      maybeSingle: one,
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  };

  /** `terminal_report_approve_photo` of migration 261, in one step as its lock makes it. */
  const approve = ({ p_photo_id: id, p_chat_id: chatId, p_user_id: userId, p_name: name }: Row) => {
    const photo = photos.find((row) => row.id === id && row.chat_id === chatId);
    if (!photo || photo.status === 'unsure') return 'unknown';
    if (photo.status !== 'read') return 'already_decided';
    const own = readings.filter((row) => row.photo_id === id && row.counted);
    if (readings.some((row) => row.photo_id !== id && row.counted && photos.some((other) => other.id === row.photo_id && other.club_id === photo.club_id && other.status === 'approved')
      && own.some((report) => report.report_number === row.report_number && report.terminal_number === row.terminal_number))) return 'already_counted';
    Object.assign(photo, { status: 'approved', decided_by_telegram_user_id: userId, decided_by_name: name, decided_at: new Date().toISOString() });
    return 'approved';
  };
  const rpc = async (name: string, args: Row) => {
    calls.push(`rpc ${name}`);
    if (name !== 'terminal_report_approve_photo') throw new Error(`No function ${name}`);
    return failing.has(`rpc ${name}`) ? { data: null, error: { code: '57P01', message: 'Failing row contains (secret)' } } : { data: approve(args), error: null };
  };
  return { db: { from, rpc } as unknown as SupabaseClient, photos, readings, calls, failing };
}
