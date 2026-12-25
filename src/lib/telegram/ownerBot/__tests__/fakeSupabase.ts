import type { SupabaseClient } from '@supabase/supabase-js';

/** A table read the owner bot made: the table, its eq()/is() filters and its gte()/lte()/lt() bounds. */
export interface FakeRead {
  table: string;
  filters: Record<string, unknown>;
  bounds: Record<string, { gte?: unknown; lte?: unknown; lt?: unknown }>;
}

type TableRows = Record<string, Array<Record<string, unknown>>>;
export type RpcAnswer = (args: Record<string, unknown>) => { data: unknown; error: { message: string; code?: string; hint?: string } | null };

/**
 * Just enough of supabase-js for the owner bot: from().select().eq()…order()
 * then range(), in() or maybeSingle(), filtered by the eq()/is()/not is null
 * columns and the gte()/lte()/lt() bounds, and rpc().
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
      reads.push({ table, filters, bounds });
      const within = (row: Record<string, unknown>) => Object.entries(bounds).every(([column, { gte, lte, lt }]) => (
        (gte === undefined || (row[column] as string) >= (gte as string)) && (lte === undefined || (row[column] as string) <= (lte as string))
        && (lt === undefined || (row[column] as string) < (lt as string))
      ));
      const rows = () => (tables[table] ?? []).filter((row) => Object.entries(filters).every(([column, value]) => row[column] === value) && filled.every((column) => (row[column] ?? null) !== null) && within(row));
      const fail = failTables.includes(table) ? { message: `${table} unavailable` } : null;
      const builder = {
        select: () => builder,
        order: () => builder,
        eq(column: string, value: unknown) { filters[column] = value; return builder; },
        is(column: string, value: unknown) { filters[column] = value; return builder; },
        /** Only not(column, 'is', null). */
        not(column: string) { filled.push(column); return builder; },
        lt(column: string, value: unknown) { bounds[column] = { ...bounds[column], lt: value }; return builder; },
        gte(column: string, value: unknown) { bounds[column] = { ...bounds[column], gte: value }; return builder; },
        lte(column: string, value: unknown) { bounds[column] = { ...bounds[column], lte: value }; return builder; },
        /** The last call of its query. */
        in: (column: string, values: unknown[]) => Promise.resolve(fail ? { data: null, error: fail } : { data: rows().filter((row) => values.includes(row[column])), error: null }),
        range: (from: number, to: number) => Promise.resolve(fail ? { data: null, error: fail } : { data: rows().slice(from, to + 1), error: null }),
        maybeSingle: () => Promise.resolve(fail ? { data: null, error: fail } : { data: rows()[0] ?? null, error: null }),
        single: () => Promise.resolve(fail ? { data: null, error: fail } : { data: rows()[0] ?? null, error: rows()[0] ? null : { message: 'not found' } }),
      };
      return builder;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      const answer = rpc[name];
      return Promise.resolve(answer ? answer(args) : { data: null, error: { message: `function ${name} does not exist`, code: 'PGRST202' } });
    },
  };
  return { supabase: client as unknown as SupabaseClient, reads, rpcCalls };
}
