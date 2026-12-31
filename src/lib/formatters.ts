/**
 * Central date/time formatting for the app.
 * All user-facing date strings must use these functions.
 * Never use toLocaleDateString(), toLocaleString(), Intl formatters,
 * or ad-hoc number formatting in components.
 */

export type FormatterLocale = 'ru' | 'uz' | 'en';

const DATE_LOCALES: Record<FormatterLocale, string> = {
  ru: 'ru-RU',
  uz: 'uz-Latn-UZ',
  en: 'en-GB',
};

const TIME_LOCALES: Record<FormatterLocale, string> = {
  ru: 'ru-RU',
  uz: 'uz-Latn-UZ',
  en: 'en-US',
};

/** The clubs' own clock. */
const CLUB_TIME_ZONE = 'Asia/Tashkent';

// Some browsers ship incomplete Uzbek ICU data and return placeholders such as
// "M07" instead of a month name. Keep Uzbek month names deterministic.
const UZBEK_MONTHS = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
] as const;

// Short Uzbek month names (CLDR abbreviations) for dense chart axes.
const UZBEK_MONTHS_SHORT = [
  'yan',
  'fev',
  'mar',
  'apr',
  'may',
  'iyn',
  'iyl',
  'avg',
  'sen',
  'okt',
  'noy',
  'dek',
] as const;

// Short Russian month names in the genitive ("2 мая", "2 дек") for a day
// label; ICU's own short forms ("февр.", "нояб.") are longer and dotted.
const RUSSIAN_MONTHS_GENITIVE_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
] as const;

let currentFormatterLocale: FormatterLocale = 'ru';

// Building an Intl formatter costs far more than using one, and a report page
// formats thousands of values on every render (and all of them again on a
// language switch), so each locale/options pair is built once and reused.
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<string, Intl.NumberFormat>();

function dateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = dateTimeFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateTimeFormats.set(key, format);
  }
  return format;
}

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, format);
  }
  return format;
}

function isFormatterLocale(locale: string): locale is FormatterLocale {
  return locale === 'ru' || locale === 'uz' || locale === 'en';
}

function resolveFormatterLocale(locale?: string): FormatterLocale {
  return locale && isFormatterLocale(locale) ? locale : currentFormatterLocale;
}

/**
 * BCP 47 tag for an app locale ('en' -> 'en-GB'), for the few Intl formatters
 * that live outside this file (compact chart axes, percentages). Unknown
 * values fall back to the current app locale.
 */
export function intlLocaleFor(locale?: string): string {
  return DATE_LOCALES[resolveFormatterLocale(locale)];
}

export function setFormatterLocale(locale: string) {
  if (isFormatterLocale(locale)) {
    currentFormatterLocale = locale;
  }
}

function parseDateValue(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  // Pure date strings like "2026-06-03" must be treated as local midnight,
  // not UTC midnight, to avoid off-by-one day in negative-offset timezones.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDayMonth(date: Date, includeYear: boolean, locale?: string): string {
  const appLocale = resolveFormatterLocale(locale);

  if (appLocale === 'uz') {
    const day = date.getDate();
    const month = UZBEK_MONTHS[date.getMonth()];
    return includeYear ? `${day} ${month} ${date.getFullYear()}` : `${day} ${month}`;
  }

  const parts = dateTimeFormat(DATE_LOCALES[appLocale], {
    day: 'numeric',
    month: 'long',
    ...(includeYear ? { year: 'numeric' } : {}),
  }).formatToParts(date);

  const day = parts.find((part) => part.type === 'day')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const year = parts.find((part) => part.type === 'year')?.value;

  if (!day || !month) return '-';
  return includeYear && year ? `${day} ${month} ${year}` : `${day} ${month}`;
}

/**
 * Format a date+time value.
 * Output: "3 June 2026 · 11:05 AM"
 * Use for: created_at, updated_at, transaction times, purchase times, debt payment times.
 */
