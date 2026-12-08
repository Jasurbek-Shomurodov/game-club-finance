// The public site's 1200×630 link-preview card (og:image): the site's
// near-black canvas with a violet glow, the logo beside the name and the
// search phrase, then the address and hours (or the brand's PCs and
// consoles), and a row of pills at the bottom: the lowest hourly price in
// lime, then PCs and consoles or the brand's branches. Colours are the public
// site's (showcase.css). Like the Yandex Maps price cards, the SVG is drawn by
// Sharp with the bundled Noto Sans, which covers Cyrillic and Uzbek Latin
// (‘ ʻ); text the font cannot draw is dropped instead of showing as boxes.

import '@/lib/telegram/reportFontConfig';
import sharp from 'sharp';
import { drawableText, escapeXml } from '@/lib/googleBusiness/reviewDigestImage';
import { fitLine, textWidth } from '@/lib/yandexMaps/priceCardImage';
import { OG_CARD_HEIGHT, OG_CARD_WIDTH, type OgCardContent } from '@/lib/ogCard';

/** The public site's palette (`--sc-*` in showcase.css). */
const SITE = {
  bg: '#0a0a0a', surface: '#141414', line: '#27272a', ink: '#fafafa', muted: '#a1a1aa', violet: '#8b5cf6', violetSoft: '#c4b5fd', lime: '#a3e635',
};

const PAD = 80;
const TEXT_WIDTH = OG_CARD_WIDTH - PAD * 2;
const LOGO_SIZE = 132;
const LOGO_GAP = 36;
const PILL_HEIGHT = 66;
const PILL_GAP = 16;
const PILL_PAD = 28;

interface Pill { text: string; size: number; width: number; primary: boolean }

/** The price pill and as many chips as fit on one row; a chip that would overflow is left off. */
function pillRow(content: OgCardContent): Pill[] {
  const pills: Pill[] = [];
  let used = 0;
  const add = (raw: string, size: number, primary: boolean) => {
    const text = drawableText(raw);
    if (!text) return;
    const fitted = fitLine(text, size, size - 6, TEXT_WIDTH - PILL_PAD * 2);
    const width = Math.ceil(textWidth(fitted.text, fitted.size) + PILL_PAD * 2);
    const next = used + (pills.length ? PILL_GAP : 0) + width;
    if (next > TEXT_WIDTH) return;
    pills.push({ text: fitted.text, size: fitted.size, width, primary });
    used = next;
  };
  if (content.price) add(content.price, 32, true);
  for (const chip of content.chips) add(chip, 28, false);
  return pills;
}

