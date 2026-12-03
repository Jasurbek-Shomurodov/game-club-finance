import { describe, expect, it } from 'vitest';
import {
  SHOWCASE_SLUG_PATTERN,
  openStatus,
  normalizeEmail,
  normalizeYoutubeUrl,
  normalizeYandexMapsUrl,
  totalConsoleCount,
  mapLinks,
  buildShowcaseOfferPayload,
  showcaseOfferForm,
  validateShowcaseOffer,
  localizedFromRow,
  pickLocalized,
  brandInsights,
  buildShowcaseBrandPayload,
  clubInsights,
  parsePublicBrand,
  brandLogoUrl,
  logoIcons,
  showcaseBrandForm,
  validateShowcaseBrand,
  buildShowcasePcZonePayload,
  buildShowcaseSettingsPayload,
  lowestHourlyPrice,
  nextSortOrder,
  normalizeExternalUrl,
  normalizeInstagramUrl,
  normalizeTelegramUrl,
  parsePublicShowcase,
  showcaseImagePath,
  showcasePcZoneForm,
  showcaseSettingsForm,
  slugifyClubName,
  telHref,
  totalPcCount,
  validateShowcaseGame,
  validateShowcasePcZone,
  validateShowcaseSettings,
  applyPlaystationModel,
  isStockImageUrl,
  missingLanguages,
  sameShowcaseSettings,
  settingsTranslationGaps,
  showcaseSettingsGaps,
  playstationModel,
  switchZoneKind,
} from './showcase';

describe('slugifyClubName', () => {
  it('builds a valid slug from Latin and Cyrillic names', () => {
    expect(slugifyClubName('Game Zone №1')).toBe('game-zone-1');
    expect(slugifyClubName('Киберклуб Ташкент')).toBe('kiberklub-tashkent');
    expect(SHOWCASE_SLUG_PATTERN.test(slugifyClubName('Game Zone №1'))).toBe(true);
  });
});

describe('links', () => {
  it('keeps only http(s) URLs', () => {
    expect(normalizeExternalUrl('example.com/a')).toBe('https://example.com/a');
    expect(normalizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeExternalUrl('  ')).toBeNull();
    expect(normalizeExternalUrl('/playstation/ps5.svg')).toBeNull();
  });

  it('expands social handles', () => {
    expect(normalizeTelegramUrl('@club')).toBe('https://t.me/club');
    expect(normalizeInstagramUrl('@club')).toBe('https://instagram.com/club');
  });

  it('accepts only Telegram hosts for Telegram links', () => {
    expect(normalizeTelegramUrl('t.me/club')).toBe('https://t.me/club');
    expect(normalizeTelegramUrl('https://t.me/+invite')).toBe('https://t.me/+invite');
    expect(normalizeTelegramUrl('https://telegram.me/club')).toBe('https://telegram.me/club');
    expect(normalizeTelegramUrl('example.com')).toBeNull();
    expect(normalizeTelegramUrl('https://t.me.evil.example/club')).toBeNull();
    expect(normalizeTelegramUrl('https://t.me@evil.example/club')).toBeNull();
    expect(normalizeTelegramUrl('https://t.me/')).toBeNull();
    expect(normalizeTelegramUrl('javascript:alert(1)')).toBeNull();
  });

  it('builds tel links only for real numbers', () => {
    expect(telHref('+998 90 123-45-67')).toBe('tel:+998901234567');
    expect(telHref('ab')).toBeNull();
  });
});

describe('settings form', () => {
  it('proposes a slug from the club name and validates it', () => {
    const form = showcaseSettingsForm(null, 'Neon Arena');
    expect(form.slug).toBe('neon-arena');
    expect(validateShowcaseSettings(form)).toBeNull();
    expect(validateShowcaseSettings({ ...form, slug: '-bad' })).toBe('slug_invalid');
    expect(validateShowcaseSettings({ ...form, instagram_url: 'javascript:x' })).toBe('instagram_invalid');
  });

  it('writes blanks as null and normalizes links', () => {
    const payload = buildShowcaseSettingsPayload({ ...showcaseSettingsForm(null, 'Neon'), telegram_url: '@neon', tagline: { ru: ' ', uz: '', en: '' } });
    expect(payload.telegram_url).toBe('https://t.me/neon');
    expect(payload.tagline).toBeNull();
  });
});

