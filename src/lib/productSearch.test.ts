import { describe, expect, it } from 'vitest';
import { PRODUCT_IMAGE_FILES } from './productImages';
import { matchesProductSearch, productSearchFold } from './productSearch';

/** Names as the two clubs wrote them. */
const NAMES = [
  'Coca cola 0,5', 'Кока кола 0.5', 'COLA 0.45 BANICHNIY', 'Кола ЖБ',
  'GAZLI SUV 0,5', 'Газированный 0.5', 'BEZ GAZ 0.5', 'Без Газ 0.5',
  'FUSE TEA 0.5', 'Фусте 0.5', 'LIMON CHOY KATTA', 'KOFE', 'SOK DENA',
  'LAYS 70', 'Лайс 70 гр', 'GRIZZY', 'Гризли 55 гр', 'senvich', 'Сенгвич', 'XOT DOG', 'Хот Дог',
  'REDBULL KATTA', 'Ред Булл Средний', 'MOXITO', 'Мохито', 'Швапс', 'Палпи 1 л', 'Прингелс',
  'QURT KICHIK', 'ixlos 10,000', 'IXLOS 15,000 SUM', 'Фисташка кота', 'Бодом 25 гр', 'Киндер шоколад', 'Fanta 0,5', 'Фанта ЖБ',
];
const find = (query: string) => NAMES.filter((name) => matchesProductSearch(query, name));

const COLA = ['Coca cola 0,5', 'Кока кола 0.5', 'COLA 0.45 BANICHNIY', 'Кола ЖБ'];
const WATER = ['GAZLI SUV 0,5', 'Газированный 0.5', 'BEZ GAZ 0.5', 'Без Газ 0.5'];
const FUSE_TEA = ['FUSE TEA 0.5', 'Фусте 0.5'];
const TEA = [...FUSE_TEA, 'LIMON CHOY KATTA'];
const CANS = ['COLA 0.45 BANICHNIY', 'Кола ЖБ', 'Фанта ЖБ'];
const LARGE = ['LIMON CHOY KATTA', 'REDBULL KATTA', 'Фисташка кота'];

describe('productSearchFold', () => {
  it.each([
    ['Кока кола 0.5', 'Coca cola 0,5'],
    ['Горилла', 'GORILLA'],
    ['қурт', 'Qurt'],
    ['Хот-дог', 'xot dog'],
    ['Кофе', 'coffee'],
    ["Lay's", 'Лайс'],
    ['ёнгок', 'yongʻoq'],
    ['Монтелла', 'montela'],
    ['Сникерс', 'Snickers'],
  ])('spells %s and %s the same', (one, other) => {
    expect(productSearchFold(one)).toBe(productSearchFold(other));
  });

  it('keeps digits apart and copes with nothing', () => {
    expect(productSearchFold('ixlos 10,000')).toBe('ihlos 10.000');
    expect(productSearchFold('Чипс 100 гр.')).toBe('chips 100 gr');
    expect(productSearchFold(null)).toBe('');
    expect(productSearchFold(undefined)).toBe('');
  });
});