/** The whole card as SVG; the logo comes in as a data URL so the SVG is self-contained. */
export function buildOgCardSvg(content: OgCardContent, logo: string | null = null): string {
  const width = OG_CARD_WIDTH;
  const height = OG_CARD_HEIGHT;
  const textX = PAD + (logo ? LOGO_SIZE + LOGO_GAP : 0);
  const headWidth = PAD + TEXT_WIDTH - textX;

  // Head: the name and the search phrase, beside the logo when there is one.
  const title = fitLine(drawableText(content.title), 84, 44, headWidth, -1);
  const subtitle = fitLine(drawableText(content.subtitle), 40, 26, headWidth);
  const subtitleGap = 22;
  const headHeight = title.size + subtitleGap + subtitle.size;
  const headTop = PAD + (logo ? Math.max(0, (LOGO_SIZE - headHeight) / 2) : 0);
  const titleBaseline = headTop + title.size * 0.8;
  const subtitleBaseline = headTop + title.size + subtitleGap + subtitle.size * 0.8;
  const headBottom = Math.max(headTop + headHeight, logo ? PAD + LOGO_SIZE : 0);

  // Details: the first line in ink, the rest muted.
  let detailTop = headBottom + 52;
  const details = content.details.map(drawableText).filter(Boolean).slice(0, 2).map((line, index) => {
    const fitted = fitLine(line, index === 0 ? 34 : 30, 22, TEXT_WIDTH);
    const baseline = detailTop + fitted.size * 0.8;
    detailTop += fitted.size + 18;
    return `<text x="${PAD}" y="${baseline.toFixed(1)}" font-size="${fitted.size}" font-weight="${index === 0 ? 700 : 400}" fill="${index === 0 ? SITE.ink : SITE.muted}">${escapeXml(fitted.text)}</text>`;
  });

  // Pills along the bottom.
  const pillTop = height - PAD - PILL_HEIGHT;
  let pillX = PAD;
  const pills = pillRow(content).map((pill) => {
    const x = pillX;
    pillX += pill.width + PILL_GAP;
    const baseline = pillTop + PILL_HEIGHT / 2 + pill.size * 0.36;
    return `<rect x="${x}" y="${pillTop}" width="${pill.width}" height="${PILL_HEIGHT}" rx="${PILL_HEIGHT / 2}" fill="${pill.primary ? SITE.lime : SITE.surface}"${pill.primary ? '' : ` stroke="${SITE.line}" stroke-width="2"`}/>
  <text x="${x + pill.width / 2}" y="${baseline.toFixed(1)}" text-anchor="middle" font-size="${pill.size}" font-weight="${pill.primary ? 800 : 700}" fill="${pill.primary ? SITE.bg : SITE.ink}">${escapeXml(pill.text)}</text>`;
  });

  const logoCenterY = PAD + LOGO_SIZE / 2;
  const logoImage = logo
    ? `<circle cx="${PAD + LOGO_SIZE / 2}" cy="${logoCenterY}" r="${LOGO_SIZE / 2 + 5}" fill="${SITE.violet}"/>
  <image href="${logo}" x="${PAD}" y="${PAD}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#logo)"/>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <radialGradient id="glow" cx="0.88" cy="0.05" r="0.8">
      <stop offset="0" stop-color="${SITE.violet}" stop-opacity="0.55"/>
      <stop offset="0.5" stop-color="${SITE.violet}" stop-opacity="0.12"/>
      <stop offset="1" stop-color="${SITE.violet}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow-low" cx="0" cy="1" r="0.6">
      <stop offset="0" stop-color="${SITE.violet}" stop-opacity="0.22"/>
      <stop offset="1" stop-color="${SITE.violet}" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="logo"><circle cx="${PAD + LOGO_SIZE / 2}" cy="${logoCenterY}" r="${LOGO_SIZE / 2}"/></clipPath>
  </defs>
  <rect width="${width}" height="${height}" fill="${SITE.bg}"/>
  <rect width="${width}" height="${height}" fill="url(#glow)"/>
  <rect width="${width}" height="${height}" fill="url(#glow-low)"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="36" fill="none" stroke="${SITE.line}" stroke-width="2"/>
  <g font-family="Noto Sans">
  ${logoImage}
  <text x="${textX}" y="${titleBaseline.toFixed(1)}" font-size="${title.size}" font-weight="800" letter-spacing="${title.spacing.toFixed(1)}" fill="${SITE.ink}">${escapeXml(title.text)}</text>
  <text x="${textX}" y="${subtitleBaseline.toFixed(1)}" font-size="${subtitle.size}" font-weight="700" fill="${SITE.violetSoft}">${escapeXml(subtitle.text)}</text>
  ${details.join('\n  ')}
  ${pills.join('\n  ')}
  </g>
</svg>`;
}

/** A logo as a round-ready square PNG data URL; null when Sharp cannot read it. */
async function logoDataUrl(bytes: Buffer | null): Promise<string | null> {
  if (!bytes) return null;
  try {
    const png = await sharp(bytes, { density: 144 }).resize(LOGO_SIZE * 2, LOGO_SIZE * 2, { fit: 'cover' }).flatten({ background: SITE.surface }).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function renderOgCardPng(content: OgCardContent, logo: Buffer | null = null): Promise<Buffer> {
  const svg = buildOgCardSvg(content, await logoDataUrl(logo));
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}
