import { describe, expect, it } from 'vitest';
import { WRONG_WORDS } from '../__tests__/wrongUpdates';
import { paymentsWords, periodRange } from './paymentsRequest';

const TODAY = '2026-12-25';
/** "from..to", why there is no such period, or null when the words are not understood. */
function read(text: string, today = TODAY): string | null {
  const words = paymentsWords(text);
  if (!words) return null;
  const range = words.period && periodRange(words.period, today);
  if (!range) return `names ${words.names.join(' ')}`;
  return [typeof range === 'string' ? range : `${range.from}..${range.to}`, ...words.names].join(' ');
}

describe('a period after /payments', () => {
  it.each([
    ['2026-12-25..2026-12-25', ['сегодня', 'Today', 'bugun', 'БУГУН', 'за сегодня']],
    ['2026-12-24..2026-12-24', ['вчера', 'yesterday', 'kecha', 'кеча']],
    ['2026-12-02..2026-12-02', [
      '02.12', '2.12', '2/12', '02.12.', '02.12.2026', '02.12.26', '2/12/2026', '2026-12-02', '2 декабря', '2 Декабря 2026 г.', '2december', '2 dec',
      'December 2, 2026', '2-dekabr', '2 dekabrda', '2-декабрь', 'за 2 декабря?', '\u00a02\u3000декабря\n',
    ]],
    ['2026-12-01..2026-12-25', [
      '01.12-25.12', '1.12 - 25.12', '01.12–25.12', '01.12 — 25.12.2026', '01.12.2026-25.12.2026', '1-25 december', '1-25 декабря', '1–25-dekabr', 'december 1-25',
      'December 1 - December 25', 'с 1 по 25 декабря', 'from 1 december to 25 december', '1 december till 25 december', '1-dekabrdan 25-dekabrgacha', '1 dan 25 dekabrgacha',
      '2026-12-01 - 2026-12-25',
      // Written the other way round.
      '25.12-01.12', 'с 25 декабря по 1 декабря', '25-1 december',
      // Up to now.
      'с 1 декабря', 'since 01.12', '1-dekabrdan', '01.12-сегодня', '1 december - today',
      // The month so far, and a range that is not over.
      'декабрь', 'December', 'dekabr', 'за декабрь', '12.2026', '2026-12', 'декабрь 2026', 'этот месяц', 'this month', 'bu oy', 'месяц', '1 месяц', '01.12-31.12',
    ]],
    ['2026-11-01..2026-11-30', ['ноябрь', 'в ноябре', 'november', 'noyabr', 'ноябр', '11.2026', 'прошлый месяц', 'last month', "o'tgan oy", 'o‘tgan oy']],
    ['2026-11-01..2026-12-25', ['2 месяца', '2month', '2 months', '2 oy', '2 ой', 'последние 2 месяца', 'last 2 months', 'ноябрь-декабрь', 'november - december 2026']],
    ['2026-11-30..2026-12-25', ['30.11-25.12', 'november 30 - today', 'с 30 ноября', '30-noyabrdan']],
    ['2025-01-01..2026-12-25', ['24 месяца']],
  ])('is %s', (range, texts) => {
    for (const text of texts) expect(read(text), text).toBe(range);
  });

  it('without a year is the most recent one that has begun', () => {
    expect(read('26.12')).toBe('2025-12-26..2025-12-26');
    expect(read('25.12')).toBe('2026-12-25..2026-12-25');
    expect(read('29.02')).toBe('2024-02-29..2024-02-29');
    expect(read('декабрь', '2027-01-03')).toBe('2026-12-01..2026-12-31');
    expect(read('1-25 декабря', '2027-01-03')).toBe('2026-12-01..2026-12-25');
    expect(read('2 месяца', '2027-01-03')).toBe('2026-12-01..2027-01-03');
  });

  it('goes over New Year when that is the shorter reading', () => {
    expect(read('20.12-05.01', '2027-01-10')).toBe('2026-12-20..2027-01-05');
    expect(read('20.12-05.01.2027', '2027-01-10')).toBe('2026-12-20..2027-01-05');
    expect(read('20.12.2026-05.01', '2027-01-10')).toBe('2026-12-20..2027-01-05');
    expect(read('20.12.2025-05.01.2026')).toBe('2025-12-20..2026-01-05');
    expect(read('декабрь-январь', '2027-01-10')).toBe('2026-12-01..2027-01-10');
  });

  it('guesses a year by the furthest club, so that one date is one date for all of them', () => {
    const range = (text: string, today: string, latest: string) => periodRange(paymentsWords(text)!.period!, today, latest);
    // One club closed the 31st, the other did not.
    expect(range('01.01', '2026-12-31', '2027-01-01')).toBe('future');
    expect(range('декабрь', '2026-12-31', '2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(range('20.12-01.01', '2026-12-31', '2027-01-01')).toEqual({ from: '2026-12-20', to: '2026-12-31' });
    // What is relative stays the club's own.
    expect(range('вчера', '2026-12-31', '2027-01-01')).toEqual({ from: '2026-12-30', to: '2026-12-30' });
  });

  it('reads a second day written with a dash for its dot, and guesses no looser mix', () => {
    for (const text of ['1.12-25-12', '01.12-25-12', '1.12 - 25 - 12', '1/12–25-12', '01.12—25—12']) {
      expect(read(text), text).toBe('2026-12-01..2026-12-25');
    }
    expect(read('square 1.12-25-12')).toBe('2026-12-01..2026-12-25 square');
    expect(read('1.12-32-12')).toBe('impossible');
    // What already has a meaning keeps it: 1 to 12 December 2026.
    expect(read('01.12.26-12')).toBe('2026-12-01..2026-12-12');
    for (const text of [
      'square 17 1-10.12', 'click 17 1-10.12', '2 1-10.12', '1-5.12-12', '1-5.12 10', '1-12-26 - 12', '1 12 26 - 12', '1-12-26 12',
      '01-12-26-12', '26-12-01-12', '1-5 10-12', '17 1-10 12', '1-12-25-12', '1-12-25.12', '01 12-25 12', '1.12-25 12', '17 1.12-25-12',
      '1 12 25 12', '1.12.25.12', '1-12-25', '1.12-25-12-3', '1.12-25-12-2026', '1.12-25-12 26', '1.12-25-123', '5-1.12-25-12',
    ]) expect(paymentsWords(text), text).toBeNull();
  });

  it('keeps the names around it', () => {
    expect(read('square 02.12')).toBe('2026-12-02..2026-12-02 square');
    expect(read('Click 1-25 декабря Square')).toBe('2026-12-01..2026-12-25 click square');
    expect(read('square click')).toBe('names square click');
  });

  it('says that there is no such date, or that it has not come', () => {
    for (const text of ['32.12', '31.11', '0.12', '00.12', '12.13', '13.2026', '31.02.2026', '29.02.2026', '01.12-32.12', '32 декабря', '1-31 ноября', '99.99.9999']) expect(read(text), text).toBe('impossible');
    for (const text of ['26.12.2026', '25.12.2027', 'январь 2027', '01.01.2027-05.01.2027']) expect(read(text), text).toBe('future');
  });

  it.each([
    '2', '25', '1-25', '2026', 'за 2026 год', '02.12-', '-', '-02.12', '0 месяцев', '25 месяцев', '999 месяцев', '02.12 05.12', '1 2 3', '02.12-03.12-04.12', '1.000', '02,12',
    '02.12.202', '2.12.20267', 'до 25 декабря', '25-dekabrgacha', '01.12..25.12', 'декабрь ноябрь', 'сегодня вчера', 'сегодня 02.12', '1 декабря декабря', '2 months ago 3', '+2 месяца', '«02.12»',
    '1'.repeat(4_000), '1-'.repeat(2_000), '02.12 '.repeat(600), 'декабрь '.repeat(500),
  ])('does not guess at "%.30s"', (text) => expect(read(text)).toBeNull());

  it('takes any text without failing or taking long', () => {
    const pieces = ['1', '25', '02.12', '12.2026', '-', ' ', '.', 'декабря', 'dekabrdan', 'gacha', 'месяца', 'с', 'по', 'square', '🙂', '\u0000', "'", '2026', 'today', '\ud83d'];
    let seed = 7;
    const next = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * below); };
    const started = performance.now();
    for (let run = 0; run < 5_000; run += 1) {
      const words = paymentsWords(Array.from({ length: next(9) }, () => pieces[next(pieces.length)]).join(next(2) ? ' ' : ''));
      const range = words?.period && periodRange(words.period, TODAY);
      if (!range || typeof range === 'string') continue;
      expect(range.from <= range.to && range.to <= TODAY, JSON.stringify([words, range])).toBe(true);
    }
    for (const text of [...Object.values(WRONG_WORDS), 'а'.repeat(4_096), "dan'".repeat(1_000), '- '.repeat(2_000)]) paymentsWords(text);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
