/**
 * Search of bar products by name, in any language.
 *
 * Each club writes a product's name once, in whatever script it likes:
 * "Coca cola 0,5" in one, "Кока кола 0.5" in the other. A search typed in Uzbek
 * Latin, Russian Cyrillic or English finds either. The owner may also write a
 * name per language (`productNames.ts`); a search reads all of them.
 *
 * Two steps: `productSearchFold` spells every text the same way, and
 * `WORD_GROUPS` joins the words no spelling rule can ("suv", "вода", "water").
 */

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 's', ч: 'ch', ш: 'sh',
  щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'k', ғ: 'g', ҳ: 'h',
};

/**
 * A text reduced for matching: lower case, Cyrillic spelled in Latin, a decimal
 * comma as a point, and the spellings that sound alike made one (c/q/ck → k,
 * x/kh → h, w → v, y → i, ph → f, oo/ou → u, yo → o, a doubled letter → one).
 * Digits are never folded together, so sizes still tell products apart.
 */
export function productSearchFold(text: string | null | undefined): string {
  return Array.from(String(text ?? '').normalize('NFC').toLowerCase())
    .map((letter) => CYRILLIC_TO_LATIN[letter] ?? letter)
    .join('')
    // The marks of o' and g', in every form a keyboard gives them.
    .replace(/['`\u00B4\u02BB\u02BC\u2018\u2019]/g, '')
    .replace(/,/g, '.')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/[-\u2010-\u2015_/\\()[\]"\u00AB\u00BB\u201C-\u201E]/g, ' ')
    .replace(/ck|q/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c(?!h)/g, 'k')
    .replace(/kh|x/g, 'h')
    .replace(/zh/g, 'j')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/oo|ou/g, 'u')
    .replace(/(^|\s)ye/g, '$1e')
    .replace(/yo/g, 'o')
    .replace(/y/g, 'i')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

interface WordGroup {
  /** Every way the word is written; case, script and marks do not matter. */
  words: string[];
  /** Groups this one belongs to: sparkling water is water, but water is not sparkling. */
  also?: string[];
}

/**
 * Words that mean the same but do not fold to the same spelling. A spelling the
 * fold already joins (горилла/gorilla) needs a line only for another group to
 * belong to it (qurt, for the brand Ixlos).
 */
const WORD_GROUPS: Record<string, WordGroup> = {
  // What it is.
  water: { words: ['suv', 'вода', 'water'] },
  sparkling: { words: ['gazli', 'газированный', 'газированная', 'с газом', 'sparkling'], also: ['water'] },
  still: { words: ['gazsiz', 'без газ', 'без газа', 'негазированная', 'still'], also: ['water'] },
  tea: { words: ['choy', 'чай', 'tea'] },
  coffee: { words: ['kofe', 'coffee', 'qahva'] },
  juice: { words: ['sharbat', 'сок', 'juice'] },
  energy: { words: ['energetik', 'energi', 'energy'] },
  nut: { words: ["yong'oq", 'ёнгок', 'орех', 'nut'] },
  pistachio: { words: ['pista', 'фисташка', 'pistachio'] },
  almond: { words: ['bodom', 'миндаль', 'almond'] },
  lemon: { words: ['limon', 'lemon'] },
  chocolate: { words: ['shokolad', 'chocolate'] },
  qurt: { words: ['qurt'] },
  // Its pack and size.
  can: { words: ['banka', 'жб', 'banichniy', 'can'] },
  bottle: { words: ['shisha', 'butilka', 'bottle'] },
  large: { words: ['katta', 'кота', 'большой', 'большая', 'big', 'large'] },
  small: { words: ['kichik', 'кичкина', 'маленький', 'маленькая', 'small'] },
  // Brands and snacks, as the two clubs and their packs spell them.
  cola: { words: ['cola', 'coca', 'coca cola', 'cocacola'] },
  fuseTea: { words: ['fuse tea', 'fuze tea', 'fuse', 'fuste', 'фьюз', 'фьюз ти'], also: ['tea'] },
  sprite: { words: ['sprite', 'спрайт'] },
  schweppes: { words: ['schweppes', 'швапс', 'швепс'] },
  pulpy: { words: ['pulpy', 'палпи'] },
  cappy: { words: ['cappy', 'каппе'] },
  redBull: { words: ['red bull', 'redbull'] },
  adrenaline: { words: ['adrenalin', 'adrenaline'] },
  monster: { words: ['monster', 'монстр'] },
  flash: { words: ['flash', 'флеш'] },
  borjomi: { words: ['borjomi', 'borjome'] },
  chortoq: { words: ['chortoq', 'chirtoq'] },
  mojito: { words: ['mojito', 'moxito'] },
  ixlos: { words: ['ixlos'], also: ['qurt'] },
  lays: { words: ['lays', 'лэйс'] },
  pringles: { words: ['pringles', 'прингелс', 'принглс'] },
  kirieshki: { words: ['kirieshki', 'кирешки'] },
  grizzly: { words: ['grizzly', 'grizzy'] },
  brownie: { words: ['brownie', 'brunne', 'бруни', 'брауни'] },
  bounty: { words: ['bounty', 'баунти'] },
  twix: { words: ['twix', 'твикс'] },
  trident: { words: ['trident', 'тредент'] },
  chocoPie: { words: ['choco pie', 'чоко пай'] },
  barbican: { words: ['barbican', 'barbecian', 'барбикан'] },
  aloe: { words: ['aloe', 'алой'] },
  sandwich: { words: ['sandwich', 'senvich', 'sendvich', 'сенгвич'] },
  hotDog: { words: ['hot dog', 'hotdog'] },
  croissant: { words: ['croissant', 'круассан'] },
  cheeseburger: { words: ['cheeseburger', 'чизбургер'] },
};

/** Folded spelling → the groups it names. */
const GROUPS_BY_SPELLING = new Map<string, string[]>();
for (const [group, { words }] of Object.entries(WORD_GROUPS)) {
  for (const word of words) {
    const spelling = productSearchFold(word);
    GROUPS_BY_SPELLING.set(spelling, [...(GROUPS_BY_SPELLING.get(spelling) ?? []), group]);
  }
}
const LONGEST_SPELLING = Math.max(...Array.from(GROUPS_BY_SPELLING.keys(), (spelling) => spelling.split(' ').length));

/** A word still being typed counts for its group from this many letters: "wat" already finds water. */
const MIN_PARTIAL_LETTERS = 3;

/** The groups a folded name or category belongs to, by whole words. */
function groupsOfName(folded: string): Set<string> {
  const groups = new Set<string>();
  for (const [spelling, named] of GROUPS_BY_SPELLING) {
    if (!` ${folded} `.includes(` ${spelling} `)) continue;
    for (const group of named) {
      groups.add(group);
      WORD_GROUPS[group].also?.forEach((wider) => groups.add(wider));
    }
  }
  return groups;
}

/** One part of a query: a spelling of a group, or a single other word. */
interface QueryPart {
  text: string;
  groups: string[];
  /** The text is a complete spelling of its groups, not the start of one. */
  exact: boolean;
}

function queryParts(folded: string): QueryPart[] {
  const words = folded.split(' ').filter(Boolean);
  const parts: QueryPart[] = [];
  for (let index = 0; index < words.length;) {
    let length = Math.min(LONGEST_SPELLING, words.length - index);
    while (length > 0 && !GROUPS_BY_SPELLING.has(words.slice(index, index + length).join(' '))) length -= 1;
    if (length > 0) {
      const text = words.slice(index, index + length).join(' ');
      parts.push({ text, groups: GROUPS_BY_SPELLING.get(text) ?? [], exact: true });
      index += length;
      continue;
    }
    const text = words[index];
    const groups = text.length < MIN_PARTIAL_LETTERS
      ? []
      : Array.from(GROUPS_BY_SPELLING).flatMap(([spelling, named]) => (spelling.startsWith(text) ? named : []));
    parts.push({ text, groups, exact: false });
    index += 1;
  }
  return parts;
}

/** Whether a word of the text starts with the query. */
const startsWord = (text: string, query: string) => ` ${text}`.includes(` ${query}`);

/**
 * Whether a product answers a search. Every word typed must be in the name (or
 * the category, where the page searches it), in any script or as another word of
 * its group. An empty query matches all.
 *
 * A product with several names (one per language, `productSearchNames`) answers
 * when any one of them does; the words are never gathered from two names.
 *
 * In the name, a word the dictionary knows must start a word, so "cola" does not
 * find "шоколад"; any other word may sit anywhere, and whatever a plain
 * case-insensitive search finds is always found. In the category every word must
 * start a word: "кола" does not list all of "Шоколад и батончики", "шок" does.
 */
export function matchesProductSearch(
  query: string,
  name: string | readonly string[] | null | undefined,
  category?: string | null,
): boolean {
  const typed = query.trim().toLowerCase();
  if (!typed) return true;
  const names = typeof name === 'string' ? [name] : name ?? [];
  if (names.some((one) => one.toLowerCase().includes(typed))) return true;
  if (startsWord((category ?? '').toLowerCase(), typed)) return true;

  const parts = queryParts(productSearchFold(typed));
  if (!parts.length) return false;
  const foldedCategory = productSearchFold(category);
  const categoryGroups = groupsOfName(foldedCategory);
  // A product without a name can still answer by its category.
  return (names.length ? names : ['']).some((one) => {
    const foldedName = productSearchFold(one);
    const groups = new Set([...groupsOfName(foldedName), ...categoryGroups]);
    return parts.every((part) => (
      part.groups.some((group) => groups.has(group))
      || (part.exact ? startsWord(foldedName, part.text) : foldedName.includes(part.text))
      || startsWord(foldedCategory, part.text)
    ));
  });
}
