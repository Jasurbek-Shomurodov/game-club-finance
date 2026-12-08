import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The colour tokens in globals.css, measured: every hue a tone, a badge or a
 * figure takes reads at WCAG AA (4.5:1) in both themes, chart fills are 3:1
 * on a card, categorical hues stay apart from the colours they share charts with,
 * and the two dark blocks (system setting and the in-app switch) stay the
 * same set.
 */
const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');

type Rgb = [number, number, number];

function block(pattern: RegExp, name: string): string {
  const match = css.match(pattern);
  if (!match) throw new Error(`globals.css: the ${name} token block was not found`);
  return match[1];
}

/** Every custom property of a block, value as written. */
function declarations(body: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) found.set(name, value.trim());
  return found;
}

const light = declarations(block(/^:root \{([\s\S]*?)^\}/m, 'light'));
const systemDark = declarations(block(/:root:not\(\[data-theme="light"\]\) \{([\s\S]*?)^ {2}\}/m, 'prefers-color-scheme dark'));
const forcedDark = declarations(block(/^:root\[data-theme="dark"\] \{([\s\S]*?)^\}/m, 'data-theme dark'));

function rgb(tokens: Map<string, string>, name: string): Rgb {
  const value = tokens.get(`--c-${name}`);
  if (!value) throw new Error(`--c-${name} is missing`);
  const parts = value.split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    throw new Error(`--c-${name} is not an RGB triplet: ${value}`);
  }
  return parts as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** `color` drawn at `alpha` over `backdrop` (a Tailwind `/70` fill, an `opacity-90` line). */
