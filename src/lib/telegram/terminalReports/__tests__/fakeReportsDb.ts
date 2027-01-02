import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

/**
 * The two terminal report tables and `clubs` in memory, with just the calls
 * the bot makes: insert, update and select with eq/gte/lt/like/in/order/limit, the unique
 * message, the count, and a reading's photo joined to it, the saved days with
 * their history and closings, and the database functions that approve a photo and take it
 * back (261, 265, 272, 275; what they really do is tested on the schema). `failing` names the calls that fail
 * ("table.insert", "table.update", "table.select", "rpc name").
 */
export function fakeReportsDb({ clubs = [{ id: 'sq', business_day_start_hour: 6 }], photos = [], readings = [], entries = [], collections = [], monthCloses = [] }: { clubs?: Row[]; photos?: Row[]; readings?: Row[]; entries?: Row[]; collections?: Row[]; monthCloses?: Row[] } = {}) {
  const tables: Record<string, Row[]> = { clubs, terminal_report_photos: photos, terminal_report_readings: readings, daily_cash_entries: entries, entry_audit_logs: [], daily_cash_collections: collections, month_closes: monthCloses };
  const failingAnswer = { data: null, error: { code: '57P01', message: 'Failing row contains (secret)' } };
  const failing = new Set<string>();
  const calls: string[] = [];
  let next = 1;

  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let action: 'select' | 'insert' | 'update' = 'select';
    let values: Row = {};
    let added: Row[] = [];
    let counts = false;
    let sort: ((a: Row, b: Row) => number) | null = null;
    let most = Infinity;
    const valueOf = (row: Row, column: string) => {
      const [joined, field] = column.split('.');
      return field ? (row[joined] as Row)[field] : row[column];
    };
    const joinedRows = () => (table === 'terminal_report_readings'
      ? tables[table].map((row) => ({ ...row, terminal_report_photos: tables.terminal_report_photos.find(({ id }) => id === row.photo_id) }))
      : tables[table]);
    const run = (): { data: Row[] | null; count?: number; error: { code: string; message: string } | null } => {
      calls.push(`${table}.${action}`);
      if (failing.has(`${table}.${action}`)) return failingAnswer;
      if (action === 'insert') {
        if (table === 'terminal_report_photos' && added.some((row) => tables[table].some((old) => old.chat_id === row.chat_id && old.message_id === row.message_id))) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } };
        }
        const rows = added.map((row) => ({ id: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`, created_at: new Date().toISOString(), withdrawn_at: null, withdrawn_by_name: null, ...row }));
        tables[table].push(...rows);
        return { data: rows, error: null };
      }
      const rows = joinedRows().filter((row) => filters.every((fits) => fits(row)));
      if (action === 'update') rows.forEach((row) => Object.assign(row, values));
      if (sort) rows.sort(sort);
      rows.splice(most);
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
      is(column: string, value: null) { filters.push((row) => (valueOf(row, column) ?? null) === value); return builder; },
      gte(column: string, value: string) { filters.push((row) => String(valueOf(row, column)) >= value); return builder; },
      in(column: string, list: unknown[]) { filters.push((row) => list.includes(valueOf(row, column))); return builder; },
      lte(column: string, value: string) { filters.push((row) => String(valueOf(row, column)) <= value); return builder; },
      lt(column: string, value: number) { filters.push((row) => Number(valueOf(row, column)) < value); return builder; },
      /** Only for '%text%'. */
      like(column: string, pattern: string) { filters.push((row) => String(valueOf(row, column) ?? '').includes(pattern.slice(1, -1))); return builder; },
      order(column: string, { ascending = true }: { ascending?: boolean } = {}) {
        sort = (a, b) => (ascending ? 1 : -1) * String(a[column]).localeCompare(String(b[column]), 'en', { numeric: true });
        return builder;
      },
      limit(count: number) { most = count; return builder; },
      single: one,
      maybeSingle: one,
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  };

  /** Each transaction has a time of its own, also while the tests' clock stands still. */
  let moments = 0;
  const moment = () => new Date(Date.now() + moments++).toISOString();
  const isLive = (row: Row) => row.status === 'approved' && !row.withdrawn_at;
  const sameReport = (one: Row, other: Row) => one.report_number === other.report_number && one.terminal_number === other.terminal_number;
  /** What an approval also takes for one report (272). */
  const sameClosing = (one: Row, other: Row) => {
    const [first, second] = [one, other].map(({ closed_at: closedAt }) => String(closedAt ?? ''));
    return first.includes('T') && second.includes('T') && (first === second || (one.report_number === other.report_number && first.slice(0, 16) === second.slice(0, 16)));
  };
  const isCounted = (report: Row, exceptPhoto?: unknown, isSame = sameReport) => readings.some((row) => row.counted && row.photo_id !== exceptPhoto && isSame(row, report)
    && photos.some((photo) => photo.id === row.photo_id && photo.club_id === report.club_id && isLive(photo)));
  const leavesOneOut = (photoId: unknown) => readings.some((row) => row.photo_id === photoId && !row.counted && !isCounted(row));
  const dayOf = (photo: Row) => {
    const entry = entries.find((row) => row.club_id === photo.club_id && row.date === photo.business_date);
    const startsOn = clubs.find(({ id }) => id === photo.club_id)?.terminal_reports_from as string | null | undefined;
    return { entry, isOn: Boolean(entry?.terminal_kind) || Boolean(startsOn && String(photo.business_date) >= startsOn), isFromReports: entry?.terminal_kind === 'report' || entry?.terminal_kind === 'missing' };
  };
  const closingOf = (entry: Row) => collections.find((row) => row.club_id === entry.club_id && row.date === entry.date);
  /** `set_terminal_income`, and the history row of the same moment. */
  const countDay = (entry: Row, at: string) => {
    const counted = photos.filter((photo) => photo.club_id === entry.club_id && photo.business_date === entry.date && isLive(photo));
    const before = { ...entry };
    Object.assign(entry, { terminal_income: counted.reduce((sum, photo) => sum + Number(photo.card_amount), 0), terminal_kind: counted.length > 0 ? 'report' : 'missing' });
    if (before.terminal_income === entry.terminal_income && before.terminal_kind === entry.terminal_kind) return;
    tables.entry_audit_logs.unshift({ club_id: entry.club_id, table_name: 'daily_cash_entries', action: 'update', changed_by: null, changed_at: at, old_row: before, new_row: { ...entry } });
  };

  /** `refuse_closed_month_photo` (278): what a photo's approval or cancel meets in a closed month. */
  const refuseClosedMonth = (photo: Row) => {
    if (monthCloses.some((row) => row.club_id === photo.club_id && row.month === `${String(photo.business_date).slice(0, 7)}-01`)) throw Object.assign(new Error('The month is closed'), { code: '55000', hint: 'month_closed' });
  };
  /** `terminal_report_approve_photo`, in one step as its lock makes it. */
  const approve = ({ p_photo_id: id, p_chat_id: chatId, p_user_id: userId, p_name: name }: Row) => {
    const photo = photos.find((row) => row.id === id && row.chat_id === chatId);
    if (!photo || photo.status === 'unsure') return 'unknown';
    if (photo.status !== 'read') return 'already_decided';
    if (readings.some((row) => row.photo_id === id && row.counted && isCounted(row, id, (one, other) => sameReport(one, other) || sameClosing(one, other)))) return 'already_counted';
    if (leavesOneOut(id)) return 'needs_reread';
    const { entry, isOn, isFromReports } = dayOf(photo);
    const isClosed = entry ? closingOf(entry) !== undefined : false;
    if (isClosed && entry?.terminal_kind === 'report') return 'day_collected';
    refuseClosedMonth(photo);
    const at = moment();
    Object.assign(photo, { status: 'approved', decided_by_telegram_user_id: userId, decided_by_name: name, decided_at: at });
    if (!isOn) return 'approved';
    if (!entry) return 'approved_waiting';
    if (!isFromReports) return 'approved_kept';
    countDay(entry, at);
    return isClosed ? 'approved_filled_closed' : 'approved_filled';
  };
  /** `terminal_report_withdraw_photo`; an entry's `spent` is what of its Terminal is gone. */
  const withdraw = ({ p_photo_id: id, p_chat_id: chatId, p_user_id: userId, p_name: name }: Row) => {
    const photo = photos.find((row) => row.id === id && row.chat_id === chatId);
    if (!photo) return 'unknown';
    if (!isLive(photo)) return 'not_approved';
    const { entry, isFromReports } = dayOf(photo);
    if (entry && isFromReports && closingOf(entry)) return 'day_collected';
    refuseClosedMonth(photo);
    if (isFromReports && Number(entry!.terminal_income) - Number(photo.card_amount) < Number(entry!.spent ?? 0)) return 'money_spent';
    const at = moment();
    const takeBack = (row: Row) => Object.assign(row, { withdrawn_at: at, withdrawn_by_telegram_user_id: userId, withdrawn_by_name: name });
    takeBack(photo);
    let others = '';
    for (let next: Row | undefined; (next = photos.find((row) => row.club_id === photo.club_id && row.business_date === photo.business_date && isLive(row) && leavesOneOut(row.id)));) {
      takeBack(next);
      others = '_others';
    }
    if (isFromReports) countDay(entry!, at);
    return `withdrawn${others}${isFromReports ? '_changed' : ''}`;
  };
  const functions: Record<string, (args: Row) => string> = { terminal_report_approve_photo: approve, terminal_report_withdraw_photo: withdraw };
  const rpc = async (name: string, args: Row) => {
    calls.push(`rpc ${name}`);
    if (!functions[name]) throw new Error(`No function ${name}`);
    if (failing.has(`rpc ${name}`)) return failingAnswer;
    try {
      return { data: functions[name](args), error: null };
    } catch (error) {
      return { data: null, error };
    }
  };
  return { db: { from, rpc } as unknown as SupabaseClient, photos, readings, entries, collections, monthCloses, calls, failing };
}
