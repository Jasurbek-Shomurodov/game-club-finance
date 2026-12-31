import { describe, expect, it } from 'vitest';
import { photoDate } from './photoDate';

const TODAY = '2027-01-01';

describe('photoDate', () => {
  it.each([
    ['', '2027-01-01'], ['31.12.2026', '2026-12-31'], ['1.1.27', '2027-01-01'], ['31.12', '2026-12-31'], ['31 декабря', '2026-12-31'],
    ['сегодня', '2027-01-01'], ['Вчера', '2026-12-31'], ['kecha', '2026-12-31'],
    // 35 days back.
    ['27.11.2026', '2026-11-27'],
  ])('"%s" is %s', (words, date) => expect(photoDate(words, TODAY)).toBe(date));

  it.each([
    '02.01.2027', '26.11.2026', '31.02.2026', '31.12.2026 square', 'click', '30-31.12', '30.12.2026-31.12.2026',
    // On the first of a month or year these also end today, and are still no day.
    'январь', 'месяц', '31.12.2026-05.01.2027', '01.01.2027-31.01.2027', 'с 1 января', '???',
  ])('"%s" is no day a photo can be for', (words) => expect(photoDate(words, TODAY)).toBeNull());
});
