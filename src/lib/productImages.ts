/**
 * Pictures of bar products.
 *
 * A product has no picture of its own in the database yet, so pictures come
 * from a library of files looked up by the product's name. Both clubs sell the
 * same brands, so one library serves both; it is not club data.
 *
 * The files live in private Cloudflare R2 storage
 * (`src/lib/barProductImageStore.ts` says where). The app serves them itself,
 * to members of a club only, through `/api/bar-product-images/[file]`, which
 * answers only for the file names listed here and for uploads.
 * `assets/bar-products/` is a local upload source of the library, kept out of
 * git (the repository is public and the pack shots belong to the brands);
 * nothing in the app reads it.
 *
 * An owner can upload a picture for a product name on Products. Such an
 * override wins over the library; `src/lib/productImageOverrides.ts` loads them.
 *
 * A product with no picture in the library is shown as a drawn tile of its
 * kind (`productArtKind`), picked from its category and a few words of its
 * name. `ProductImage` in PresentationFoundation draws both.
 */

/** Where the picture files are served from: the members-only route in front of R2. */
export const PRODUCT_IMAGE_BASE_PATH = '/api/bar-product-images';

/**
 * The library key of a product name: lower case, trimmed, runs of spaces
 * collapsed and a decimal comma turned into a point, so "GAZLI SUV 0,5" and
 * "Gazli suv 0.5" share one picture.
 */
export function productImageKey(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/,/g, '.');
}

/**
 * The library: `productImageKey(name)` → file name under `library/` in the
 * pictures bucket. Several names may point at one file. Adding a picture is one
 * file uploaded there and one line here. The file names are also the picture
 * route's allowlist: list only pictures.
 */
