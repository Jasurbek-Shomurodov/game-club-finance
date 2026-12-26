import type { SupabaseClient } from '@supabase/supabase-js';

/** A table read the owner bot made: the table, its eq()/is() filters and its gte()/lte()/lt() bounds. */
export interface FakeRead {
  table: string;
  filters: Record<string, unknown>;
  bounds: Record<string, { gte?: unknown; lte?: unknown; lt?: unknown }>;
}

type TableRows = Record<string, Array<Record<string, unknown>>>;
export type RpcAnswer = (args: Record<string, unknown>) => { data: unknown; error: { message: string; code?: string; hint?: string } | null };

/** `get_online_payment_totals` (241) over the payments in memory, counted as a read of their table. */
function onlinePaymentTotals(rows: Array<Record<string, unknown>>, { p_from: from, p_to: to, p_imported_before: importedBefore }: Record<string, unknown>) {
  const time = (value: unknown) => Date.parse(value as string);
  return (from as string[]).flatMap((start, range) => {
    const groups = new Map<string, Record<string, unknown> & { payment_count: number; total: number }>();
    const before = (importedBefore as Array<string | null>)[range];
    const inRange = rows
      .filter((row) => time(row.paid_at) >= time(start) && time(row.paid_at) < time((to as string[])[range]))
      .filter((row) => !row.imported_at || !before || time(row.imported_at) < time(before))
      .sort((a, b) => time(a.paid_at) - time(b.paid_at));
    for (const { source, telegram_chat_id, service_number, amount } of inRange) {
      const key = JSON.stringify([source, telegram_chat_id, service_number]);
      const group = groups.get(key) ?? { range, source, telegram_chat_id, service_number, payment_count: 0, total: 0 };
      groups.set(key, { ...group, payment_count: group.payment_count + 1, total: group.total + Number(amount) });
    }
    return [...groups.values()];
  });
}

/**
 * Just enough of supabase-js for the owner bot: from().select().eq()…order()
 * then range(), in(), maybeSingle() or nothing, filtered by the eq()/is()/not is null
 * columns and the gte()/lte()/lt() bounds, and rpc(). The payments' totals
 * (`get_online_payment_totals`) are added up from the `monitored_payments` rows.
 */
export function fakeSupabase({
  tables = {},
  rpc = {},
  failTables = [],
}: { tables?: TableRows; rpc?: Record<string, RpcAnswer>; failTables?: string[] } = {}) {
  const reads: FakeRead[] = [];
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const bounds: FakeRead['bounds'] = {};
      const filled: string[] = [];
      let latestFirst: string | null = null;
      reads.push({ table, filters, bounds });
      const within = (row: Record<string, unknown>) => Object.entries(bounds).every(([column, { gte, lte, lt }]) => (
        (gte === undefined || (row[column] as string) >= (gte as string)) && (lte === undefined || (row[column] as string) <= (lte as string))
        && (lt === undefined || (row[column] as string) < (lt as string))
      ));
      const rows = () => (tables[table] ?? []).filter((row) => Object.entries(filters).every(([column, value]) => row[column] === value) && filled.every((column) => (row[column] ?? null) !== null) && within(row))
        .toSorted((a, b) => (latestFirst === null ? 0 : String(b[latestFirst]).localeCompare(String(a[latestFirst]))));
      const fail = failTables.includes(table) ? { message: `${table} unavailable` } : null;
      const builder = {
        select: () => builder,
        /** The rows are kept in their order in the table; only the newest first is sorted. */
        order(column: string, { ascending = true }: { ascending?: boolean } = {}) { if (!ascending) latestFirst ??= column; return builder; },
        eq(column: string, value: unknown) { filters[column] = value; return builder; },
        is(column: string, value: unknown) { filters[column] = value; return builder; },
        /** Only not(column, 'is', null). */
        not(column: string) { filled.push(column); return builder; },
        lt(column: string, value: unknown) { bounds[column] = { ...bounds[column], lt: value }; return builder; },
        gte(column: string, value: unknown) { bounds[column] = { ...bounds[column], gte: value }; return builder; },
        lte(column: string, value: unknown) { bounds[column] = { ...bounds[column], lte: value }; return builder; },
        /** A query awaited as it is, without range(). */
        then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(fail ? { data: null, error: fail } : { data: rows(), error: null }).then(resolve, reject),
        /** The last call of its query. */
        in: (column: string, values: unknown[]) => Promise.resolve(fail ? { data: null, error: fail } : { data: rows().filter((row) => values.includes(row[column])), error: null }),
        range: (from: number, to: number) => Promise.resolve(fail ? { data: null, error: fail } : { data: rows().slice(from, to + 1), error: null }),
        maybeSingle: () => Promise.resolve(fail ? { data: null, error: fail } : { data: rows()[0] ?? null, error: null }),
        single: () => Promise.resolve(fail ? { data: null, error: fail } : { data: rows()[0] ?? null, error: rows()[0] ? null : { message: 'not found' } }),
      };
      return builder;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name === 'get_online_payment_totals' && !rpc[name]) {
        const table = 'monitored_payments';
        const filters = { club_id: args.p_club_id };
        reads.push({ table, filters, bounds: { paid_at: { gte: (args.p_from as string[]).toSorted()[0], lt: (args.p_to as string[]).toSorted().at(-1) } } });
        return Promise.resolve(failTables.includes(table)
          ? { data: null, error: { message: `${table} unavailable` } }
          : { data: onlinePaymentTotals((tables[table] ?? []).filter((row) => row.club_id === args.p_club_id), args), error: null });
      }
      rpcCalls.push({ name, args });
      const answer = rpc[name];
      return Promise.resolve(answer ? answer(args) : { data: null, error: { message: `function ${name} does not exist`, code: 'PGRST202' } });
    },
  };
  return { supabase: client as unknown as SupabaseClient, reads, rpcCalls };
}
