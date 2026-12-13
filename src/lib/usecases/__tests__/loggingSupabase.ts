import { vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A logging stand-in for supabase-js for the golden tests of
 * docs/plans/unified-repositories-use-cases.md slice 8: old code and new code
 * run against it, and the tests compare what each read, in which order, with
 * which arguments, what was logged and what came back.
 */

export type Row = Record<string, unknown>;
export interface Read {
  kind: 'from' | 'rpc';
  name: string;
  calls: Array<[string, unknown[]]>;
}
export type Failure = { message: string; code?: string } | null;

/**
 * Answers every chain the report sends from in-memory tables and RPC rows,
 * filtered by its eq/neq/gt/gte/lt/lte/in/is calls and sorted by its order
 * calls (other filters are not applied: both sides get the same rows). Every
 * read is logged when it starts, with its whole chain; `fail` fails the reads
 * it matches.
 */
export function standIn(tables: Record<string, Row[]>, rpcs: Record<string, Row[]>, log: Read[], fail: (read: Read) => Failure = () => null) {
  const matches = (row: Row, [method, args]: [string, unknown[]]) => {
    const [column, value] = args as [string, unknown];
    const cell = row[column];
    switch (method) {
      case 'eq': return cell === value;
      case 'neq': return cell !== value;
      case 'gt': return cell !== undefined && cell !== null && (cell as number) > (value as number);
      case 'gte': return cell !== undefined && cell !== null && (cell as number) >= (value as number);
      case 'lt': return cell !== undefined && cell !== null && (cell as number) < (value as number);
      case 'lte': return cell !== undefined && cell !== null && (cell as number) <= (value as number);
      case 'in': return (value as unknown[]).includes(cell);
      case 'is': return (cell ?? null) === value;
      default: return true;
    }
  };
  const rowsOf = (read: Read) => {
    const rows = (read.kind === 'from' ? tables[read.name] : rpcs[read.name]) ?? [];
    const filtered = rows.filter((row) => read.calls.every((call) => matches(row, call)));
    const orders = read.calls.filter(([method]) => method === 'order').map(([, args]) => args as [string, { ascending?: boolean }?]);
    return [...filtered].sort((a, b) => {
      for (const [column, options] of orders) {
        const x = a[column] as string | number;
        const y = b[column] as string | number;
        if (x === y) continue;
        return (x < y ? -1 : 1) * (options?.ascending === false ? -1 : 1);
      }
      return 0;
    });
  };
  const chain = (read: Read): unknown => {
    log.push(read);
    const proxy: unknown = new Proxy({}, {
      get(_, prop) {
        if (typeof prop === 'symbol') return undefined;
        if (prop === 'then') {
          return (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
            const error = fail(read);
            return Promise.resolve(error ? { data: null, error } : { data: rowsOf(read), error: null }).then(resolve, reject);
          };
        }
        if (prop === 'range') {
          return (from: number, to: number) => {
            read.calls.push(['range', [from, to]]);
            const error = fail(read);
            return Promise.resolve(error ? { data: null, error } : { data: rowsOf(read).slice(from, to + 1), error: null });
          };
        }
        if (prop === 'single' || prop === 'maybeSingle') {
          return () => {
            read.calls.push([prop, []]);
            const error = fail(read);
            const first = rowsOf(read)[0] ?? null;
            if (error) return Promise.resolve({ data: null, error });
            return Promise.resolve(prop === 'single' && !first ? { data: null, error: { message: 'no row', code: 'PGRST116' } } : { data: first, error: null });
          };
        }
        return (...args: unknown[]) => {
          read.calls.push([prop, args]);
          return proxy;
        };
      },
    });
    return proxy;
  };
  return {
    from: (table: string) => chain({ kind: 'from', name: table, calls: [] }),
    rpc: (name: string, args: unknown) => chain({ kind: 'rpc', name, calls: [['args', [args]]] }),
  } as unknown as SupabaseClient;
}

/** What a run reads from: the tables, the RPC answers and the reads that fail. */
export interface StandInData {
  tables: Record<string, Row[]>;
  rpcs: Record<string, Row[]>;
  fail?: (read: Read) => Failure;
}

/** One run: the reads it sent, the lines it logged, and what it gave or threw. */
export async function run(read: (db: SupabaseClient) => Promise<unknown>, data: StandInData) {
  const log: Read[] = [];
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let outcome: { ok: unknown } | { threw: unknown };
  try {
    outcome = { ok: await read(standIn(data.tables, data.rpcs, log, data.fail)) };
  } catch (error) {
    outcome = { threw: error };
  }
  // A read that fails the report rejects Promise.all while the other reads are still
  // finishing; let them finish (the stand-in answers in microtasks) so their log lines count here.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const logged = errorSpy.mock.calls.map((call) => [...call]);
  errorSpy.mockRestore();
  return { log: JSON.parse(JSON.stringify(log)) as Read[], logged, outcome };
}

