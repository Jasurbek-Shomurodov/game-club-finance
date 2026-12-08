import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AVATAR_TINTS, Avatar, avatarTintOf, initialsOf } from './Avatar';

const NAMES = ['Aziz Karimov', 'Dilnoza', 'Jasur', 'Bekzod', "O'tkir", 'Нодира', 'Олег Ким'];

describe('avatarTintOf', () => {
  it('gives a name the same tint every time, whatever its case or spacing', () => {
    for (const name of NAMES) {
      expect(avatarTintOf(name)).toBe(avatarTintOf(name));
      expect(AVATAR_TINTS).toContain(avatarTintOf(name));
    }
    expect(avatarTintOf('  aziz   KARIMOV ')).toBe(avatarTintOf('Aziz Karimov'));
  });

  it('spreads a handful of names over several tints', () => {
    expect(new Set(NAMES.map(avatarTintOf)).size).toBeGreaterThanOrEqual(4);
  });
});

describe('Avatar', () => {
  it('draws a person in the tint picked from the name: 50 fill, 700 text, 100 ring', () => {
    const tint = avatarTintOf('Aziz Karimov');
    const html = renderToStaticMarkup(<Avatar name="Aziz Karimov" tint />);
    expect(html).toContain(`bg-${tint}-50 text-${tint}-700 ring-1 ring-inset ring-${tint}-100`);
    expect(html).not.toContain('bg-primary-50');
  });

  it('keeps the same initials with or without a tint', () => {
    for (const name of NAMES) {
      const initials = initialsOf(name);
      expect(renderToStaticMarkup(<Avatar name={name} tint />)).toContain(`>${initials}<`);
      expect(renderToStaticMarkup(<Avatar name={name} />)).toContain(`>${initials}<`);
    }
    expect(initialsOf('Aziz Karimov')).toBe('AK');
    expect(initialsOf('  ')).toBe('?');
  });

  it('leaves products and objects neutral', () => {
    const html = renderToStaticMarkup(<Avatar name="Coca-Cola" tone="neutral" />);
    expect(html).toContain('bg-gray-100 text-gray-600');
    for (const tint of AVATAR_TINTS) expect(html).not.toContain(`bg-${tint}-50`);
  });
});