export function formatDateTime(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  if (!date) return '-';
  const appLocale = resolveFormatterLocale(locale);
  const time = dateTimeFormat(TIME_LOCALES[appLocale], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: appLocale === 'en',
  }).format(date);

  return `${formatDayMonth(date, true, appLocale)} · ${time}`;
}

/**
 * Format a time-only value.
 * Output: "11:05" or "11:05 AM"
 * Use for: compact transaction rows where the date is shown separately.
 */
export function formatTime(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  if (!date) return '-';
  const appLocale = resolveFormatterLocale(locale);

  return dateTimeFormat(TIME_LOCALES[appLocale], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: appLocale === 'en',
  }).format(date);
}

/**
 * The clubs' own clock, "23:40", whatever time zone the server runs in.
 * Use for: moments in Telegram messages, which are written on the server.
 */
export function formatClubTime(value: Date): string {
  return dateTimeFormat('en-GB', { timeZone: CLUB_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
}

/**
 * `formatDateTime` on the clubs' own clock, whatever time zone the device is in.
 * Output: "3 June 2026 · 11:05 AM"
 * Use for: moments that decide which business day something belongs to.
 */
export function formatClubDateTime(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  if (!date) return '-';
  const appLocale = resolveFormatterLocale(locale);
  const timeZone = CLUB_TIME_ZONE;
  const day = dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const time = dateTimeFormat(TIME_LOCALES[appLocale], { timeZone, hour: 'numeric', minute: '2-digit', hour12: appLocale === 'en' }).format(date);
  return `${formatDateOnly(day, appLocale)} · ${time}`;
}

/**
 * Format a date-only value (no time).
 * Output: "3 June 2026"
 * Use for: date columns in tables, date labels on cards, report rows.
 * IMPORTANT: For ISO date strings like "2026-06-03" append T00:00:00 to avoid
 * timezone shifting the day backward. Already handled inside this function.
 */
export function formatDateOnly(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  return date ? formatDayMonth(date, true, locale) : '-';
}

/**
 * Format a date without a year.
 * Output: "3 June"
 * Use for: dense chart labels where the surrounding period already provides the year.
 */
export function formatDateShort(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  return date ? formatDayMonth(date, false, locale) : '-';
}

/**
 * Format an ISO date in digits, the same in every language.
 * Output: "03.06.2026"
 * Use for: only where a person has to type the date back as it is shown (a bot command); elsewhere a date names its month.
 */
export function formatDateDigits(iso: string): string {
  return iso.slice(0, 10).split('-').reverse().join('.');
}

/**
 * Format an inclusive range of ISO dates, saying the month and year once
 * where the two ends share them.
 * Output: "3 – 9 November", "28 October – 3 November", "3 – 9 November 2026"
 * (with `year`), "28 December 2025 – 3 January 2026" (always, across years).
 * One day is that day.
 * Use for: a week or a filter range in a chart readout or a filter chip.
 */
export function formatDateRange(from: string, to: string, locale?: string, { year = false }: { year?: boolean } = {}): string {
  if (from === to) return year ? formatDateOnly(from, locale) : formatDateShort(from, locale);
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${formatDateOnly(from, locale)} – ${formatDateOnly(to, locale)}`;
  const end = year ? formatDateOnly(to, locale) : formatDateShort(to, locale);
  const start = from.slice(0, 7) === to.slice(0, 7) ? String(Number(from.slice(8, 10))) : formatDateShort(from, locale);
  return `${start} – ${end}`;
}

/**
 * Format an ISO date for compact date picker controls.
 * Output: "3 June 2026"
 */
export function formatDatePickerValue(value: string | null | undefined, locale?: string): string {
  return formatDateOnly(value, locale);
}

/**
 * Format an ISO year-month value.
 * Output: "June 2026"
 * Use for: month picker controls and month-based ledger entries.
 */
/** Upper-cases the first letter, for a value that starts a heading ("сентябрь 2026" → "Сентябрь 2026"). */
export function capitalizeFirst(value: string, locale?: string): string {
  return value ? value.charAt(0).toLocaleUpperCase(resolveFormatterLocale(locale)) + value.slice(1) : value;
}

export function formatYearMonth(value: string | null | undefined, locale?: string): string {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return '-';

  const [year, month] = value.split('-').map(Number);
  if (!Number.isInteger(year) || month < 1 || month > 12) return '-';

  const appLocale = resolveFormatterLocale(locale);
  if (appLocale === 'uz') {
    return `${UZBEK_MONTHS[month - 1]} ${year}`;
  }

  const parts = dateTimeFormat(DATE_LOCALES[appLocale], {
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date(year, month - 1, 1));
  const formattedMonth = parts.find((part) => part.type === 'month')?.value;
  const formattedYear = parts.find((part) => part.type === 'year')?.value;

  return formattedMonth && formattedYear ? `${formattedMonth} ${formattedYear}` : '-';
}

/**
 * Name an inclusive period of ISO dates: its month when it is one whole
 * calendar month, else its days with the year.
 * Output: "December 2026", "1 – 14 December 2026", "14 December 2026"
 * Use for: the period a figure is for, as in "Bar left for {period}", so every
 * screen names the same period the same way.
 */
export function formatPeriodName(from: string, to: string, locale?: string): string {
  const month = from.slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  if (to.slice(0, 7) === month && from.endsWith('-01') && Number(to.slice(8, 10)) === lastDay) {
    return formatYearMonth(month, locale);
  }
  return formatDateRange(from, to, locale, { year: true });
}

/**
 * Format the month of an ISO year-month ("2026-06") or date ("2026-06-01").
 * Output: "Jun"
 * Use for: dense monthly chart axes where the tooltip shows formatYearMonth().
 */
export function formatMonthShort(value: string | null | undefined, locale?: string): string {
  if (!value || !/^\d{4}-\d{2}(-\d{2})?$/.test(value)) return '-';

  const [year, month] = value.split('-').map(Number);
  if (!Number.isInteger(year) || month < 1 || month > 12) return '-';

  const appLocale = resolveFormatterLocale(locale);
  if (appLocale === 'uz') return UZBEK_MONTHS_SHORT[month - 1];

  const formattedMonth = dateTimeFormat(DATE_LOCALES[appLocale], { month: 'short' })
    .formatToParts(new Date(year, month - 1, 1))
    .find((part) => part.type === 'month')?.value;
  return formattedMonth ?? '-';
}

/**
 * Format a date as its day and short month, no year.
 * Output: "2 Dec", "2 дек", "2 dek"
 * Use for: dense day axes (the Telegram report charts) where "2 December" does not fit.
 */
export function formatDayMonthShort(value: string | Date | null | undefined, locale?: string): string {
  const date = parseDateValue(value);
  if (!date) return '-';
  const appLocale = resolveFormatterLocale(locale);
  if (appLocale === 'ru') return `${date.getDate()} ${RUSSIAN_MONTHS_GENITIVE_SHORT[date.getMonth()]}`;
  if (appLocale === 'uz') return `${date.getDate()} ${UZBEK_MONTHS_SHORT[date.getMonth()]}`;
  // en-GB writes "Sept"; keep every short month three letters.
  const month = dateTimeFormat('en-US', { month: 'short' })
    .formatToParts(date)
    .find((part) => part.type === 'month')?.value;
  return month ? `${date.getDate()} ${month}` : '-';
}

/**
 * Short Monday-first weekday names in the app language.
 * Output: ["Mon", …], ["пн", …], ["Dush", …]
 * Use for: weekday bars and calendar heatmap columns.
 */
export function weekdayShortNames(locale?: string): string[] {
  let format: Intl.DateTimeFormat;
  try {
    format = dateTimeFormat(intlLocaleFor(locale), { weekday: 'short', timeZone: 'UTC' });
  } catch {
    format = dateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
  }
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, index) => format.format(new Date(Date.UTC(2024, 0, 1 + index))));
}

export function formatDate(value: string | Date | null | undefined, locale?: string): string {
  return formatDateOnly(value, locale);
}

export function formatNumber(value: number, locale = 'ru-UZ'): string {
  // NaN/Infinity would print as localized words ("не число"), and amounts that
  // round to zero would keep their sign ("-0"); show a plain 0 for both.
  // Round half away from zero, matching Intl's default, before the sign check.
  // A negative amount carries a real minus sign (U+2212), never a hyphen.
  const rounded = Number.isFinite(value) ? Math.sign(value) * Math.round(Math.abs(value)) : 0;
  return numberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(rounded === 0 ? 0 : rounded).replace(/[\u00a0\u202f]/g, ' ').replace('-', '\u2212');
}

export function formatCurrency(amount: number, locale = 'ru-UZ'): string {
  return formatNumber(amount, locale);
}

/**
 * Format a weighted-average unit cost without hiding meaningful fractions.
 * Aggregate UZS totals still use formatCurrency() and round to whole sums.
 */
export function formatUnitCurrency(amount: number, locale = 'ru-UZ'): string {
  return numberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount).replace(/[\u00a0\u202f]/g, ' ');
}

/** A dollar amount ("$546,92", "−$12"): up to two decimals, a real minus sign before the symbol. */
export function formatDollars(amount: number, locale = 'ru-UZ'): string {
  return `${amount < 0 ? '\u2212' : ''}$${formatUnitCurrency(Math.abs(amount), locale)}`;
}

/**
 * Most digits a typed money amount may have: 9 999 999 999 UZS. Larger values
 * are typos (a club never records ten billion in one entry) and would distort
 * totals, so inputs stop accepting digits past this.
 */
export const MAX_MONEY_INPUT_DIGITS = 10;

/** Most digits a typed item quantity may have: 999 999 pieces. */
export const MAX_QUANTITY_INPUT_DIGITS = 6;
export const MAX_QUANTITY = 10 ** MAX_QUANTITY_INPUT_DIGITS - 1;

/** A typed whole quantity: digits only, capped at `MAX_QUANTITY_INPUT_DIGITS`. */
export function cleanQuantityInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, MAX_QUANTITY_INPUT_DIGITS);
}

/** Digits of typed text as a whole-UZS amount, before the length cap. */
function uncappedCurrencyDigits(value: string): string {
  // A pasted "1 500,50" or "1500.50" is 1 500 UZS, not 150 050: drop a
  // trailing one- or two-digit decimal part before keeping the digits. Three
  // digits after a separator ("1,500") is a thousands group and is kept.
  return value.replace(/[.,]\d{1,2}\s*$/, '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
}

/** True when typed text has more whole-UZS digits than a money input accepts. */
export function exceedsCurrencyInputLimit(value: string): boolean {
  return uncappedCurrencyDigits(value).length > MAX_MONEY_INPUT_DIGITS;
}

export function extractCurrencyDigits(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';

  // Database numeric columns can contain fractional weighted-average prices.
  // Treat numeric values as numbers before extracting digits so 2108.42 does
  // not become 210842 when it is loaded into a whole-currency input.
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(Math.max(0, Math.round(value)));
  }

  return uncappedCurrencyDigits(String(value)).slice(0, MAX_MONEY_INPUT_DIGITS);
}

export function parseCurrencyInput(value: string | number | null | undefined): number {
  const digits = extractCurrencyDigits(value);
  return digits ? Number(digits) : 0;
}

export function formatCurrencyInput(value: string | number | null | undefined): string {
  const digits = extractCurrencyDigits(value);
  if (!digits) return '';
  return formatCurrency(Number(digits));
}

const MAX_DECIMAL_WHOLE_DIGITS = MAX_MONEY_INPUT_DIGITS;
const MAX_DECIMAL_FRACTION_DIGITS = 2;

/**
 * Splits typed or pasted text at its decimal separator, either `.` or `,`.
 * Separators followed by three digits group thousands only when another
 * separator comes later or repeats them ("1,500.50", "1,500,000"). A lone
 * separator is always the decimal one: "12,34" plus a typed 5 looks exactly
 * like the thousands "12,345", and reading it so would multiply the value.
 * Further fraction digits are ignored.
 */
function decimalParts(
  value: string | number | null | undefined,
  wholeDigitCap = MAX_DECIMAL_WHOLE_DIGITS,
): { whole: string; fraction: string | null } {
  if (value === null || value === undefined) return { whole: '', fraction: null };
  if (typeof value === 'number' && !Number.isFinite(value)) return { whole: '', fraction: null };
  const text = String(typeof value === 'number' ? Math.max(0, value) : value).replace(/[^\d.,]/g, '');
  const separators = Array.from(text.matchAll(/[.,]/g), (match) => match.index);
  const decimalAt = separators.find((at, index) => {
    const digitsAfter = (separators[index + 1] ?? text.length) - at - 1;
    const isLast = index === separators.length - 1;
    const repeats = index > 0 && text[separators[index - 1]] === text[at];
    return !(digitsAfter === 3 && (!isLast || repeats));
  });
  const whole = (decimalAt === undefined ? text : text.slice(0, decimalAt)).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return {
    whole: whole.slice(0, wholeDigitCap),
    fraction: decimalAt === undefined ? null : text.slice(decimalAt + 1).replace(/\D/g, '').slice(0, MAX_DECIMAL_FRACTION_DIGITS),
  };
}

/** Amount with up to two decimals as typed so far: "40," stays open for its cents. */
export function formatDecimalInput(value: string | number | null | undefined): string {
  const { whole, fraction } = decimalParts(value);
  if (!whole && fraction === null) return '';
  const grouped = formatCurrency(Number(whole || '0'));
  return fraction === null ? grouped : `${grouped},${fraction}`;
}

/** True when typed text has more whole digits than a decimal input accepts. */
export function exceedsDecimalInputLimit(value: string): boolean {
  return decimalParts(value, Infinity).whole.length > MAX_DECIMAL_WHOLE_DIGITS;
}

export function parseDecimalInput(value: string | number | null | undefined): number {
  const { whole, fraction } = decimalParts(value);
  return Number(`${whole || '0'}.${fraction || '0'}`);
}

/** Uzbek numbers group as +998 XX XXX XX XX; the local part is nine digits. */
const UZ_PHONE_GROUPS = [2, 3, 2, 2];

function groupDigits(digits: string, sizes: number[]): string {
  const parts: string[] = [];
  let index = 0;
  for (const size of sizes) {
    if (index >= digits.length) break;
    parts.push(digits.slice(index, index + size));
    index += size;
  }
  return parts.join(' ');
}

/**
 * A phone number as people read it, also while it is being typed:
 * "+998914071228" → "+998 91 407 12 28", "914071228" → "91 407 12 28".
 * A foreign number keeps its digits after the plus.
 */
export function formatPhone(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed.startsWith('+') ? '+' : '';
  if (digits.startsWith('998')) {
    const local = groupDigits(digits.slice(3, 12), UZ_PHONE_GROUPS);
    return local ? `+998 ${local}` : '+998';
  }
  if (!trimmed.startsWith('+') && digits.length <= 9) return groupDigits(digits, UZ_PHONE_GROUPS);
  return `+${digits.slice(0, 15)}`;
}

/** The phone to store: formatted, with +998 added to a complete local Uzbek number; null when blank. */
export function normalizePhone(value: string | null | undefined): string | null {
  const formatted = formatPhone(value);
  if (!formatted || formatted === '+') return null;
  const digits = formatted.replace(/\D/g, '');
  return !formatted.startsWith('+') && digits.length === 9 ? formatPhone(`998${digits}`) : formatted;
}
