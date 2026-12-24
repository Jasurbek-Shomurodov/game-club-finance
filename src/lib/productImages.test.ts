import { describe, expect, it } from 'vitest';
import {
  PRODUCT_ART_KINDS,
  PRODUCT_IMAGE_FILES,
  isCustomProductImageFile,
  productArtKind,
  productImageKey,
  productImageSrc,
} from './productImages';

describe('productImageKey', () => {
  it('ignores case, outer and repeated spaces and the decimal comma', () => {
    expect(productImageKey('GAZLI SUV 0,5')).toBe('gazli suv 0.5');
    expect(productImageKey('  Gazli   suv 0.5 ')).toBe('gazli suv 0.5');
    expect(productImageKey('Coca-Cola 1,5 Л')).toBe('coca-cola 1.5 л');
  });

  it('is empty for a missing name', () => {
    expect(productImageKey('')).toBe('');
    expect(productImageKey(null)).toBe('');
    expect(productImageKey(undefined)).toBe('');
  });
});

describe('isCustomProductImageFile', () => {
  const hash = '0123456789abcdef'.repeat(2);

  it('knows the names uploads are given', () => {
    for (const extension of ['webp', 'jpg', 'png']) expect(isCustomProductImageFile(`c-${hash}-mj2k9x1a.${extension}`)).toBe(true);
  });

  it('refuses anything else', () => {
    for (const name of [
      'coca-cola.png', 'index.json', `c-${hash}-a.svg`, `c-${hash}-a.webp\n`, `c-${hash}-.webp`, `c-${hash}-A.webp`,
      `c-${hash.slice(1)}-a.webp`, `c-${hash}-${'a'.repeat(13)}.webp`, `../c-${hash}-a.webp`, `x/c-${hash}-a.webp`, `c-${hash}-a.webp/..`, '',
    ]) expect(isCustomProductImageFile(name), JSON.stringify(name)).toBe(false);
  });
});

describe('productImageSrc', () => {
  const files = { 'gazli suv 0.5': 'gazli-suv-05.webp', 'coca-cola 0.5': 'cola.webp', 'кола 0.5': 'cola.webp' };

  it('finds the picture whatever the spelling of the name', () => {
    expect(productImageSrc('GAZLI SUV 0,5', {}, files)).toBe('/api/bar-product-images/gazli-suv-05.webp');
    expect(productImageSrc(' gazli suv  0.5', {}, files)).toBe('/api/bar-product-images/gazli-suv-05.webp');
  });

  it('lets several names share one file', () => {
    expect(productImageSrc('Coca-Cola 0,5', {}, files)).toBe('/api/bar-product-images/cola.webp');
    expect(productImageSrc('Кола 0.5', {}, files)).toBe('/api/bar-product-images/cola.webp');
  });

  it('is null for a product the library does not hold, a missing name and an inherited key', () => {
    expect(productImageSrc('Fanta 0.5', {}, files)).toBeNull();
    expect(productImageSrc('', {}, files)).toBeNull();
    expect(productImageSrc(null, {}, files)).toBeNull();
    expect(productImageSrc('toString', {}, files)).toBeNull();
    expect(productImageSrc('constructor', {}, files)).toBeNull();
  });

  it('takes an uploaded picture over the library one, and gives a product with none its first', () => {
    const uploads = { 'coca-cola 0.5': 'c-new.webp', 'fanta 0.5': 'c-fanta.jpg' };
    expect(productImageSrc('COCA-COLA 0,5', uploads, files)).toBe('/api/bar-product-images/c-new.webp');
    expect(productImageSrc('Fanta 0.5', uploads, files)).toBe('/api/bar-product-images/c-fanta.jpg');
    expect(productImageSrc('Gazli suv 0.5', uploads, files)).toBe('/api/bar-product-images/gazli-suv-05.webp');
    expect(productImageSrc('toString', uploads, files)).toBeNull();
  });

  it('reads the real library by default', () => {
    for (const key of Object.keys(PRODUCT_IMAGE_FILES)) {
      expect(productImageSrc(key)).toBe(`/api/bar-product-images/${PRODUCT_IMAGE_FILES[key]}`);
    }
    expect(productImageSrc('a product nobody sells 0,33')).toBeNull();
  });
});

describe('PRODUCT_IMAGE_FILES', () => {
  it('is keyed by productImageKey and names plain picture files', () => {
    for (const [key, file] of Object.entries(PRODUCT_IMAGE_FILES)) {
      expect(productImageKey(key), `key "${key}"`).toBe(key);
      expect(file, `file of "${key}"`).toMatch(/^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|avif)$/);
    }
  });
});