describe('items', () => {
  it('validates games and zones', () => {
    expect(validateShowcaseGame({ title: '', genre: '', image_url: '', sort_order: '10' })).toBe('title_required');
    expect(validateShowcaseGame({ title: 'CS2', genre: '', image_url: '', sort_order: 'x' })).toBe('sort_order_invalid');
    const zone = showcasePcZoneForm(null, 10);
    expect(validateShowcasePcZone(zone)).toBe('name_required');
    expect(validateShowcasePcZone({ ...zone, name: { ru: '', uz: '', en: 'VIP' }, pc_count: '0' })).toBe('pc_count_invalid');
  });

  it('parses the formatted hourly price and keeps a blank price null', () => {
    const zone = { ...showcasePcZoneForm(null, 10), name: { ru: 'VIP', uz: '', en: '' }, price_per_hour: '15 000' };
    expect(buildShowcasePcZonePayload(zone).price_per_hour).toBe(15000);
    expect(buildShowcasePcZonePayload({ ...zone, price_per_hour: '' }).price_per_hour).toBeNull();
  });

  it('places new items after the existing ones', () => {
    expect(nextSortOrder([])).toBe(10);
    expect(nextSortOrder([{ sort_order: 30 }, { sort_order: 5 }])).toBe(40);
  });

  it('names uploads inside the club folder', () => {
    expect(showcaseImagePath('club-1', 'game', 'Cover.PNG', 'abc')).toBe('club-1/game-abc.png');
    expect(showcaseImagePath('club-1', 'hero', 'blob', 'abc')).toBe('club-1/hero-abc.jpg');
  });
});

describe('parsePublicShowcase', () => {
  it('drops unsafe links and malformed rows', () => {
    const parsed = parsePublicShowcase({
      club_name: 'Neon',
      slug: 'neon',
      telegram_url: 'javascript:alert(1)',
      games: [{ id: 'g1', title: 'CS2', image_url: 'https://cdn/x.jpg' }, { id: 'g2', title: '' }, null],
      zones: [{ id: 'z1', name: 'VIP', pc_count: '5', price_per_hour: '20000' }, { id: 'z2', name: 'Pro', pc_count: 3, price_per_hour: null }],
    });
    expect(parsed?.telegram_url).toBeNull();
    expect(parsed?.games).toEqual([{ id: 'g1', title: 'CS2', genre: null, image_url: 'https://cdn/x.jpg' }]);
    expect(totalPcCount(parsed!.zones)).toBe(8);
    expect(lowestHourlyPrice(parsed!.zones)).toBe(20000);
  });

  it('keeps built-in console pictures as site paths and drops other relative images', () => {
    const parsed = parsePublicShowcase({
      club_name: 'Neon',
      slug: 'neon',
      zones: [
        { id: 'z1', name: 'PS5', kind: 'playstation', pc_count: 2, image_url: '/playstation/ps5.svg' },
        { id: 'z2', name: 'VIP', pc_count: 2, image_url: '/secret/page' },
        { id: 'z3', name: 'Pro', pc_count: 2, image_url: 'https://cdn.example/zone.jpg' },
      ],
    });
    expect(parsed?.zones.map((zone) => zone.image_url)).toEqual(['/playstation/ps5.svg', null, 'https://cdn.example/zone.jpg']);
  });

  it('returns null for an unpublished or unknown page', () => {
    expect(parsePublicShowcase(null)).toBeNull();
    expect(parsePublicShowcase({ slug: 'x' })).toBeNull();
  });
});

