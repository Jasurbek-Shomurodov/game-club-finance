/**
 * The public prices page (/prices): which of the landing brand's clubs it
 * lists and the facts its heading, intro line and search snippet state. Pure:
 * every figure comes from the published page, so nothing is invented.
 */
import { buildPriceMatrix, hasPriceList, lowestHourlyPrice, type PublicBrand, type PublicShowcase } from '@/lib/showcase';

/** The page's address; Russian at the plain path, the other languages with ?lang=. */
export const PRICES_PATH = '/prices';

export interface PricesPageFacts {
  /** The clubs with a price list, in the brand's order. */
  clubs: PublicShowcase[];
  /** The cheapest hour across those clubs' zones, or null when no zone lists one. */
  minPrice: number | null;
  /** The opening hours when every listed club keeps the same ones; null otherwise. */
  sharedHours: string | null;
  /** Whether some club sells more than the single hour (a package, a combo with a price). */
  hasPackages: boolean;
  /** Each listed club's cheapest hour, for the search snippet; clubs with no hourly price are left out. */
  clubFrom: Array<{ club: PublicShowcase; from: number }>;
}

export function pricesPageFacts(brand: Pick<PublicBrand, 'clubs'>): PricesPageFacts {
  const clubs = brand.clubs.filter(hasPriceList);
  const hours = [...new Set(clubs.map((club) => club.opening_hours?.trim() ?? ''))];
  const hasPackages = clubs.some((club) => {
    const matrix = buildPriceMatrix(club.offers, club.zones);
    return matrix.columns.some((column) => column.label !== null) || matrix.specials.some((offer) => offer.price !== null);
  });
  return {
    clubs,
    minPrice: lowestHourlyPrice(clubs.flatMap((club) => club.zones)),
    sharedHours: hours.length === 1 && hours[0] ? hours[0] : null,
    hasPackages,
    clubFrom: clubs.flatMap((club) => {
      const from = lowestHourlyPrice(club.zones);
      return from !== null ? [{ club, from }] : [];
    }),
  };
}