describe('productArtKind', () => {
  it('maps every category of the clubs to its tile', () => {
    const categories: Array<[string, string]> = [
      ['Вода', 'water'],
      ['Выпечка и сладости', 'pastry'],
      ['Газировка и соки', 'soda'],
      ['Горячая еда', 'hotFood'],
      ['Жвачка и конфеты', 'candy'],
      ['Кофе и чай', 'coffee'],
      ['Курт', 'qurt'],
      ['Орехи и семечки', 'nuts'],
      ['Прочее', 'other'],
      ['Чипсы и сухарики', 'chips'],
      ['Шоколад и батончики', 'chocolate'],
      ['Энергетики', 'energy'],
    ];
    for (const [category, kind] of categories) {
      expect(productArtKind(category), category).toBe(kind);
    }
  });

  it('reads the same categories in Uzbek and English', () => {
    const categories: Array<[string, string]> = [
      ['Suv', 'water'], ['Water', 'water'],
      ['Pishiriq va shirinliklar', 'pastry'], ['Pastry and sweets', 'pastry'],
      ['Gazli ichimliklar va sharbatlar', 'soda'], ['Soda and juice', 'soda'],
      ['Issiq ovqat', 'hotFood'], ['Hot food', 'hotFood'],
      ['Saqich va konfetlar', 'candy'], ['Gum and candy', 'candy'],
      ['Qahva va choy', 'coffee'], ['Coffee and tea', 'coffee'],
      ['Qurt', 'qurt'], ['Kurt', 'qurt'],
      ["Yong'oq va pista", 'nuts'], ['Nuts and seeds', 'nuts'],
      ['Boshqa', 'other'], ['Other', 'other'],
      ['Chipslar va suxariklar', 'chips'], ['Chips and crackers', 'chips'],
      ['Shokolad va batonchiklar', 'chocolate'], ['Chocolate and bars', 'chocolate'],
      ['Energetiklar', 'energy'], ['Energy drinks', 'energy'],
    ];
    for (const [category, kind] of categories) {
      expect(productArtKind(category), category).toBe(kind);
    }
  });

  it('ignores case and spacing of the category', () => {
    expect(productArtKind('  ЭНЕРГЕТИКИ ')).toBe('energy');
    expect(productArtKind('кофе  и чай')).toBe('coffee');
  });

  it('tells a juice from a soda and a gum from a candy by the name', () => {
    expect(productArtKind('Газировка и соки', 'Coca-Cola 0,5')).toBe('soda');
    expect(productArtKind('Газировка и соки', 'Сок Bliss яблоко 1л')).toBe('juice');
    expect(productArtKind('Жвачка и конфеты', 'Mentos')).toBe('candy');
    expect(productArtKind('Жвачка и конфеты', 'Orbit мята')).toBe('gum');
    expect(productArtKind('Жвачка и конфеты', 'Жвачка Dirol')).toBe('gum');
  });

  it('keeps the category when the name names another kind', () => {
    expect(productArtKind('Вода', 'Gazli suv 0.5')).toBe('water');
    expect(productArtKind('Газировка и соки', 'Flash Energy')).toBe('soda');
    expect(productArtKind('Шоколад и батончики', 'Snickers с орехами')).toBe('chocolate');
  });

  it('falls back to the name when the category says nothing', () => {
    expect(productArtKind('Прочее', 'Red Bull 0.25')).toBe('energy');
    expect(productArtKind('', 'Hydrolife вода 0.5')).toBe('water');
    expect(productArtKind(null, 'Americano')).toBe('coffee');
    expect(productArtKind(undefined, 'Elzar микс')).toBe('nuts');
    expect(productArtKind('', 'Хот-дог')).toBe('hotFood');
    expect(productArtKind('', 'Курт шарик')).toBe('qurt');
  });

  it('is "other" for an unknown category and name', () => {
    expect(productArtKind('Прочее', 'Стакан')).toBe('other');
    expect(productArtKind('', '')).toBe('other');
    expect(productArtKind(null)).toBe('other');
    expect(productArtKind('Аксессуары', 'Зажигалка')).toBe('other');
  });

  it('only ever answers with a kind that has a drawn tile', () => {
    for (const category of ['Вода', 'Курт', 'Прочее', '', 'Орехи и семечки', 'Жвачка и конфеты']) {
      expect(PRODUCT_ART_KINDS).toContain(productArtKind(category, 'Orbit'));
    }
  });
});
