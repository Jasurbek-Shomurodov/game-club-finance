import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 196 on the full replayed schema: which one-tap reserve moves of the listed entries are stored. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const stranger = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000001';
const otherClub = '10000000-0000-0000-0000-000000000002';
const id = (n: number) => `20000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let db: PGlite;

async function asUser<T>(userId: string | null, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${userId ?? ''}',false);`);
  try { return await work(); } finally { await db.exec('reset role'); }
}

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${stranger}','s@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other');
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${otherClub}','${owner}','owner');
    insert into public.owner_reserve_entries (id, club_id, kind, period_month, source, payment_method, amount, entry_date, created_by) values
      ('${id(1)}','${club}','deposit','2024-08-01','game_club','cash',1000,'2024-08-02','${owner}'),
      ('${id(2)}','${club}','return','2024-08-01','game_club','cash',500,'2024-08-03','${owner}'),
      ('${id(3)}','${otherClub}','deposit','2024-08-01','game_club','cash',700,'2024-08-02','${owner}'),
      ('${id(4)}','${club}','deposit','2024-08-01','game_club','terminal',200,'2024-08-02','${owner}');
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

const marks = async (ids: string[], userId: string | null = owner, clubId = club) => {
  const result = await asUser(userId, () => db.query<{ marks: string[] }>(
    'select get_entry_reserve_marks($1, $2::uuid[]) as marks', [clubId, ids],
  ));
  return [...result.rows[0].marks].sort();
};

describe('entry reserve marks (196)', () => {
  it('answers the asked ids stored as deposits of this club, and nothing else', async () => {
    expect(await marks([id(1), id(2), id(3), id(9)])).toEqual([id(1)]);
    expect(await marks([id(1), id(4)])).toEqual([id(1), id(4)]);
    expect(await marks([])).toEqual([]);
  });

  it('answers any member of the club, also an admin who cannot read the reserve', async () => {
    expect(await marks([id(1)], admin)).toEqual([id(1)]);
  });

  it('refuses a stranger, a signed-out caller and too many ids', async () => {
    await expect(marks([id(1)], stranger)).rejects.toThrow(/Not authorized/);
    await expect(marks([id(1)], null)).rejects.toThrow(/Not authorized/);
    const many = Array.from({ length: 2001 }, (_, n) => id(n + 100));
    await expect(marks(many)).rejects.toThrow(/At most 2000/);
  });
});