export const PRODUCT_IMAGE_FILES: Record<string, string> = {
  'bez gaz 0.5': 'water-still.jpg',
  'без газ 0.5': 'water-still.jpg',
  'без газ 1л': 'water-still.jpg',
  'bez gaz 1.5l bon aqua': 'water-still.jpg',
  'gazli suv 0.5': 'water-sparkling.jpg',
  'газированный 0.5': 'water-sparkling.jpg',
  'газированный 1л': 'water-sparkling.jpg',
  'ер ёнгок 25 гр': 'peanut.jpg',
  'орик данак 25 гр': 'apricot-kernel.jpg',
  'шорданак кота': 'apricot-kernel.jpg',
  'brunne': 'brownie.jpg',
  'бруни': 'brownie.jpg',
  'булочка': 'bun.jpg',
  'bulichkali sasiska': 'sausage-roll.jpg',
  '18+': 'energy-18.jpg',
  '18+ energetik kattta': 'energy-18.jpg',
  'grizzy': 'grizzly.jpg',
  'гризли 100 гр': 'grizzly.jpg',
  'гризли 55 гр': 'grizzly.jpg',
  'чипс tm hroom': 'hroom.jpg',
  'ixlos 10.000': 'qurt.jpg',
  'ixlos 10.000 sum': 'qurt.jpg',
  'ixlos 15.000': 'qurt.jpg',
  'ixlos 15.000 sum': 'qurt.jpg',
  'pepsi 0.5': 'pepsi-bottle.jpg',
  'pepsi 0.449 banichniy': 'pepsi-can.jpg',
  'пепси жб': 'pepsi-can.jpg',
  'redbull katta': 'red-bull.jpg',
  'redbull kichik': 'red-bull.jpg',
  'ред булл маленький': 'red-bull.jpg',
  'ред булл средний': 'red-bull.jpg',
  'pringles 165 gr': 'pringles.jpg',
  'прингелс': 'pringles.jpg',
  'bounty 2x': 'bounty.jpg',
  'bounty 3x': 'bounty.jpg',
  'баунти кичик': 'bounty.jpg',
  'боржоми 0.33': 'borjomi.jpg',
  'borjome': 'borjomi.jpg',
  'боржоми жб': 'borjomi-can.jpg',
  'chortoq 0.3': 'chortoq.jpg',
  'chortoq 0.5': 'chortoq.jpg',
  'chortoq 0.7': 'chortoq.jpg',
  'gorilla': 'gorilla.jpg',
  'горилла': 'gorilla.jpg',
  'lit energi': 'lit-energy.jpg',
  'бурн': 'burn.jpg',
  'торнадо': 'tornado.jpg',
  'flash': 'flash.jpg',
  'флеш': 'flash.jpg',
  'orbit': 'orbit.jpg',
  'чоко пай 12шт': 'choco-pie.jpg',
  'чоко пай 6 шт': 'choco-pie.jpg',
  'рошен': 'roshen.jpg',
  'барни': 'barni.jpg',
  'kirieshki': 'kirieshki.jpg',
  'kirieshki katta': 'kirieshki.jpg',
  'кирешки': 'kirieshki.jpg',
  'bi fresh': 'bi-fresh.jpg',
  'би фреш': 'bi-fresh.jpg',
  'montela': 'montella.jpg',
  'монтелла 450 жб': 'montella.jpg',
  'rich': 'rich.jpg',
  'sok bliss': 'bliss.jpg',
  'sok dena': 'dena.jpg',
  'сочная долина 0.5': 'sochnaya-dolina.jpg',
  'barbecian': 'barbican.jpg',
  'алой': 'aloe.jpg',
  'xot dog': 'hot-dog.jpg',
  'xot dog katta': 'hot-dog.jpg',
  'хот дог': 'hot-dog.jpg',
  'senvich': 'sandwich.jpg',
  'сенгвич': 'sandwich.jpg',
  'чизбургер': 'cheeseburger.jpg',
  'круассан': 'croissant.jpg',
  'qurt katta': 'qurt.jpg',
  'qurt kichik': 'qurt.jpg',
  'qurt mini': 'qurt.jpg',
  'kofe': 'coffee.jpg',
  'limon choy katta': 'lemon-tea.jpg',
  'limon choy kichik': 'lemon-tea.jpg',
  'фисташка кичик': 'pistachio.jpg',
  'фисташка кота': 'pistachio.jpg',
  'хандон писта 25 гр': 'pistachio.jpg',
  'хандон писта чакилган 25 гр': 'pistachio.jpg',
  'бодом 25 гр': 'almond.jpg',
  'бодом котта': 'almond.jpg',
  'twix katta': 'twix.png',
  'twix kichik': 'twix.png',
  'твикс кичкина': 'twix.png',
  'орео': 'oreo.png',
  'coca cola 0.5': 'coca-cola.png',
  'coca cola 1.5l': 'coca-cola.png',
  'coca cola 1l': 'coca-cola.png',
  'кока кола 0.5': 'coca-cola.png',
  'кока кола 1.5': 'coca-cola.png',
  'кока кола 1л': 'coca-cola.png',
  'cola 0.45 banichniy': 'coca-cola-can.png',
  'кока кола жб 250 мл': 'coca-cola-can.png',
  'кола жб': 'coca-cola-can.png',
  'кола жб 250': 'coca-cola-can.png',
  'coca cola butilka': 'coca-cola-glass.png',
  'кола бутылка': 'coca-cola-glass.png',
  'fanta 0.5': 'fanta-bottle.jpg',
  'fanta 1.5': 'fanta-bottle.jpg',
  'fanta 1l': 'fanta-bottle.jpg',
  'фанта 0.5': 'fanta-bottle.jpg',
  'фанта 1.5': 'fanta-bottle.jpg',
  'фанта 1л': 'fanta-bottle.jpg',
  'fanta 0.449 banichniy': 'fanta-can.png',
  'фанта жб': 'fanta-can.png',
  'фанта жб 250 мл': 'fanta-can.png',
  'фанта жб импорт': 'fanta-can.png',
  'fanta butilka': 'fanta-glass.png',
  'фанта бутылка': 'fanta-glass.png',
  'sprite 0.5': 'sprite-bottle.jpg',
  'спрайт 0.5': 'sprite-bottle.jpg',
  'спрайт 1.5': 'sprite-bottle.jpg',
  'спрайт 1л': 'sprite-bottle.jpg',
  'fuse tea 0.5': 'fuse-tea.png',
  'fuse tea 1.5': 'fuse-tea.png',
  'fuste 1l': 'fuse-tea.png',
  'фусте 0.5': 'fuse-tea.png',
  'фусте 1л': 'fuse-tea.png',
  'швапс': 'schweppes.png',
  'cappy 1l': 'cappy.jpg',
  'каппе апелсин': 'cappy.jpg',
  'палпи': 'pulpy.jpg',
  'палпи 1 л': 'pulpy.jpg',
  'adrenalin': 'adrenaline.webp',
  'адреналин': 'adrenaline.webp',
  'киндер шоколад': 'kinder-chocolate.png',
  'киндер делис': 'kinder-delice.png',
  'lays 140': 'lays.png',
  'lays 70': 'lays.png',
  'лайс 140 гр': 'lays.png',
  'лайс 70 гр': 'lays.png',
  'тредент': 'trident.jpg',
  'super kontik': 'super-kontik.png',
  'супер контик': 'super-kontik.png',
  'монстр': 'monster.webp',
  'snickers katta': 'snickers.jpg',
  'snickers kichik': 'snickers.jpg',
  'сникерс кичик': 'snickers.jpg',
};

