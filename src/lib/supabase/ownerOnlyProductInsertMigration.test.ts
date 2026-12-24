import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 232 on the full replayed schema: only the owner adds a product (PROD-R38); admins still edit them. */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000232';
/** The admin of `club` is an owner here, which must not count for `club`. */
const otherClub = '10000000-0000-0000-0000-000000000233';
const cola = '40000000-0000-0000-0000-000000000232';
let db: PGlite;

async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false)`); }
}

const add = (user: string, name: string, clubId = club) => as(user, () => db.query(
  'insert into public.products (club_id, name, sale_price) values ($1, $2, 10000)', [clubId, name],
));
const names = async (clubId = club) => (await db.query<{ name: string }>(
  'select name from public.products where club_id = $1 order by name', [clubId],
)).rows.map((row) => row.name);

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${viewer}','v@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other club');
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${club}','${viewer}','viewer'),
      ('${otherClub}','${admin}','owner');
    insert into public.products (id, club_id, name, sale_price) values ('${cola}','${club}','Cola',10000);
    -- Supabase's default table grants; 034 leaves UPDATE to the columns it names.
    grant select, insert on public.products to authenticated;
  `);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('owner-only product insert (232)', () => {
  it('refuses an admin and a viewer', async () => {
    for (const user of [admin, viewer]) {
      await expect(add(user, 'Fanta')).rejects.toThrow('row-level security policy for table "products"');
    }
    expect(await names()).toEqual(['Cola']);
  });

  it('lets the owner add one, in their own club only', async () => {
    await add(owner, 'Fanta');
    expect(await names()).toEqual(['Cola', 'Fanta']);
    await add(admin, 'Sprite', otherClub);
    await expect(add(owner, 'Pepsi', otherClub)).rejects.toThrow('row-level security');
    expect(await names(otherClub)).toEqual(['Sprite']);
  });

  it('still lets an admin edit a product and make it inactive, and a viewer not', async () => {
    const edit = (user: string, name: string) => as(user, () => db.query(
      'update public.products set name = $1, sale_price = 12000, is_active = false where id = $2 returning name', [name, cola],
    ));
    expect((await edit(viewer, 'Changed')).rows).toEqual([]);
    expect((await edit(admin, 'Coca-Cola')).rows).toEqual([{ name: 'Coca-Cola' }]);
  });
});