describe('matchesProductSearch', () => {
  it.each<[string[], string[]]>([
    [['kola', 'cola', 'coca', 'koka', 'cocacola', 'Coca-Cola', 'кока кола'], COLA],
    [['suv', 'вода', 'water', 'wat'], WATER],
    [['gazli', 'газированный', 'sparkling'], ['GAZLI SUV 0,5', 'Газированный 0.5']],
    [['bez gaz', 'без газ', 'gazsiz', 'still'], ['BEZ GAZ 0.5', 'Без Газ 0.5']],
    [['choy', 'чай', 'tea'], TEA],
    [['fuse', 'фьюз', 'fuse tea', 'фусте'], FUSE_TEA],
    [['limon', 'лимон', 'lemon tea'], ['LIMON CHOY KATTA']],
    [['kofe', 'кофе', 'coffee'], ['KOFE']],
    [['sok', 'сок', 'juice', 'sharbat'], ['SOK DENA']],
    [['жб', 'banka', 'банка', 'can'], CANS],
    [['katta', 'большой', 'big', 'large'], LARGE],
    [['kichik', 'маленький', 'small'], ['QURT KICHIK']],
    [['lays', "lay's", 'лайс'], ['LAYS 70', 'Лайс 70 гр']],
    [['grizzly', 'гризли', 'grizzy'], ['GRIZZY', 'Гризли 55 гр']],
    [['sandwich', 'сэндвич', 'senvich'], ['senvich', 'Сенгвич']],
    [['hot dog', 'hotdog', 'хот дог', 'xot'], ['XOT DOG', 'Хот Дог']],
    [['red bull', 'redbull', 'редбулл'], ['REDBULL KATTA', 'Ред Булл Средний']],
    [['mojito', 'мохито', 'moxito'], ['MOXITO', 'Мохито']],
    [['schweppes', 'shvaps'], ['Швапс']],
    [['pulpy', 'palpi'], ['Палпи 1 л']],
    [['pringles', 'pringels'], ['Прингелс']],
    [['qurt', 'курт', 'қурт', 'kurt'], ['QURT KICHIK', 'ixlos 10,000', 'IXLOS 15,000 SUM']],
    [['ixlos', 'ихлос'], ['ixlos 10,000', 'IXLOS 15,000 SUM']],
    [['ixlos 10.000', 'курт 10,000'], ['ixlos 10,000']],
    [['pista', 'фисташка', 'pistachio'], ['Фисташка кота']],
    [['bodom', 'миндаль', 'almond'], ['Бодом 25 гр']],
    [['fanta', 'фанта'], ['Fanta 0,5', 'Фанта ЖБ']],
  ])('finds the same products for %j', (queries, expected) => {
    for (const query of queries) expect([query, find(query).sort()]).toEqual([query, [...expected].sort()]);
  });

  it('answers by any one of a product\'s names, never by words gathered from two', () => {
    const names = ['Snack 5', 'Сухарики с сыром', 'Suxariki'];
    for (const query of ['snack', 'сухар', 'suharik', 'сыр', '']) expect(matchesProductSearch(query, names)).toBe(true);
    expect(matchesProductSearch('snack сыр', names)).toBe(false);
    expect(matchesProductSearch('fanta', names)).toBe(false);
    // The category still helps each name, and answers for a product with none.
    expect(matchesProductSearch('snack чипсы', names, 'Чипсы')).toBe(true);
    expect(matchesProductSearch('chipsi', [], 'Чипсы')).toBe(true);
    expect(matchesProductSearch('snack', [])).toBe(false);
  });

  it('narrows by every word typed, the size included', () => {
    expect(find('кола 0,5')).toEqual(['Coca cola 0,5', 'Кока кола 0.5']);
    expect(find('cola can')).toEqual(['COLA 0.45 BANICHNIY', 'Кола ЖБ']);
    expect(find('water 0.5')).toEqual(WATER);
    expect(find('cola water')).toEqual([]);
  });

  it('does not find a known word inside another one, beyond what the plain search did', () => {
    expect(find('cola')).not.toContain('Киндер шоколад');
    // "кола" is written inside "шоколад", so it has always been found there.
    expect(find('кола')).toEqual([...COLA, 'Киндер шоколад']);
  });

  it('matches everything for an empty query and nothing extra for bare marks', () => {
    expect(find('')).toEqual(NAMES);
    expect(find('   ')).toEqual(NAMES);
    expect(find('-')).toEqual([]);
    expect(find("'")).toEqual([]);
    expect(find('%')).toEqual([]);
    expect(find('nothing')).toEqual([]);
  });

  it('widens a one or two letter query only by script, never by the dictionary', () => {
    expect(find('ф')).toEqual(find('f'));
    expect(matchesProductSearch('v', 'BEZ GAZ 0.5')).toBe(false);
    expect(matchesProductSearch('wa', 'BEZ GAZ 0.5')).toBe(false);
  });

  it('searches the category only when it is given', () => {
    expect(matchesProductSearch('напитки', 'Dena', 'Напитки')).toBe(true);
    expect(matchesProductSearch('napitki', 'Dena', 'Напитки')).toBe(true);
    expect(matchesProductSearch('napitki', 'Dena')).toBe(false);
    expect(matchesProductSearch('dena', null, null)).toBe(false);
  });

  it.each([
    ['кола', 'Snickers', 'Шоколад и батончики', false],
    ['kola', 'Bounty', 'Шоколад и батончики', false],
    ['кола', 'Кока кола 0.5', 'Газировка и соки', true],
    // The name itself still answers a plain search.
    ['кола', 'Киндер шоколад', 'Шоколад и батончики', true],
    ['шок', 'Snickers', 'Шоколад и батончики', true],
    ['shok', 'Snickers', 'Шоколад и батончики', true],
    ['батон', 'Snickers', 'Шоколад и батончики', true],
    ['тончики', 'Snickers', 'Шоколад и батончики', false],
    ['шоколад и бат', 'Snickers', 'Шоколад и батончики', true],
    ['snickers шок', 'Snickers', 'Шоколад и батончики', true],
    ['snickers кола', 'Snickers', 'Шоколад и батончики', false],
    ['чай', 'KOFE', 'Кофе и чай', true],
    ['choy', 'KOFE', 'Кофе и чай', true],
    ['suv', 'Chortoq 0,5', 'Вода', true],
    ['c', 'Lays 70', 'Chips', true],
    ['ixlos', 'QURT KICHIK', 'Курт', false],
  ])('for %s, %s in the category %s: %s', (query, name, category, found) => {
    expect(matchesProductSearch(query, name, category)).toBe(found);
  });

  it('still finds every name the plain substring search found', () => {
    for (const name of [...NAMES, ...Object.keys(PRODUCT_IMAGE_FILES)]) {
      for (let start = 0; start < name.length; start += 1) {
        for (let end = start + 1; end <= name.length; end += 1) {
          const typed = name.slice(start, end);
          if (!matchesProductSearch(typed, name, 'Шоколад и батончики')) expect.fail(`"${typed}" no longer finds "${name}"`);
        }
      }
    }
  });
});