/** Uploaded pictures: `productImageKey(name)` → file name. */
export type ProductImageOverrides = Readonly<Record<string, string>>;

/** The picture types an upload may be, with the extension each is stored under. */
export const PRODUCT_PICTURE_TYPES = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  png: 'image/png',
} as const;

export type ProductPictureExtension = keyof typeof PRODUCT_PICTURE_TYPES;

/** The names uploads are given (`customProductImageFile` in barProductImageStore.ts), and nothing else. */
const CUSTOM_FILE = /^c-[0-9a-f]{32}-[0-9a-z]{1,12}\.(webp|jpg|png)$/;

export function isCustomProductImageFile(file: string): boolean {
  return CUSTOM_FILE.test(file);
}

/** The picture of a product, as a path the browser can load, or null when it has none. An uploaded picture wins over the library's. */
export function productImageSrc(
  name: string | null | undefined,
  overrides: ProductImageOverrides = {},
  files: Readonly<Record<string, string>> = PRODUCT_IMAGE_FILES,
): string | null {
  const key = productImageKey(name);
  if (!key) return null;
  const source = [overrides, files].find((pictures) => Object.prototype.hasOwnProperty.call(pictures, key));
  const file = source?.[key];
  return file ? `${PRODUCT_IMAGE_BASE_PATH}/${file}` : null;
}

/** The drawn tiles that stand in for a product with no picture. */
export const PRODUCT_ART_KINDS = [
  'water',
  'soda',
  'juice',
  'energy',
  'coffee',
  'chips',
  'nuts',
  'chocolate',
  'candy',
  'gum',
  'pastry',
  'hotFood',
  'dairy',
  'qurt',
  'other',
] as const;

export type ProductArtKind = (typeof PRODUCT_ART_KINDS)[number];

type KindStems = ReadonlyArray<readonly [ProductArtKind, readonly string[]]>;

/**
 * Category words in Russian, Uzbek and English, as the start of a word. The
 * order decides a category that names two things: "Газировка и соки" is soda
 * (a juice is then told apart by its name), "Жвачка и конфеты" is candy (gum
 * by its name).
 */
const CATEGORY_STEMS: KindStems = [
  ['energy', ['энерг', 'energ']],
  ['soda', ['газ', 'gaz', 'soda', 'лимонад', 'limonad', 'напит', 'ichimlik', 'drink']],
  ['juice', ['сок', 'нектар', 'sharbat', 'juice', 'nektar']],
  ['water', ['вод', 'suv', 'water', 'минерал', 'mineral']],
  ['coffee', ['кофе', 'чай', 'kofe', 'qahva', 'choy', 'coffee', 'tea']],
  ['chips', ['чипс', 'сухар', 'снек', 'chips', 'crisps', 'cracker', 'suxar', 'snack', 'snek']],
  ['nuts', ['орех', 'семеч', 'yong', 'pista', 'nut', 'seed']],
  ['chocolate', ['шокол', 'батонч', 'shokol', 'baton', 'choco']],
  ['candy', ['конфет', 'леден', 'мармелад', 'konfet', 'candy', 'candies', 'marmelad']],
  ['gum', ['жвач', 'резин', 'saqich', 'gum']],
  ['pastry', ['выпеч', 'сладост', 'булоч', 'десерт', 'pishiriq', 'shirin', 'pastry', 'pastries', 'bakery', 'sweets', 'dessert']],
  ['hotFood', ['горяч', 'еда', 'блюд', 'issiq', 'ovqat', 'taom', 'hot', 'food', 'meal']],
  ['qurt', ['курт', 'қурт', 'qurt', 'kurt']],
  ['dairy', ['молоч', 'молок', 'sut', 'milk', 'dairy']],
];

