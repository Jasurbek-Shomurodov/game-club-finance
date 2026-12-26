import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { buildMigrationManifest, splitStatements } from './migrationProbes';
import manifest from './migrationManifest.json';

const build = (...sqls: string[]) =>
  buildMigrationManifest(sqls.map((sql, i) => ({ file: `00${i + 1}_m.sql`, sql }))).map((entry) => entry.probes);
const md5 = (text: string) => createHash('md5').update(text).digest('hex');

describe('migration probes', () => {
  it('is regenerated for every committed migration (npm run migrations:manifest)', () => {
    const files = readdirSync('migrations').filter((file) => file.endsWith('.sql')).sort();
    expect(manifest).toEqual(buildMigrationManifest(files.map((file) => ({ file, sql: readFileSync(`migrations/${file}`, 'utf8') }))));
  });

  it('splits statements outside comments, strings and dollar-quoted bodies', () => {
    expect(splitStatements("select ';'; -- a; b\ncreate function f() returns int as $$ select 1; $$ language sql; /* x; */ select \"a;b\""))
      .toEqual(["select ';'", 'create function f() returns int as $$ select 1; $$ language sql', 'select "a;b"']);
  });

  it('attributes an object only to its sole creator when nothing later drops it', () => {
    expect(build(
      'create table public.a (id uuid primary key, name text, constraint a_name check (name <> \'\')); create index a_idx on a (name);',
      'alter table a add column if not exists note text, add constraint a_note check (note is not null); create policy "Read a" on public.a for select using (true);',
      'drop policy if exists "Read a" on public.a; create policy "Read a" on public.a using (true); alter table a drop column name;',
    )).toEqual([
      [{ kind: 'relation', name: 'public.a' }, { kind: 'column', table: 'public.a', column: 'id' },
        { kind: 'constraint', table: 'public.a', name: 'a_name' }, { kind: 'relation', name: 'public.a_idx' }],
      [{ kind: 'column', table: 'public.a', column: 'note' }, { kind: 'constraint', table: 'public.a', name: 'a_note' }],
      [],
    ]);
  });

  it('attributes an object made again to its new creator only when it was gone for certain before', () => {
    const column = { kind: 'column', table: 'public.a', column: 'n' };
    const policy = 'drop policy if exists p on public.a; create policy p on public.a using (true);';
    // As daily_cash_entries.qr_income: 001 made it, 006 dropped it, 243 made it anew.
    expect(build('alter table a add column n int;', 'alter table a drop column if exists n;', 'alter table a add column if not exists n numeric;')).toEqual([[], [], [column]]);
    expect(build('alter table a add column n int;', 'do $$ begin if true then alter table a drop column n; end if; end $$;', 'alter table a add column if not exists n numeric;')).toEqual([[], [], []]);
    expect(build('alter table a add column n int;', 'alter table a drop column n;', 'alter table a add column n int;', 'alter table a add column if not exists n int;')).toEqual([[], [], [], []]);
    // It was there before the migration that replaces it, so it says nothing of that one.
    expect(build(policy, policy, policy)).toEqual([[], [], []]);
  });

  it('drops probes for objects of a dropped table and for conditional removals in DO blocks', () => {
    expect(build(
      "create table t (id int); create trigger trg before insert on t for each row execute function f(); create type r as enum ('a', 'b');",
      "drop table if exists t; do $$ begin if true then alter type r rename value 'a' to 'c'; end if; end $$;",
    )).toEqual([[{ kind: 'type', name: 'public.r' }, { kind: 'enumValue', type: 'public.r', value: 'b' }], []]);
  });

  it('probes a constraint a DO block adds only when that same constraint is missing', () => {
    expect(build(
      'create table t (n int);',
      `do $$ begin
         if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.t'::regclass and conname = 't_n_check') then
           alter table public.t add constraint t_n_check check (n >= 0) not valid;
         end if;
         if not exists (select 1 from pg_constraint where conname = 'other') then
           alter table public.t add constraint t_other check (n < 10);
         end if;
         if true then alter table public.t add constraint t_maybe check (n <> 5); end if;
       end $$;`,
    )).toEqual([
      [{ kind: 'relation', name: 'public.t' }, { kind: 'column', table: 'public.t', column: 'n' }],
      [{ kind: 'constraint', table: 'public.t', name: 't_n_check' }],
    ]);
  });

  it('probes a function by signature once and by body hash when a later migration redefines it', () => {
    const fn = (body: string) => `create or replace function public.f(p_id uuid, p_at timestamptz default now(), out total numeric(12,2)) returns numeric language sql as $$${body}$$;`;
    expect(build(fn(' select 1 '), '', fn(' select 2 '), fn(' select 2 '))).toEqual([[], [], [], []]);
    expect(build(fn(' select 1 '), fn(' select 2 '))).toEqual([
      [], [{ kind: 'functionBody', signature: 'public.f(uuid,timestamp with time zone)', md5: md5(' select 2 ') }],
    ]);
    expect(build(fn(' select 1 '))).toEqual([[{ kind: 'function', signature: 'public.f(uuid,timestamp with time zone)' }]]);
    expect(build(fn(' select 1 '), 'drop function if exists public.f(uuid, timestamp with time zone);')).toEqual([[], []]);
  });
});