describe('brand', () => {
  const brandPayload = {
    slug: 'pixel-gaming',
    name: 'Pixel Gaming',
    instagram_url: 'javascript:x',
    clubs: [
      {
        club_name: 'Pixel Chilonzor', slug: 'chilonzor',
        games: [{ id: 'g1', title: 'CS2' }, { id: 'g2', title: 'Dota 2' }],
        zones: [
          { id: 'z1', name: 'Standard', pc_count: 20, gpu: 'RTX 4060', monitor: '24" 165 Hz', price_per_hour: 12000 },
          { id: 'z2', name: 'VIP', pc_count: 8, gpu: 'RTX 4080', monitor: '27" 240 Гц', price_per_hour: 25000 },
        ],
      },
      { club_name: 'Pixel Yunusobod', slug: 'yunusobod', games: [{ id: 'g3', title: 'cs2 ' }], zones: [{ id: 'z3', name: 'Pro', pc_count: 6, price_per_hour: 15000 }] },
      { slug: 'broken' },
    ],
  };

  it('parses clubs and drops unsafe links and broken clubs', () => {
    const brand = parsePublicBrand(brandPayload);
    expect(brand?.instagram_url).toBeNull();
    expect(parsePublicBrand({ ...brandPayload, telegram_channel_url: 'https://t.me/pixel', telegram_group_url: 'javascript:x' })).toMatchObject({
      telegram_channel_url: 'https://t.me/pixel', telegram_group_url: null,
    });
    expect(brand?.clubs.map((club) => club.slug)).toEqual(['chilonzor', 'yunusobod']);
    expect(parsePublicBrand({ slug: 'x' })).toBeNull();
  });

  it('uses the first club logo as the brand logo and tab icon', () => {
    const brand = parsePublicBrand({
      ...brandPayload,
      clubs: [brandPayload.clubs[0], { ...brandPayload.clubs[1], logo_url: 'https://cdn.example/logo.jpg' }],
    })!;
    expect(brandLogoUrl(brand)).toBe('https://cdn.example/logo.jpg');
    expect(logoIcons(brandLogoUrl(brand))).toEqual({ icon: '/api/logo-icon?src=https%3A%2F%2Fcdn.example%2Flogo.jpg', apple: 'https://cdn.example/logo.jpg' });
    expect(brandLogoUrl(parsePublicBrand(brandPayload)!)).toBeNull();
    expect(logoIcons(null)).toBeUndefined();
  });

  it('summarizes one club', () => {
    const club = parsePublicBrand(brandPayload)!.clubs[0];
    expect(clubInsights(club)).toEqual({
      pcCount: 28, consoleCount: 0, zoneCount: 2, gameCount: 2, minPrice: 12000, maxPrice: 25000, topGpu: 'RTX 4080', maxRefreshHz: 240,
    });
  });

  it('summarizes the whole brand with distinct game titles', () => {
    expect(brandInsights(parsePublicBrand(brandPayload)!)).toEqual({ clubCount: 2, pcCount: 34, consoleCount: 0, gameCount: 2, minPrice: 12000 });
  });

  it('validates the brand form', () => {
    const form = { ...showcaseBrandForm(null), slug: 'pixel-gaming' };
    expect(validateShowcaseBrand(form)).toBe('brand_name_required');
    expect(validateShowcaseBrand({ ...form, name: 'Pixel Gaming' })).toBeNull();
    expect(validateShowcaseBrand({ ...form, name: 'Pixel Gaming', telegram_channel_url: 'javascript:x' })).toBe('telegram_invalid');
    expect(validateShowcaseBrand({ ...form, name: 'Pixel Gaming', telegram_group_url: 'javascript:x' })).toBe('telegram_invalid');
    expect(buildShowcaseBrandPayload({ ...form, name: 'Pixel', telegram_channel_url: '@pixel', telegram_group_url: 'https://t.me/+invite' })).toMatchObject({
      telegram_channel_url: 'https://t.me/pixel', telegram_group_url: 'https://t.me/+invite',
    });
    // Phone, hours and booking Telegram are per club; saving the brand clears the old brand-wide values.
    expect(buildShowcaseBrandPayload({ ...form, name: ' Pixel ', instagram_url: '@pixel' })).toMatchObject({
      name: 'Pixel', instagram_url: 'https://instagram.com/pixel', telegram_url: null, phone: null, opening_hours: null,
    });
  });
});