/** A few name words, for a product whose category says nothing (none, "Прочее") or names two kinds. */
const NAME_STEMS: KindStems = [
  ['energy', ['энерг', 'energ', 'адреналин', 'adrenalin', 'горилла', 'gorilla', 'монстр', 'monster', 'флэш', 'флеш', 'flash', 'burn', 'булл', 'bull']],
  ['juice', ['сок', 'нектар', 'sharbat', 'juice', 'nektar']],
  ['water', ['вод', 'suv', 'water', 'минерал', 'mineral']],
  ['soda', ['кола', 'cola', 'пепси', 'pepsi', 'фанта', 'fanta', 'спрайт', 'sprite', 'лимонад', 'limonad', 'газ', 'gaz']],
  ['coffee', ['кофе', 'чай', 'kofe', 'qahva', 'choy', 'coffee', 'tea', 'капучино', 'cappuccino', 'латте', 'latte', 'американо', 'americano', 'эспрессо', 'espresso']],
  ['chips', ['чипс', 'сухар', 'chips', 'suxar', 'кириешк', 'kirieshk', 'lays', 'лейс', 'pringles', 'принглс']],
  ['nuts', ['орех', 'семеч', 'арахис', 'фисташ', 'миндал', 'кешью', 'yong', 'pista', 'elzar', 'элзар', 'эльзар']],
  ['gum', ['жвач', 'saqich', 'gum', 'орбит', 'orbit', 'дирол', 'dirol', 'эклипс', 'eclipse']],
  ['chocolate', ['шокол', 'батонч', 'shokol', 'choco', 'сникерс', 'snickers', 'твикс', 'twix', 'баунти', 'bounty', 'марс', 'mars', 'киткат', 'kitkat', 'милка', 'milka']],
  ['candy', ['конфет', 'леден', 'мармелад', 'konfet', 'candy', 'marmelad', 'чупа', 'chupa', 'ментос', 'mentos', 'скитлс', 'skittles']],
  ['pastry', ['булоч', 'круассан', 'печень', 'вафл', 'пирож', 'кекс', 'торт', 'пончик', 'kruassan', 'croissant', 'pechenye', 'vafli', 'keks', 'tort', 'cookie', 'cake', 'donut']],
  ['hotFood', ['хот', 'бургер', 'лаваш', 'пицц', 'сэндвич', 'сендвич', 'лапш', 'доширак', 'роллтон', 'сосиск', 'шаурм', 'самс', 'пельмен', 'hotdog', 'burger', 'lavash', 'pizza', 'sendvich', 'sandwich', 'lapsha', 'noodle', 'doshirak', 'rollton', 'sosiska', 'shaurma', 'somsa']],
  ['qurt', ['курт', 'қурт', 'qurt', 'kurt']],
  ['dairy', ['молок', 'йогурт', 'кефир', 'айран', 'sut', 'milk', 'yogurt', 'yoghurt', 'kefir', 'ayran', 'qatiq']],
];

/** Lower-case words of a text: letters and digits, with apostrophes kept inside a word (o'zbek "yong'oq"). */
function words(text: string | null | undefined): string[] {
  return String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}'ʻ’]+/u).filter(Boolean);
}

function kindOf(text: string | null | undefined, stems: KindStems): ProductArtKind | null {
  const tokens = words(text);
  if (tokens.length === 0) return null;
  for (const [kind, kindStems] of stems) {
    if (tokens.some((token) => kindStems.some((stem) => token.startsWith(stem)))) return kind;
  }
  return null;
}

/** Categories that hold two kinds, and the kind a name can pick out of each. */
const NAME_REFINES: Partial<Record<ProductArtKind, ProductArtKind>> = {
  soda: 'juice',
  candy: 'gum',
};

/**
 * Which drawn tile stands in for a product with no picture: read from its
 * category first, then from its name; `other` when neither says.
 */
export function productArtKind(category: string | null | undefined, name?: string | null): ProductArtKind {
  const fromCategory = kindOf(category, CATEGORY_STEMS);
  if (fromCategory) {
    const refined = NAME_REFINES[fromCategory];
    return refined && kindOf(name, NAME_STEMS) === refined ? refined : fromCategory;
  }
  return kindOf(name, NAME_STEMS) ?? 'other';
}
