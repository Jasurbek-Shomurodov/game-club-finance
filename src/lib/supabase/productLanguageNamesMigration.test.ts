import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fullSchemaDatabase } from './__tests__/snapshotDatabase';

/** Migration 235 on the full replayed schema: three optional names per product that only the club's owner sets (PROD-R39). */

const owner = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const viewer = '00000000-0000-0000-0000-000000000003';
const club = '10000000-0000-0000-0000-000000000235';
/** The admin of `club` is an owner here, which must not count for `club`. */
const otherClub = '10000000-0000-0000-0000-000000000236';
const cola = '40000000-0000-0000-0000-000000000235';
let db: PGlite;

async function as<T>(user: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${user}',false)`);
  try { return await work(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false)`); }
}

const rename = (user: string, field: 'name_uz' | 'name_ru' | 'name_en', name: string | null) => as(user, () => db.query(
  `update public.products set ${field} = $1 where id = $2 returning id`, [name, cola],
));
const saved = async () => (await db.query('select name, name_uz, name_ru, name_en from public.products where id = $1', [cola])).rows[0];

beforeAll(async () => {
  db = await fullSchemaDatabase();
  await db.exec(`
    insert into auth.users values ('${owner}','o@x.test'), ('${admin}','a@x.test'), ('${viewer}','v@x.test');
    insert into public.clubs (id, name) values ('${club}', 'Club'), ('${otherClub}', 'Other club');
    insert into public.club_memberships (club_id, user_id, role) values
      ('${club}','${owner}','owner'), ('${club}','${admin}','admin'), ('${club}','${viewer}','viewer'),
      ('${otherClub}','${admin}','owner');
    insert into public.products (id, club_id, name, sale_price) values ('${cola}','${club}','Cola',10000);
    -- Supabase's default table grants; UPDATE stays with the columns 034 and 235 name.
    grant select, insert on public.products to authenticated;
  `);
}, 120_000);

beforeEach(async () => {
  await db.query("update public.products set name = 'Cola', name_uz = null, name_ru = 'Кола', name_en = null where id = $1", [cola]);
});

afterAll(async () => { await db?.close(); });

describe('product names per language (235)', () => {
  it('adds them empty: a product needs only its main name', async () => {
    const { rows } = await db.query("insert into public.products (club_id, name, sale_price) values ($1, 'Water', 5000) returning name, name_uz, name_ru, name_en", [club]);
    expect(rows).toEqual([{ name: 'Water', name_uz: null, name_ru: null, name_en: null }]);
  });

  it('lets the owner set and clear each one, leaving the main name as it is', async () => {
    expect((await rename(owner, 'name_uz', 'Koka-kola')).rows).toHaveLength(1);
    await rename(owner, 'name_ru', null);
    await rename(owner, 'name_en', 'Coke');
    expect(await saved()).toEqual({ name: 'Cola', name_uz: 'Koka-kola', name_ru: null, name_en: 'Coke' });
  });

  it('refuses an admin, an owner of another club included, and never reaches a viewer', async () => {
    for (const field of ['name_uz', 'name_ru', 'name_en'] as const) {
      await expect(rename(admin, field, 'Changed')).rejects.toThrow('Only a club owner can change product names per language.');
    }
    await expect(rename(admin, 'name_ru', null)).rejects.toThrow('Only a club owner');
    // Row level security hides the row from a viewer's update.
    expect((await rename(viewer, 'name_uz', 'Changed')).rows).toEqual([]);
    expect(await saved()).toEqual({ name: 'Cola', name_uz: null, name_ru: 'Кола', name_en: null });
  });

  it('keeps an admin\'s other edits working, also when they send the names back unchanged', async () => {
    const edit = await as(admin, () => db.query(
      "update public.products set name = 'Coca-Cola', sale_price = 12000, name_ru = 'Кола' where id = $1 returning name, name_ru", [cola],
    ));
    expect(edit.rows).toEqual([{ name: 'Coca-Cola', name_ru: 'Кола' }]);
  });

  it('lets the owner add a product with its names', async () => {
    const added = await as(owner, () => db.query(
      "insert into public.products (club_id, name, sale_price, name_uz) values ($1, 'Tea', 5000, 'Choy') returning name_uz", [club],
    ));
    expect(added.rows).toEqual([{ name_uz: 'Choy' }]);
  });
});
