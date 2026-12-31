import { beforeEach, describe, expect, it } from 'vitest';
import {
  capitalizeFirst,
  MAX_MONEY_INPUT_DIGITS,
  MAX_QUANTITY,
  cleanQuantityInput,
  exceedsCurrencyInputLimit,
  exceedsDecimalInputLimit,
  extractCurrencyDigits,
  formatClubTime,
  formatCurrency,
  formatDollars,
  formatPhone,
  normalizePhone,
  formatCurrencyInput,
  formatDate,
  formatDateOnly,
  formatDatePickerValue,
  formatDateRange,
  formatDateDigits,
  formatDateShort,
  formatClubDateTime,
  formatDateTime,
  formatDayMonthShort,
  formatDecimalInput,
  formatMonthShort,
  formatNumber,
  formatPeriodName,
  formatUnitCurrency,
  formatYearMonth,
  intlLocaleFor,
  parseCurrencyInput,
  parseDecimalInput,
  setFormatterLocale,
  weekdayShortNames,
} from './formatters';

beforeEach(() => {
  setFormatterLocale('en');
});

describe('formatClubDateTime', () => {
  it('shows the moment on the clubs\' clock in each language, whatever the device\'s time zone', () => {
    // 01:05 on the 26th in Tashkent.
    expect(formatClubDateTime('2026-12-25T20:05:00Z', 'en')).toBe('26 December 2026 · 1:05 AM');
    expect(formatClubDateTime(new Date('2026-12-25T20:05:00Z'), 'ru')).toBe('26 декабря 2026 · 1:05');
    expect(formatClubDateTime('2026-12-25T20:05:00Z', 'uz')).toBe('26 dekabr 2026 · 1:05');
    expect(formatClubDateTime(null)).toBe('-');
  });
});

describe('formatDateTime', () => {
  it('formats a full ISO datetime string', () => {
    const result = formatDateTime('2026-06-03T11:05:00');
    expect(result).toBe('3 June 2026 · 11:05 AM');
  });

  it('formats date and time in Russian', () => {
    expect(formatDateTime('2026-06-03T11:05:00', 'ru')).toBe('3 июня 2026 · 11:05');
  });

  it('formats date and time in Uzbek', () => {
    expect(formatDateTime('2026-06-03T11:05:00', 'uz')).toBe('3 iyun 2026 · 11:05');
  });

  it('returns "-" for null', () => {
    expect(formatDateTime(null)).toBe('-');
  });

  it('returns "-" for undefined', () => {
    expect(formatDateTime(undefined)).toBe('-');
  });

  it('returns "-" for an invalid date string', () => {
    expect(formatDateTime('not-a-date')).toBe('-');
  });

  it('accepts a Date object', () => {
    const d = new Date('2026-06-03T11:05:00');
    const result = formatDateTime(d);
    expect(result).toContain('3 June');
    expect(result).toContain('2026');
    expect(result).toContain('·');
  });
});

describe('formatDateOnly', () => {
  it('formats an ISO date string without time shift', () => {
    expect(formatDateOnly('2026-06-03')).toBe('3 June 2026');
  });

  it('supports Russian month names', () => {
    expect(formatDateOnly('2026-06-03', 'ru')).toBe('3 июня 2026');
  });

  it('supports Uzbek month names', () => {
    expect(formatDateOnly('2026-06-03', 'uz')).toBe('3 iyun 2026');
    expect(formatDateOnly('2026-07-01', 'uz')).toBe('1 iyul 2026');
  });

  it('returns "-" for null', () => {
    expect(formatDateOnly(null)).toBe('-');
  });

  it('returns "-" for an invalid string', () => {
    expect(formatDateOnly('bad')).toBe('-');
  });
});

describe('formatDateDigits', () => {
  it('writes the date as it is typed', () => {
    expect(formatDateDigits('2026-06-03')).toBe('03.06.2026');
  });
});

describe('formatDateShort', () => {
  it('formats an ISO date string without a year', () => {
    expect(formatDateShort('2026-06-03')).toBe('3 June');
  });

  it('formats a localized short date', () => {
    expect(formatDateShort('2026-06-03', 'ru')).toBe('3 июня');
    expect(formatDateShort('2026-06-03', 'uz')).toBe('3 iyun');
    expect(formatDateShort('2026-07-01', 'uz')).toBe('1 iyul');
  });
});