describe('structured PC specs', () => {
  const zone = { ...showcasePcZoneForm(null, 10), name: { ru: 'VIP', uz: '', en: '' } };

  it('validates monitor size in inches and refresh rate', () => {
    expect(validateShowcasePcZone({ ...zone, monitor_size_inches: '27,5', monitor_refresh_hz: '240' })).toBeNull();
    expect(validateShowcasePcZone({ ...zone, monitor_size_inches: '5' })).toBe('monitor_size_invalid');
    expect(validateShowcasePcZone({ ...zone, monitor_size_inches: 'big' })).toBe('monitor_size_invalid');
    expect(validateShowcasePcZone({ ...zone, monitor_refresh_hz: '144.5' })).toBe('monitor_refresh_invalid');
  });

  it('saves numbers and blank equipment as null', () => {
    const payload = buildShowcasePcZonePayload({ ...zone, monitor_size_inches: '27,5', monitor_refresh_hz: '240', mouse: ' Logitech G Pro ', keyboard: '' });
    expect(payload).toMatchObject({ monitor_size_inches: 27.5, monitor_refresh_hz: 240, mouse: 'Logitech G Pro', keyboard: null });
    expect(buildShowcasePcZonePayload(zone)).toMatchObject({ monitor_size_inches: null, monitor_refresh_hz: null });
  });

  it('prefers the structured refresh rate for insights', () => {
    const club = parsePublicShowcase({
      club_name: 'X', slug: 'x', games: [],
      zones: [{ id: 'z', name: 'VIP', pc_count: 5, monitor: '24" 144 Hz', monitor_refresh_hz: 360, monitor_size_inches: '27', mouse: 'G Pro' }],
    })!;
    expect(club.zones[0]).toMatchObject({ monitor_size_inches: 27, monitor_refresh_hz: 360, mouse: 'G Pro', keyboard: null });
    expect(clubInsights(club).maxRefreshHz).toBe(360);
  });
});

describe('languages', () => {
  it('stores each filled language and keeps the first as the fallback column', () => {
    const form = { ...showcaseSettingsForm(null, 'Neon'), tagline: { ru: '', uz: ' Zo‘r klub ', en: 'Great club' } };
    expect(buildShowcaseSettingsPayload(form)).toMatchObject({
      tagline: 'Zo‘r klub',
      translations: { tagline: { uz: 'Zo‘r klub', en: 'Great club' }, headline: {} },
    });
  });

  it('opens a page saved before translations with its text under Russian', () => {
    expect(localizedFromRow(undefined, 'tagline', 'Старый текст')).toEqual({ ru: 'Старый текст', uz: '', en: '' });
    expect(localizedFromRow({ tagline: { en: 'Hi' } }, 'tagline', 'Старый')).toEqual({ ru: '', uz: '', en: 'Hi' });
  });

  it('shows visitors their language, then the next filled one, then the old column', () => {
    const raw = { club_name: 'X', slug: 'x', tagline: 'legacy', translations: { tagline: { ru: 'Привет', en: 'Hello' } }, games: [], zones: [] };
    expect(parsePublicShowcase(raw, 'en')?.tagline).toBe('Hello');
    expect(parsePublicShowcase(raw, 'uz')?.tagline).toBe('Привет');
    expect(parsePublicShowcase({ ...raw, translations: {} }, 'uz')?.tagline).toBe('legacy');
    expect(pickLocalized({ ru: 5 }, 'ru', null)).toBeNull();
    const brand = parsePublicBrand({ slug: 'b', name: 'B', translations: { tagline: { uz: 'Salom' } }, clubs: [raw] }, 'uz');
    expect(brand?.tagline).toBe('Salom');
    expect(brand?.clubs[0].tagline).toBe('Привет');
  });
});

