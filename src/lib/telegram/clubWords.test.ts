import { describe, expect, it } from 'vitest';
import { clubCommands, foldClubName, loadNamedClubs, matchClub } from './clubWords';
import { fakeSupabase } from './ownerBot/__tests__/fakeSupabase';

const page = (clubId: string, slug: string, branch: unknown) => ({ club_id: clubId, slug, translations: { branch } });
const load = (clubs: Array<{ id: string; name: string }>, pages: Array<ReturnType<typeof page>>) => (
  loadNamedClubs(fakeSupabase({ tables: { club_showcases: pages, clubs: [] } }).supabase, clubs)
);

describe('naming a club by one word', () => {
  it('knows a club by its own name, its public address and its branch in every language and script', async () => {
    // As the two real clubs are: the word the owner uses is in the name of one and only in the address of the other.
    const clubs = await load(
      [{ id: 'a', name: 'Pixel Gaming (Square)' }, { id: 'b', name: 'Pixel Gaming' }, { id: 'c', name: 'Third' }],
      [
        page('a', 'pixel-gaming', { ru: 'Амир Темур', uz: 'Amir Temur', en: 'Amir Temur' }),
        page('b', 'algoritm', { ru: 'Чиланзар', uz: 'Chilonzor', en: 'Chilanzar' }),
      ],
    );
    expect(clubs.map(({ label }) => label)).toEqual(['Амир Темур', 'Чиланзар', 'Third']);
    const named = (word: string) => matchClub(clubs, word)?.id ?? null;
    for (const word of ['square', 'SQUARE', 'Амир', 'temur', 'Амир Темур', 'pixel square', 'Pixel Gaming (Square)']) expect(named(word)).toBe('a');
    for (const word of ['algoritm', 'ALGORITHM', 'алгоритм', ' Алгоритм ', 'chilonzor', 'Чиланзар']) expect(named(word)).toBe('b');
    expect(named('third')).toBe('c');
    for (const word of ['', '-', 'pixel', 'gaming', 'Pixel Gaming', 'squ', 'square algoritm']) expect(named(word)).toBeNull();
    expect(clubCommands('start', clubs)).toBe('/start square, /start algoritm, /start third');
  });

  it('suggests the words of the branch when the club\'s name and address are shared or missing', async () => {
    const owned = [{ id: 'a', name: 'Pixel Gaming' }, { id: 'b', name: 'Pixel Gaming' }];
    const clubs = await load(owned, [page('a', 'pixel-1', { ru: 'Square' }), page('b', 'pixel-2', { ru: 'Алгоритм', en: 'Algorithm' })]);
    expect(clubCommands('payments', clubs)).toBe('/payments square, /payments алгоритм');
    // Nothing tells them apart: no word names either.
    const same = await load(owned, []);
    expect([matchClub(same, 'pixel'), matchClub(same, 'Pixel Gaming')]).toEqual([null, null]);
    expect(clubCommands('payments', same)).toBe('/payments pixel gaming');
  });

  it('writes both scripts one way', () => {
    expect(foldClubName('  Чиланзар-2 ')).toBe('chilanzar 2');
    expect(foldClubName('O‘zbekiston')).toBe('ozbekiston');
  });
});