describe('formatDayMonthShort', () => {
  it('writes the day and a short month in each language', () => {
    expect(formatDayMonthShort('2026-12-02', 'ru')).toBe('2 дек');
    expect(formatDayMonthShort('2026-05-09', 'ru')).toBe('9 мая');
    expect(formatDayMonthShort('2026-12-02', 'uz')).toBe('2 dek');
    expect(formatDayMonthShort('2026-12-02', 'en')).toBe('2 Dec');
    expect(formatDayMonthShort('2026-09-02', 'en')).toBe('2 Sep');
    expect(formatDayMonthShort('', 'ru')).toBe('-');
  });
});

describe('weekdayShortNames', () => {
  it('starts on Monday in the app language', () => {
    expect(weekdayShortNames('en')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(weekdayShortNames('ru')).toHaveLength(7);
  });
});

describe('formatDateRange', () => {
  it('names the month and year once where both ends share them', () => {
    expect(formatDateRange('2026-11-03', '2026-11-09', 'en')).toBe('3 – 9 November');
    expect(formatDateRange('2026-10-28', '2026-11-03', 'en')).toBe('28 October – 3 November');
    expect(formatDateRange('2026-11-03', '2026-11-09', 'en', { year: true })).toBe('3 – 9 November 2026');
    expect(formatDateRange('2025-12-29', '2026-01-04', 'en')).toBe('29 December 2025 – 4 January 2026');
    expect(formatDateRange('2026-11-03', '2026-11-03', 'en')).toBe('3 November');
  });

  it('follows the app language', () => {
    expect(formatDateRange('2026-11-03', '2026-11-09', 'ru')).toBe('3 – 9 ноября');
    expect(formatDateRange('2026-11-03', '2026-11-09', 'uz')).toBe('3 – 9 noyabr');
  });
});

describe('formatPeriodName', () => {
  it('names a whole month by its month, anything else by its days with the year', () => {
    expect(formatPeriodName('2026-12-01', '2026-12-31', 'en')).toBe('December 2026');
    expect(formatPeriodName('2026-02-01', '2026-02-28', 'en')).toBe('February 2026');
    expect(formatPeriodName('2026-12-01', '2026-12-14', 'en')).toBe('1 – 14 December 2026');
    expect(formatPeriodName('2026-12-14', '2026-12-14', 'en')).toBe('14 December 2026');
    expect(formatPeriodName('2026-11-01', '2026-12-31', 'en')).toBe('1 November – 31 December 2026');
  });

  it('follows the app language', () => {
    expect(formatPeriodName('2026-12-01', '2026-12-31', 'uz')).toBe(formatYearMonth('2026-12', 'uz'));
    expect(formatPeriodName('2026-12-01', '2026-12-14', 'ru')).toBe(formatDateRange('2026-12-01', '2026-12-14', 'ru', { year: true }));
  });
});

describe('formatDatePickerValue', () => {
  it('formats an ISO date for compact date controls', () => {
    expect(formatDatePickerValue('2026-06-03')).toBe('3 June 2026');
  });

  it('returns "-" for invalid input', () => {
    expect(formatDatePickerValue('bad')).toBe('-');
  });
});

describe('formatYearMonth', () => {
  it('formats an ISO month in English', () => {
    expect(formatYearMonth('2026-08')).toBe('August 2026');
  });

  it('formats localized month names', () => {
    expect(formatYearMonth('2026-08', 'ru')).toBe('август 2026');
    expect(formatYearMonth('2026-08', 'uz')).toBe('avgust 2026');
  });

  it('returns "-" for invalid input', () => {
    expect(formatYearMonth('2026-13')).toBe('-');
    expect(formatYearMonth('bad')).toBe('-');
    expect(formatYearMonth(null)).toBe('-');
  });
});

describe('formatDate', () => {
  it('uses the date-only formatter', () => {
    expect(formatDate('2026-06-03')).toBe('3 June 2026');
  });
});

describe('setFormatterLocale', () => {
  it('changes the default date formatter locale', () => {
    setFormatterLocale('uz');
    expect(formatDate('2026-06-03')).toBe('3 iyun 2026');
    setFormatterLocale('en');
    expect(formatDate('2026-06-03')).toBe('3 June 2026');
  });
});

describe('formatNumber', () => {
  it('formats a number with grouped thousands', () => {
    expect(formatNumber(1234567)).toBe('1 234 567');
  });

  it('shows 0 for non-finite values instead of localized words', () => {
    expect(formatNumber(Number.NaN)).toBe('0');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('0');
  });

  it('never prints a negative zero', () => {
    expect(formatNumber(-0.4)).toBe('0');
    expect(formatNumber(-0)).toBe('0');
  });

  it('rounds halves away from zero', () => {
    expect(formatNumber(2.5)).toBe('3');
    expect(formatNumber(-2.5)).toBe('−3');
  });
});

describe('formatMonthShort', () => {
  it('uses deterministic Uzbek abbreviations', () => {
    expect(formatMonthShort('2026-10', 'uz')).toBe('okt');
    expect(formatMonthShort('2026-06-01', 'uz')).toBe('iyn');
  });

  it('formats other locales with Intl', () => {
    expect(formatMonthShort('2026-06-01', 'en')).toBe('Jun');
  });

  it('rejects invalid values', () => {
    expect(formatMonthShort('2026-13', 'en')).toBe('-');
    expect(formatMonthShort(null, 'en')).toBe('-');
  });
});

describe('intlLocaleFor', () => {
  it('maps app locales to BCP 47 tags', () => {
    expect(intlLocaleFor('en')).toBe('en-GB');
    expect(intlLocaleFor('ru')).toBe('ru-RU');
    expect(intlLocaleFor('uz')).toBe('uz-Latn-UZ');
  });
});

describe('formatCurrency', () => {
  it('uses the shared numeric currency format', () => {
    expect(formatCurrency(1234567)).toBe('1 234 567');
  });
});

describe('decimal inputs', () => {
  /** Types `text` one character at a time, as the input reformats after each. */
  const typed = (text: string) => [...text].reduce((value, character) => formatDecimalInput(value + character), '');

  it('keeps cents while typing, whichever separator is used', () => {
    expect(typed('40.50')).toBe('40,50');
    expect(typed('40,50')).toBe('40,50');
    expect(typed('12045.33')).toBe('12 045,33');
    expect(formatDecimalInput('40.')).toBe('40,');
    expect(parseDecimalInput(typed('40.50'))).toBe(40.5);
    expect(parseDecimalInput(typed('12045.33'))).toBe(12045.33);
  });

  it('ignores a third decimal instead of growing the value', () => {
    expect(typed('12.345')).toBe('12,34');
    expect(formatDecimalInput('1 234,5.')).toBe('1 234,5');
    expect(parseDecimalInput('12,345')).toBe(12.34);
  });

  it('reads pasted thousands separators', () => {
    expect(parseDecimalInput('1,500.50')).toBe(1500.5);
    expect(parseDecimalInput('1.500,50')).toBe(1500.5);
    expect(parseDecimalInput('1,500,000')).toBe(1500000);
    expect(parseDecimalInput('123456789012,34')).toBe(1234567890.34);
    expect(exceedsDecimalInputLimit('12345678901')).toBe(true);
    expect(exceedsDecimalInputLimit('1 234 567 890,12')).toBe(false);
    expect(parseDecimalInput('12 650,5')).toBe(12650.5);
  });

  it('handles empty, zero and number values', () => {
    expect(formatDecimalInput('')).toBe('');
    expect(formatDecimalInput(null)).toBe('');
    expect(formatDecimalInput('.')).toBe('0,');
    expect(formatDecimalInput('007')).toBe('7');
    expect(parseDecimalInput('')).toBe(0);
    expect(parseDecimalInput('0')).toBe(0);
    expect(parseDecimalInput(39.47)).toBe(39.47);
    expect(parseDecimalInput(Number.NaN)).toBe(0);
  });
});

describe('formatUnitCurrency', () => {
  it('preserves meaningful weighted-average cost precision', () => {
    expect(formatUnitCurrency(2432.5)).toBe('2 432,5');
    expect(formatUnitCurrency(3112.142857)).toBe('3 112,14');
  });

  it('does not add decimals to whole unit costs', () => {
    expect(formatUnitCurrency(5000)).toBe('5 000');
  });
});

describe('currency input helpers', () => {
  it('extracts digits from formatted input', () => {
    expect(extractCurrencyDigits('1 234 567 UZS')).toBe('1234567');
  });

  it('rounds numeric database prices before extracting digits', () => {
    expect(extractCurrencyDigits(2108.420119808507)).toBe('2108');
    expect(extractCurrencyDigits(2108.6)).toBe('2109');
  });

  it('parses formatted currency input', () => {
    expect(parseCurrencyInput('1 234 567')).toBe(1234567);
    expect(parseCurrencyInput(2108.420119808507)).toBe(2108);
  });

  it('formats text-field currency values', () => {
    expect(formatCurrencyInput('1234567')).toBe('1 234 567');
    expect(formatCurrencyInput(2108.420119808507)).toBe('2 108');
    expect(formatCurrencyInput('')).toBe('');
  });

  it('drops a pasted decimal part instead of multiplying the amount', () => {
    expect(parseCurrencyInput('1500.50')).toBe(1500);
    expect(parseCurrencyInput('1 500,5')).toBe(1500);
    expect(parseCurrencyInput('1,500')).toBe(1500);
    expect(parseCurrencyInput('1 500 000')).toBe(1500000);
  });

  it('caps input length and strips leading zeros', () => {
    expect(extractCurrencyDigits('9'.repeat(30))).toHaveLength(MAX_MONEY_INPUT_DIGITS);
    expect(formatCurrencyInput('432324234234234')).toBe('4 323 242 342');
    expect(parseCurrencyInput('99999999999')).toBe(9_999_999_999);
    expect(exceedsCurrencyInputLimit('9 999 999 9990')).toBe(true);
    expect(exceedsCurrencyInputLimit('9 999 999 999')).toBe(false);
    expect(exceedsCurrencyInputLimit('9 999 999 999,50')).toBe(false);
    expect(formatCurrencyInput('007')).toBe('7');
    expect(formatCurrencyInput('0')).toBe('0');
  });
});

describe('capitalizeFirst', () => {
  it('upper-cases only the first letter in every app language', () => {
    expect(capitalizeFirst(formatYearMonth('2026-09', 'ru'), 'ru')).toBe('Сентябрь 2026');
    expect(capitalizeFirst('sentabr 2026', 'uz')).toBe('Sentabr 2026');
    expect(capitalizeFirst('September 2026', 'en')).toBe('September 2026');
    expect(capitalizeFirst('', 'ru')).toBe('');
  });
});

describe('formatPhone', () => {
  it('groups Uzbek numbers as they are typed and stored', () => {
    expect(formatPhone('+998914071228')).toBe('+998 91 407 12 28');
    expect(formatPhone('998 91 407-12-28')).toBe('+998 91 407 12 28');
    expect(formatPhone('+9989140')).toBe('+998 91 40');
    expect(formatPhone('914071228')).toBe('91 407 12 28');
    expect(formatPhone('+')).toBe('+');
    expect(formatPhone('')).toBe('');
    expect(formatPhone('+7 (912) 345-67-89')).toBe('+79123456789');
  });

  it('stores a complete local number with the country code', () => {
    expect(normalizePhone('91 407 12 28')).toBe('+998 91 407 12 28');
    expect(normalizePhone(' ')).toBeNull();
    expect(normalizePhone('+')).toBeNull();
    expect(normalizePhone('+998914071228')).toBe('+998 91 407 12 28');
  });
});

describe('quantity input cap', () => {
  it('keeps digits only, up to six', () => {
    expect(cleanQuantityInput('12a3')).toBe('123');
    expect(cleanQuantityInput('1234567890')).toBe('123456');
    expect(MAX_QUANTITY).toBe(999_999);
  });
});

describe('formatDollars', () => {
  it('prints the symbol before the amount with up to two decimals', () => {
    expect(formatDollars(546.92)).toBe('$546,92');
    expect(formatDollars(1200)).toBe('$1 200');
  });

  it('puts a real minus sign before the symbol', () => {
    expect(formatDollars(-12.5)).toBe('−$12,5');
  });
});

describe('formatClubTime', () => {
  it('is the Tashkent clock, whatever the server\'s time zone', () => {
    expect(formatClubTime(new Date('2026-12-25T18:40:59Z'))).toBe('23:40');
    expect(formatClubTime(new Date('2026-12-25T19:05:00Z'))).toBe('00:05');
  });
});