describe('offers', () => {
  it('needs a name in at least one language and saves the price and badge', () => {
    const form = showcaseOfferForm(null, 10);
    expect(validateShowcaseOffer(form)).toBe('offer_title_required');
    const filled = { ...form, title: { ru: '', uz: 'Tungi paket', en: 'Night package' }, badge: ' 2+1 ', price: '50 000', time_window: '22:00 – 08:00' };
    expect(validateShowcaseOffer(filled)).toBeNull();
    expect(buildShowcaseOfferPayload(filled)).toMatchObject({
      title: 'Tungi paket', badge: '2+1', price: 50000, time_window: '22:00 – 08:00', is_active: true,
      translations: { title: { uz: 'Tungi paket', en: 'Night package' }, description: {} },
    });
  });

  it('shows visitors each offer in their language and drops nameless ones', () => {
    const club = parsePublicShowcase({
      club_name: 'X', slug: 'x', games: [], zones: [],
      offers: [
        { id: 'o1', title: 'Ночной', translations: { title: { en: 'Night' }, description: { ru: 'Всю ночь' } }, badge: 'NIGHT', price: '60000', time_window: '22:00 – 08:00' },
        { id: 'o2', title: '' },
      ],
    }, 'en')!;
    expect(club.offers).toEqual([{ id: 'o1', title: 'Night', description: 'Всю ночь', badge: 'NIGHT', price: 60000, time_window: '22:00 – 08:00' }]);
  });
});

describe('map links', () => {
  it('searches the club name and address in both maps', () => {
    expect(mapLinks({ club_name: 'Pixel Gaming', address: 'Matbuotchilar 17' })).toEqual({
      yandex: 'https://yandex.uz/maps/?text=Pixel%20Gaming%2C%20Matbuotchilar%2017',
      google: 'https://www.google.com/maps/search/?api=1&query=Pixel%20Gaming%2C%20Matbuotchilar%2017',
    });
    expect(mapLinks({ club_name: 'X', address: '  ' })).toBeNull();
  });

  it('opens the saved Yandex place instead of guessing from the address', () => {
    const place = 'https://yandex.uz/maps/org/pixel_gaming/76261965061/';
    expect(mapLinks({ club_name: 'Pixel', address: 'Zargarlik 30A', yandex_maps_url: place })?.yandex).toBe(place);
    expect(mapLinks({ club_name: 'Pixel', address: 'Zargarlik 30A', yandex_maps_url: 'https://evil.example/maps/' })?.yandex)
      .toBe('https://yandex.uz/maps/?text=Pixel%2C%20Zargarlik%2030A');
  });

  it('accepts only Yandex Maps links for the saved place', () => {
    expect(normalizeYandexMapsUrl('yandex.uz/maps/org/pixel_gaming/76261965061/')).toBe('https://yandex.uz/maps/org/pixel_gaming/76261965061/');
    expect(normalizeYandexMapsUrl('http://www.yandex.ru/maps/-/CHu1abc')).toBe('https://www.yandex.ru/maps/-/CHu1abc');
    expect(normalizeYandexMapsUrl('https://yandex.uz/search/?text=x')).toBeNull();
    expect(normalizeYandexMapsUrl('https://notyandex.uz/maps/')).toBeNull();
    expect(normalizeYandexMapsUrl('javascript:alert(1)')).toBeNull();
    const form = showcaseSettingsForm(null, 'Neon');
    expect(validateShowcaseSettings({ ...form, yandex_maps_url: 'https://maps.google.com/x' })).toBe('yandex_maps_invalid');
    expect(buildShowcaseSettingsPayload({ ...form, yandex_maps_url: ' yandex.uz/maps/org/a/1/ ' }).yandex_maps_url).toBe('https://yandex.uz/maps/org/a/1/');
    expect(parsePublicShowcase({ club_name: 'N', slug: 'n', yandex_maps_url: 'https://evil.example/' })?.yandex_maps_url).toBeNull();
  });
});