function over(color: Rgb, alpha: number, backdrop: Rgb): Rgb {
  return color.map((channel, index) => Math.round(channel * alpha + backdrop[index] * (1 - alpha))) as Rgb;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** sRGB → CIELAB (D65). */
function toLab(color: Rgb): [number, number, number] {
  const [r, g, b] = color.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIEDE2000 colour difference: about 2 is just noticeable, 15 is clearly another colour. */
function deltaE2000(first: Rgb, second: Rgb): number {
  const [l1, a1, b1] = toLab(first);
  const [l2, a2, b2] = toLab(second);
  const rad = Math.PI / 180;
  const meanC = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const g = 0.5 * (1 - Math.sqrt(meanC ** 7 / (meanC ** 7 + 25 ** 7)));
  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1 = Math.hypot(a1p, b1);
  const c2 = Math.hypot(a2p, b2);
  const hueOf = (b: number, a: number) => (a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
  const h1 = hueOf(b1, a1p);
  const h2 = hueOf(b2, a2p);
  let dh = 0;
  if (c1 * c2 !== 0) {
    dh = h2 - h1;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dL = l2 - l1;
  const dC = c2 - c1;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * rad);
  const meanL = (l1 + l2) / 2;
  const meanCp = (c1 + c2) / 2;
  let meanH = h1 + h2;
  if (c1 * c2 !== 0) {
    if (Math.abs(h1 - h2) > 180) meanH += meanH < 360 ? 360 : -360;
    meanH /= 2;
  }
  const t = 1 - 0.17 * Math.cos((meanH - 30) * rad) + 0.24 * Math.cos(2 * meanH * rad)
    + 0.32 * Math.cos((3 * meanH + 6) * rad) - 0.2 * Math.cos((4 * meanH - 63) * rad);
  const rc = 2 * Math.sqrt(meanCp ** 7 / (meanCp ** 7 + 25 ** 7));
  const rt = -Math.sin(2 * 30 * Math.exp(-(((meanH - 275) / 25) ** 2)) * rad) * rc;
  const sl = 1 + (0.015 * (meanL - 50) ** 2) / Math.sqrt(20 + (meanL - 50) ** 2);
  const sc = 1 + 0.045 * meanCp;
  const sh = 1 + 0.015 * meanCp * t;
  return Math.sqrt((dL / sl) ** 2 + (dC / sc) ** 2 + (dH / sh) ** 2 + rt * (dC / sc) * (dH / sh));
}

/** The scales behind the tones and badge variants (tone.ts, Badge.tsx). */
const HUE_SCALES = ['accent', 'info', 'pink', 'success', 'danger', 'warning', 'orange', 'purple'] as const;
const VIZ_SLOTS = [1, 2, 3, 4, 5, 6, 7];
/** The InlineAlert variants (InlineAlert.tsx), each on its own scale. */
const ALERT_SCALES = ['info', 'success', 'warning', 'danger'] as const;
/**
 * The solids that share a chart with categories: the businesses, the piles and
 * the states. Info teal is only a badge and icon-chip colour, never a series,
 * so it is not one of them.
 */
const CHART_IDENTITIES = ['accent', 'orange', 'success', 'danger', 'purple', 'pink', 'warning'] as const;
/**
 * Minimum CIEDE2000 (normal vision) between a category and a chart identity or
 * the grey "other". The set measures 11.8 in light (rose vs PlayStation pink)
 * and 12.4 in dark (rose vs danger); lower than 15 on purpose, so the
 * categories can stay saturated.
 */
const MIN_IDENTITY_DISTANCE = 11.5;
/** Minimum CIEDE2000 between two categories; the set measures 14.4 (teal vs cerulean in dark). */
const MIN_CATEGORY_DISTANCE = 14;
const THEMES = [
  ['light', light],
  ['dark', forcedDark],
] as const;

describe('colour tokens', () => {
  it('finds all three token blocks', () => {
    expect(light.size).toBeGreaterThan(40);
    expect(systemDark.size).toBeGreaterThan(40);
    expect(forcedDark.size).toBeGreaterThan(40);
  });

  it('keeps the system dark block and the in-app dark block identical', () => {
    expect(Object.fromEntries(systemDark)).toEqual(Object.fromEntries(forcedDark));
  });

  it('defines every shade of every hue scale in both themes', () => {
    for (const [, tokens] of THEMES) {
      for (const scale of HUE_SCALES) {
        for (const shade of [50, 100, 500, 600, 700]) expect(() => rgb(tokens, `${scale}-${shade}`)).not.toThrow();
      }
    }
  });

  describe.each(THEMES)('%s theme', (_theme, tokens) => {
    const surface = rgb(tokens, 'surface');

    it.each(HUE_SCALES)('%s text shades read at 4.5:1', (scale) => {
      const tint = rgb(tokens, `${scale}-50`);
      const text = rgb(tokens, `${scale}-600`);
      const strong = rgb(tokens, `${scale}-700`);
      // A figure or link on a card, a chip's icon on its tint, a badge's label on its tint.
      expect(contrast(text, surface), `${scale}-600 on surface`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, tint), `${scale}-600 on ${scale}-50`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(strong, tint), `${scale}-700 on ${scale}-50`).toBeGreaterThanOrEqual(4.5);
    });

    it('draws every chart solid and categorical hue at 3:1 against a card', () => {
      for (const scale of HUE_SCALES) {
        expect(contrast(rgb(tokens, `${scale}-500`), surface), `${scale}-500`).toBeGreaterThanOrEqual(3);
      }
      for (const slot of VIZ_SLOTS) {
        expect(contrast(rgb(tokens, `viz-${slot}`), surface), `viz-${slot}`).toBeGreaterThanOrEqual(3);
      }
    });

    // Under red-green colour blindness some pairs come much closer, which is
    // why a category is always named beside its colour.
    it(`keeps every categorical hue ${MIN_IDENTITY_DISTANCE} CIEDE2000 from each chart identity and grey "other", and ${MIN_CATEGORY_DISTANCE} from the others`, () => {
      const others: Array<[string, Rgb]> = [
        ...CHART_IDENTITIES.map((scale): [string, Rgb] => [`${scale}-500`, rgb(tokens, `${scale}-500`)]),
        ['gray-400', rgb(tokens, 'gray-400')],
      ];
      for (const slot of VIZ_SLOTS) {
        const hue = rgb(tokens, `viz-${slot}`);
        for (const [name, other] of others) {
          expect(deltaE2000(hue, other), `viz-${slot} vs ${name}`).toBeGreaterThanOrEqual(MIN_IDENTITY_DISTANCE);
        }
        for (const next of VIZ_SLOTS.filter((other) => other > slot)) {
          expect(deltaE2000(hue, rgb(tokens, `viz-${next}`)), `viz-${slot} vs viz-${next}`).toBeGreaterThanOrEqual(MIN_CATEGORY_DISTANCE);
        }
      }
    });

    // The accent marks the current thing (DESIGN.md section 2): the focus ring,
    // the open page in the sidebar and bottom bar, and selected text.
    it('shows the accent focus ring at 3:1 on the canvas and on a card', () => {
      const ring = rgb(tokens, 'accent-500');
      expect(contrast(ring, rgb(tokens, 'gray-50')), 'accent-500 on the canvas').toBeGreaterThanOrEqual(3);
      expect(contrast(ring, surface), 'accent-500 on a card').toBeGreaterThanOrEqual(3);
    });

    it('reads the current nav item and selected text at 4.5:1', () => {
      const tint = rgb(tokens, 'accent-50');
      expect(contrast(rgb(tokens, 'gray-950'), tint), 'ink label on accent-50').toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(tokens, 'accent-700'), rgb(tokens, 'accent-100')), 'accent-700 on accent-100').toBeGreaterThanOrEqual(4.5);
    });

    // InlineAlert draws its tone's 50 at 70% over a card or the canvas, its
    // text in 700 (a detail line under a title at 90% opacity) and its icon in 600.
    it.each(ALERT_SCALES)('reads a %s alert at 4.5:1 on a card and on the canvas', (scale) => {
      for (const [where, backdrop] of [['card', surface], ['canvas', rgb(tokens, 'gray-50')]] as const) {
        const fill = over(rgb(tokens, `${scale}-50`), 0.7, backdrop);
        const text = rgb(tokens, `${scale}-700`);
        expect(contrast(text, fill), `${scale}-700 on the alert (${where})`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, 0.9, fill), fill), `${scale}-700 at 90% on the alert (${where})`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb(tokens, `${scale}-600`), fill), `${scale}-600 icon on the alert (${where})`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('never makes a category the exact info teal', () => {
      for (const slot of VIZ_SLOTS) {
        expect(deltaE2000(rgb(tokens, `viz-${slot}`), rgb(tokens, 'info-500')), `viz-${slot} vs info-500`).toBeGreaterThanOrEqual(3);
      }
    });
  });
});
