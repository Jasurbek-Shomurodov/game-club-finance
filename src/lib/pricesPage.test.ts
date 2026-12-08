import { describe, expect, it } from 'vitest';
import type { PublicShowcase } from '@/lib/showcase';
import { hasPriceList } from '@/lib/showcase';
import { pricesPageFacts } from './pricesPage';

const zone = (name: string, price: number | null) =>
  ({ id: name, kind: 'pc', name, pc_count: 10, price_per_hour: price }) as PublicShowcase['zones'][number];
const offer = (title: string, price: number | null) =>
  ({ id: title, title, description: null, badge: null, price, time_window: null }) as PublicShowcase['offers'][number];
const club = (slug: string, hours: string | null, zones: PublicShowcase['zones'], offers: PublicShowcase['offers'] = []) =>
  ({ club_name: 'Pixel Gaming', branch_name: slug, slug, opening_hours: hours, zones, offers }) as unknown as PublicShowcase;

describe('pricesPageFacts', () => {
  it('lists only clubs with a price list and states what they share', () => {
    const square = club('square', '24/7', [zone('Standard', 15000), zone('VIP', 20000)], [offer('Standard · 3 hours', 40000)]);
    const algoritm = club('algoritm', '24/7 ', [zone('Standard', 12000)]);
    const empty = club('empty', '10:00 – 22:00', [zone('Standard', null)]);
    const facts = pricesPageFacts({ clubs: [square, empty, algoritm] });
    expect(facts.clubs.map((entry) => entry.slug)).toEqual(['square', 'algoritm']);
    expect(facts.minPrice).toBe(12000);
    // The club without prices is not on the page, so its other hours do not count.
    expect(facts.sharedHours).toBe('24/7');
    expect(facts.hasPackages).toBe(true);
    expect(facts.clubFrom.map(({ club: entry, from }) => [entry.slug, from])).toEqual([['square', 15000], ['algoritm', 12000]]);
  });

  it('says nothing it cannot back: no shared hours, no packages, no hour price', () => {
    const day = club('day', '10:00 – 22:00', [zone('Standard', 10000)]);
    const night = club('night', null, [zone('Standard', 11000)]);
    expect(pricesPageFacts({ clubs: [day, night] })).toMatchObject({ sharedHours: null, hasPackages: false, minPrice: 10000 });
    // Only a combo with no zone and no hourly rate: listed, but with no "from" price.
    const combo = club('combo', '24/7', [], [offer('Pizza night', 90000)]);
    expect(pricesPageFacts({ clubs: [combo] })).toMatchObject({ clubs: [combo], minPrice: null, hasPackages: true, clubFrom: [] });
    // A special with no price is shown, but sells nothing to call a package.
    expect(pricesPageFacts({ clubs: [club('none', '24/7', [], [offer('Coming soon', null)])] })).toMatchObject({ hasPackages: false, clubFrom: [] });
  });

  it('is empty when no club has prices', () => {
    expect(pricesPageFacts({ clubs: [club('a', '24/7', [zone('Standard', null)])] })).toEqual({ clubs: [], minPrice: null, sharedHours: null, hasPackages: false, clubFrom: [] });
  });
});

describe('hasPriceList', () => {
  it('needs a priced zone, a package or a special', () => {
    expect(hasPriceList({ zones: [zone('Standard', 10000)], offers: [] })).toBe(true);
    expect(hasPriceList({ zones: [], offers: [offer('VIP · 1 hour', 20000)] })).toBe(true);
    expect(hasPriceList({ zones: [zone('Standard', null)], offers: [] })).toBe(false);
  });
});