describe('PlayStation zones', () => {
  it('saves console fields only for PlayStation and PC fields only for PCs', () => {
    const base = { ...showcasePcZoneForm(null, 10, 'playstation'), name: { ru: 'PS5 lounge', uz: '', en: '' }, pc_count: '3', console: 'PlayStation 5', controllers: '2', cpu: 'stale', mouse: 'stale', headset: 'Pulse 3D' };
    expect(base.kind).toBe('playstation');
    expect(buildShowcasePcZonePayload(base)).toMatchObject({ kind: 'playstation', console: 'PlayStation 5', controllers: 2, cpu: null, mouse: null, headset: null, chair: null, peripherals: null });
    expect(buildShowcasePcZonePayload({ ...base, kind: 'pc', cpu: 'i5' })).toMatchObject({ kind: 'pc', console: null, controllers: null, cpu: 'i5' });
    expect(validateShowcasePcZone({ ...base, controllers: '25' })).toBe('controllers_invalid');
  });

  it('prefills a new PlayStation zone so only the count and price are left', () => {
    expect(showcasePcZoneForm(null, 10, 'playstation')).toMatchObject({
      console: 'PlayStation 5',
      controllers: '2',
      name: { ru: 'PlayStation 5', uz: 'PlayStation 5', en: 'PlayStation 5' },
      image_url: '/playstation/ps5.svg',
    });
    expect(showcasePcZoneForm(null, 10, 'pc')).toMatchObject({ console: '', image_url: '' });
  });

  it('a chosen console replaces the prefilled name and picture but never the club\'s own', () => {
    const prefilled = showcasePcZoneForm(null, 10, 'playstation');
    expect(applyPlaystationModel(prefilled, 'ps3')).toMatchObject({ console: 'PlayStation 3', image_url: '/playstation/ps3.svg', name: { en: 'PlayStation 3' } });
    const own = { ...prefilled, name: { ru: 'Общий зал', uz: '', en: '' }, image_url: 'https://cdn.example/hall.jpg', controllers: '4' };
    expect(applyPlaystationModel(own, 'ps3')).toMatchObject({ console: 'PlayStation 3', controllers: '4', image_url: 'https://cdn.example/hall.jpg', name: { ru: 'Общий зал' } });
  });

  it('reads older free-text consoles and requires a model for the rest', () => {
    expect(playstationModel('playstation 3')).toBe('ps3');
    expect(playstationModel('PS5 Pro')).toBe('ps5');
    expect(playstationModel('Xbox')).toBeNull();
    const form = { ...showcasePcZoneForm(null, 10, 'playstation'), console: 'Xbox' };
    expect(validateShowcasePcZone(form)).toBe('console_required');
  });

  it('switching zone type brings the preset in and takes it out again', () => {
    const console5 = switchZoneKind(showcasePcZoneForm(null, 10, 'pc'), 'playstation');
    expect(console5).toMatchObject({ kind: 'playstation', console: 'PlayStation 5', image_url: '/playstation/ps5.svg' });
    expect(switchZoneKind(console5, 'pc')).toMatchObject({ kind: 'pc', image_url: '', name: { en: '' } });
  });

  it('saves the built-in console picture as a site path and still accepts external links', () => {
    const form = { ...showcasePcZoneForm(null, 10, 'playstation'), pc_count: '2' };
    expect(validateShowcasePcZone(form)).toBeNull();
    expect(buildShowcasePcZonePayload(form).image_url).toBe('/playstation/ps5.svg');
    expect(buildShowcasePcZonePayload({ ...form, image_url: 'cdn.example/a.jpg' }).image_url).toBe('https://cdn.example/a.jpg');
  });

  it('counts consoles apart from computers and keeps TVs out of the monitor insight', () => {
    const club = parsePublicShowcase({
      club_name: 'X', slug: 'x', games: [],
      zones: [
        { id: 'z1', kind: 'pc', name: 'VIP', pc_count: 10, monitor_refresh_hz: 240 },
        { id: 'z2', kind: 'playstation', name: 'PS5', pc_count: 3, console: 'PS5 Pro', controllers: 2, monitor_refresh_hz: 120, gpu: 'ignored' },
        { id: 'z3', kind: 'nonsense', name: 'Old', pc_count: 4 },
      ],
    })!;
    expect(club.zones.map((zone) => zone.kind)).toEqual(['pc', 'playstation', 'pc']);
    expect(totalConsoleCount(club.zones)).toBe(3);
    expect(clubInsights(club)).toMatchObject({ pcCount: 14, consoleCount: 3, maxRefreshHz: 240, topGpu: null });
  });
});

