import { fetchClubPageNamesLenient, type ClubsDb } from '@/lib/repositories/clubs';
import { pickLocalized } from '@/lib/showcase';

/**
 * Naming a club by one word in a bot command (/start square, /payments
 * algoritm): any word of any name the club has, whatever its case and script.
 * Its names are the club's own ("Pixel Gaming (Square)"), the address of its
 * public page ("algoritm") and its branch name in every language. A word two
 * clubs share names neither. No club name or id is written in the code.
 */

export interface NamedClub {
  id: string;
  /** How the club is shown: the branch name in Russian first (as `branchLabel`), else the club's name. */
  label: string;
  /** Every word the club can be called by, folded (`foldClubName`). */
  words: ReadonlySet<string>;
  /** The word that names this club and none of the others, as the commands suggest it. */
  command: string;
}

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '',
  э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
};

/** One spelling for a name in either script: "Алгоритм", "Algoritm" and "algorithm" are the same. */
export function foldClubName(value: string): string {
  return Array.from(value.normalize('NFC').toLowerCase(), (letter) => CYRILLIC[letter] ?? letter)
    .join('')
    .replace(/th/g, 't')
    .replace(/['‘’ʻʼ`]/g, '')
    .replace(/[^\p{L}\p{Nd}]+/gu, ' ')
    .trim();
}

const foldedWords = (name: string) => foldClubName(name).split(' ').filter(Boolean);

/** The clubs with every name they have. A club whose public page cannot be read keeps its own name. */
export async function loadNamedClubs(db: ClubsDb, clubs: ReadonlyArray<{ id: string; name: string }>): Promise<NamedClub[]> {
  const named = await Promise.all(clubs.map(async ({ id, name }) => {
    const { translations, slug } = await fetchClubPageNamesLenient(db, id);
    const value = translations && typeof translations === 'object' ? (translations as Record<string, unknown>).branch : null;
    const branch = value && typeof value === 'object' ? value as Record<string, unknown> : null;
    const names = [name, slug, ...Object.values(branch ?? {})].filter((item): item is string => typeof item === 'string');
    return { id, label: pickLocalized(branch, 'ru', name) ?? name, names, words: new Set(names.flatMap(foldedWords)) };
  }));
  return named.map(({ names, ...club }) => {
    const others = named.filter(({ id }) => id !== club.id);
    // As it is written in the name, so the suggestion is in the script the name is in.
    const own = others.length === 0 ? undefined : names.flatMap((name) => name.split(/[^\p{L}\p{Nd}'‘’ʻʼ`]+/u))
      .find((word) => /\p{L}{2}/u.test(word) && others.every(({ words }) => !words.has(foldClubName(word))));
    return { ...club, command: (own ?? club.label).toLowerCase() };
  });
}

/** The one club that has every word of the text among its names, or null when none or several do. */
export function matchClub(clubs: readonly NamedClub[], text: string): NamedClub | null {
  const wanted = foldedWords(text);
  if (wanted.length === 0) return null;
  const matches = clubs.filter(({ words }) => wanted.every((word) => words.has(word)));
  return matches.length === 1 ? matches[0] : null;
}

/** The commands that name each club ("/start square"), for the answer to a word that names none. */
export function clubCommands(command: string, clubs: readonly NamedClub[]): string {
  return [...new Set(clubs.map((club) => `/${command} ${club.command}`))].join(', ');
}