describe('contact links', () => {
  it('normalizes email and YouTube and rejects bad values', () => {
    expect(normalizeEmail(' Info@Pixel.uz ')).toBe('info@pixel.uz');
    expect(normalizeEmail('nope')).toBeNull();
    expect(normalizeYoutubeUrl('@pixelgaming')).toBe('https://youtube.com/@pixelgaming');
    const form = { ...showcaseSettingsForm(null, 'Neon'), email: 'bad', youtube_url: '' };
    expect(validateShowcaseSettings(form)).toBe('email_invalid');
    expect(validateShowcaseSettings({ ...form, email: '', youtube_url: 'javascript:x' })).toBe('youtube_invalid');
    expect(buildShowcaseBrandPayload({ ...showcaseBrandForm(null), name: 'P', slug: 'pp-x', email: 'A@B.CO' })).toMatchObject({ email: 'a@b.co' });
    expect(buildShowcaseSettingsPayload({ ...showcaseSettingsForm(null, 'Neon'), phone: '91 407 12 28' }).phone).toBe('+998 91 407 12 28');
    expect(showcaseSettingsForm({ phone: '+998914071228' } as Parameters<typeof showcaseSettingsForm>[0], 'Neon').phone).toBe('+998 91 407 12 28');
  });
});

describe('club order on the brand page', () => {
  it('saves a whole-number position and refuses anything else', () => {
    const form = { ...showcaseSettingsForm(null, 'Pixel'), sort_order: '1' };
    expect(validateShowcaseSettings(form)).toBeNull();
    expect(buildShowcaseSettingsPayload(form).sort_order).toBe(1);
    expect(validateShowcaseSettings({ ...form, sort_order: 'first' })).toBe('sort_order_invalid');
    expect(showcaseSettingsForm(null, 'Pixel').sort_order).toBe('0');
  });
});

describe('zone names per language', () => {
  it('saves every language and shows visitors their own', () => {
    const form = { ...showcasePcZoneForm(null, 10), name: { ru: 'Общий зал', uz: 'Umumiy zal', en: ' Main hall ' } };
    expect(buildShowcasePcZonePayload(form)).toMatchObject({ name: 'Общий зал', translations: { name: { ru: 'Общий зал', uz: 'Umumiy zal', en: 'Main hall' } } });
    const raw = { club_name: 'X', slug: 'x', games: [], zones: [{ id: 'z', name: 'Общий зал', pc_count: 20, translations: { name: { en: 'Main hall', uz: 'Umumiy zal' } } }] };
    expect(parsePublicShowcase(raw, 'en')?.zones[0].name).toBe('Main hall');
    expect(parsePublicShowcase(raw, 'uz')?.zones[0].name).toBe('Umumiy zal');
    expect(parsePublicShowcase({ ...raw, zones: [{ id: 'z', name: 'Общий зал', pc_count: 20 }] }, 'en')?.zones[0].name).toBe('Общий зал');
  });

  it('opens an old zone with its single name under Russian', () => {
    expect(showcasePcZoneForm({ id: 'z', club_id: 'c', name: 'Кабинка', pc_count: 5 } as never, 10).name).toEqual({ ru: 'Кабинка', uz: '', en: '' });
  });
});

describe('openStatus', () => {
  // 2026-10-26 18:30 in Tashkent (UTC+5).
  const evening = new Date('2026-10-26T13:30:00Z');
  // 03:00 in Tashkent.
  const night = new Date('2026-10-26T22:00:00Z');

  it('reads 24/7 and daily ranges, including past midnight', () => {
    expect(openStatus('24/7', night)).toBe('open');
    expect(openStatus('10:00 – 02:00', evening)).toBe('open');
    expect(openStatus('10:00 – 02:00', night)).toBe('closed');
    expect(openStatus('09:00-18:00', evening)).toBe('closed');
    expect(openStatus('10.00—04.00', night)).toBe('open');
  });

  it('shows nothing for text it cannot read', () => {
    expect(openStatus('Every day', evening)).toBeNull();
    expect(openStatus(null, evening)).toBeNull();
    expect(openStatus('25:00 - 99:00', evening)).toBeNull();
  });
});

describe('page settings form helpers', () => {
  const complete = {
    ...showcaseSettingsForm(null, 'Pixel'),
    headline: { ru: 'Пиксель', uz: 'Piksel', en: 'Pixel' },
    address_localized: { ru: 'Заргарлик 30А', uz: 'Zargarlik 30A', en: 'Zargarlik 30A' },
    hero_image_url: 'https://cdn.example.uz/club/hero.jpg',
    google_maps_url: 'https://maps.app.goo.gl/abc',
    yandex_maps_url: 'https://yandex.uz/maps/org/pixel/1/',
    phone: '+998 91 407 12 28',
    gallery: ['https://cdn.example.uz/club/1.jpg'],
  };

  it('lists the languages a started text lacks, and none for an empty text', () => {
    expect(missingLanguages({ ru: 'Привет', uz: ' ', en: 'Hi' })).toEqual(['uz']);
    expect(missingLanguages({ ru: '', uz: '', en: '' })).toEqual([]);
  });

  it('counts the missing texts per language across the form', () => {
    const form = { ...complete, tagline: { ru: 'Клуб', uz: '', en: '' }, branch: { ru: 'Центр', uz: 'Markaz', en: '' } };
    expect(settingsTranslationGaps(form)).toEqual({ ru: 0, uz: 1, en: 2 });
  });

  it('flags stock photo links only', () => {
    expect(isStockImageUrl('https://images.unsplash.com/photo-1542751371?w=1600')).toBe(true);
    expect(isStockImageUrl('images.pexels.com/photos/1.jpg')).toBe(true);
    expect(isStockImageUrl('https://xyz.supabase.co/storage/v1/object/public/showcase/a.jpg')).toBe(false);
    expect(isStockImageUrl('https://notunsplash.com/a.jpg')).toBe(false);
    expect(isStockImageUrl('')).toBe(false);
  });

  it('lists what the page still lacks, in form order', () => {
    expect(showcaseSettingsGaps(complete)).toEqual([]);
    expect(showcaseSettingsGaps({
      ...complete,
      tagline: { ru: 'Клуб', uz: '', en: '' },
      hero_image_url: 'https://images.unsplash.com/photo-1',
      google_maps_url: '',
      gallery: [],
    })).toEqual(['translations', 'hero_stock', 'google_maps', 'gallery']);
    expect(showcaseSettingsGaps(showcaseSettingsForm(null, 'Pixel'))).toEqual(['hero_image', 'address', 'google_maps', 'yandex_maps', 'phone', 'gallery']);
  });

  it('tells unsaved edits apart from the saved form', () => {
    const saved = showcaseSettingsForm(null, 'Pixel');
    expect(sameShowcaseSettings(saved, showcaseSettingsForm(null, 'Pixel'))).toBe(true);
    expect(sameShowcaseSettings(saved, { ...saved, phone: '+998 90 000 00 00' })).toBe(false);
  });

  it('saves the first filled address language as the plain address and opens a plain-only address under Russian', () => {
    const payload = buildShowcaseSettingsPayload({ ...complete, address_localized: { ru: '', uz: ' Zargarlik 30A ', en: 'Zargarlik 30A' } });
    expect(payload.address).toBe('Zargarlik 30A');
    expect(payload.translations.address).toEqual({ uz: 'Zargarlik 30A', en: 'Zargarlik 30A' });
    expect(buildShowcaseSettingsPayload({ ...complete, address_localized: { ru: '', uz: '', en: '' } }).address).toBeNull();
    const legacy = showcaseSettingsForm({ address: 'Matbuotchilar 17', translations: {} } as unknown as Parameters<typeof showcaseSettingsForm>[0], 'Pixel');
    expect(legacy.address_localized).toEqual({ ru: 'Matbuotchilar 17', uz: '', en: '' });
  });
});
