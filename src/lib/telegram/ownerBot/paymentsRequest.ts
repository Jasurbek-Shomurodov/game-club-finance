import { shiftPaymentDate } from '../../calculations/paymentDays';
import { isoDateParam, monthRange, previousYearMonth } from '../../utils';

/**
 * What the owner writes after /payments, read without guessing
 * (docs/plans/click-payments-history.md): a day, a range of days, a month, a
 * range of months or the last N months, in Russian, Uzbek or English, with
 * names (a club, a source) anywhere among them. Pure: `paymentsWords` reads the
 * text, `periodRange` turns the period into dates of a club's own calendar.
 */

/** A day or a whole month as it was written; the year only when it was. */
interface WrittenDate {
  year: number | null;
  month: number;
  day: number | null;
}
type Relative = 'today' | 'yesterday';

export type WrittenPeriod =
  /** The last `count` calendar months, the running one included. */
  | { kind: 'months'; count: number }
  | { kind: 'previous_month' }
  | { kind: 'between'; from: WrittenDate | Relative; to: WrittenDate | Relative };

export interface PaymentsWords {
  period: WrittenPeriod | null;
  /** The other words, in their order: names, for the caller to know. */
  names: string[];
}

/** The most months one answer goes back. */
const MAX_MONTHS = 24;

const byWord = <T>(entries: ReadonlyArray<readonly [value: T, words: string]>) => (
  new Map(entries.flatMap(([value, words]) => words.split(' ').map((word) => [word, value] as const)))
);

/** Month names, whole or as commonly cut, in Russian (both cases), Uzbek (both scripts) and English. */
const MONTHS = byWord<number>([
  [1, 'январь января январе янв январ yanvar january jan'],
  [2, 'февраль февраля феврале фев феврал fevral february feb'],
  [3, 'март марта марте мар mart march mar'],
  [4, 'апрель апреля апреле апр апрел aprel april apr'],
  [5, 'май мая мае may'],
  [6, 'июнь июня июне июн iyun june jun'],
  [7, 'июль июля июле июл iyul july jul'],
  [8, 'август августа августе авг avgust august aug'],
  [9, 'сентябрь сентября сентябре сен сент сентябр sentabr sentyabr september sep sept'],
  [10, 'октябрь октября октябре окт октябр oktabr oktyabr october oct'],
  [11, 'ноябрь ноября ноябре ноя нояб ноябр noyabr november nov'],
  [12, 'декабрь декабря декабре дек декабр dekabr december dec'],
]);

type Mark = Relative | 'since' | 'to' | 'dan' | 'until' | 'unit' | 'this' | 'last' | 'filler';
const MARKS = byWord<Mark>([
  ['today', 'сегодня today bugun бугун'],
  ['yesterday', 'вчера yesterday kecha кеча'],
  ['since', 'с со from since'],
  ['to', 'по до to till until'],
  // Uzbek, after the day they are about: "1-dekabrdan 25-dekabrgacha".
  ['dan', 'dan дан'],
  ['until', 'gacha гача'],
  ['unit', 'месяц месяца месяцев мес month months oy ой'],
  ['this', 'этот текущий this bu бу'],
  ['last', 'прошлый последний последние последних last previous past oxirgi охирги o\'tgan ўтган'],
  ['filler', 'за в на for in on of the г год года yil йил'],
]);

type Token =
  | { kind: 'date'; date: WrittenDate }
  | { kind: 'number'; value: number }
  | { kind: 'year'; value: number }
  | { kind: 'month'; value: number }
  | { kind: Exclude<Mark, 'filler'>; dash?: true }
  | { kind: 'name'; word: string };

const fullYear = (written: string) => (written.length === 2 ? 2000 + Number(written) : Number(written));

/** Each pattern at the place reading has come to; the first that fits is taken. */
const PATTERNS: ReadonlyArray<readonly [RegExp, (match: RegExpExecArray) => Token | null]> = [
  [/(\d{4})-(\d{2})-(\d{2})(?!\d)/y, ([, year, month, day]) => ({ kind: 'date', date: { year: Number(year), month: Number(month), day: Number(day) } })],
  [/(\d{4})-(\d{2})(?![\d.])/y, ([, year, month]) => ({ kind: 'date', date: { year: Number(year), month: Number(month), day: null } })],
  [/(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})(?!\d)/y, ([, day, month, year]) => ({ kind: 'date', date: { year: fullYear(year), month: Number(month), day: Number(day) } })],
  [/(\d{1,2})[./](\d{4})(?!\d)/y, ([, month, year]) => ({ kind: 'date', date: { year: Number(year), month: Number(month), day: null } })],
  [/(\d{1,2})[./](\d{1,2})(?!\d)/y, ([, day, month]) => ({ kind: 'date', date: { year: null, month: Number(month), day: Number(day) } })],
  [/(\d{4})(?!\d)/y, ([, year]) => ({ kind: 'year', value: Number(year) })],
  [/(\d{1,2})(?!\d)/y, ([, value]) => ({ kind: 'number', value: Number(value) })],
  [/-/y, () => ({ kind: 'to', dash: true })],
  [/\p{L}[\p{L}\p{M}\p{Nd}']*/uy, ([word]) => wordToken(word)],
  // Punctuation of a sentence, but not inside a number.
  [/[\s?!]+|[.,](?!\d)/y, () => null],
];

function wordToken(word: string): Token | null {
  const month = MONTHS.get(word);
  if (month !== undefined) return { kind: 'month', value: month };
  const mark = MARKS.get(word);
  if (mark === 'filler') return null;
  return mark ? { kind: mark } : { kind: 'name', word };
}

/** The text in pieces, or null when some sign in it has no meaning here. */
function tokensOf(text: string): Token[] | null {
  const plain = text.normalize('NFC').toLowerCase().replace(/ё/g, 'е').replace(/[‘’ʻʼ`´]/g, "'").replace(/\s*[-‐‑‒–—−]+\s*/g, '-')
    .replace(/[\p{L}\p{M}']+/gu, (word) => monthWithEnding(word) ?? word);
  const tokens: Token[] = [];
  for (let at = 0; at < plain.length;) {
    let next = at;
    for (const [pattern, read] of PATTERNS) {
      pattern.lastIndex = at;
      const match = pattern.exec(plain);
      if (!match) continue;
      const token = read(match);
      if (token) tokens.push(token);
      next = pattern.lastIndex;
      break;
    }
    if (next === at) return null;
    at = next;
  }
  // "2-dekabr", "1-25-dekabr": the dash belongs to the day. In "december 1-december 25" it does not.
  return tokens.filter((token, at) => !(
    token.kind === 'to' && token.dash && tokens[at - 1]?.kind === 'number' && tokens[at - 2]?.kind !== 'month' && tokens[at + 1]?.kind === 'month'
  ));
}

/** A month's name, with its Uzbek ending apart ("dekabrdan" is "dekabr dan"); null for any other word. */
function monthWithEnding(word: string): string | null {
  if (MONTHS.has(word)) return word;
  const [, month, ending] = /^(.+?)(dan|gacha|da|ning|дан|гача|да|нинг)$/.exec(word) ?? [];
  if (!month || !MONTHS.has(month)) return null;
  return /^(?:dan|gacha|дан|гача)$/.test(ending) ? `${month} ${ending}` : month;
}

/** Only a day of some month, the month being the other end's ("1-25 декабря"). */
type BareDay = { bareDay: number };
type End = WrittenDate | Relative | BareDay;

/** One end of a period, or null when these pieces are not one. */
function endOf(tokens: readonly Token[]): End | null {
  const values: { date?: WrittenDate; number?: number; year?: number; month?: number } = {};
  let relative: Relative | null = null;
  for (const token of tokens) {
    if (token.kind === 'today' || token.kind === 'yesterday') {
      if (tokens.length > 1) return null;
      relative = token.kind;
    } else if (token.kind === 'date') {
      if (values.date) return null;
      values.date = token.date;
    } else if (token.kind === 'number' || token.kind === 'year' || token.kind === 'month') {
      if (values[token.kind] !== undefined) return null;
      values[token.kind] = token.value;
    } else return null;
  }
  if (relative) return relative;
  const { date, number, year, month } = values;
  if (date) {
    if (number !== undefined || month !== undefined || (year !== undefined && (date.year !== null || tokens[0].kind === 'year'))) return null;
    return { ...date, year: date.year ?? year ?? null };
  }
  if (month !== undefined) return { year: year ?? null, month, day: number ?? null };
  return number !== undefined && year === undefined ? { bareDay: number } : null;
}

/** The period these pieces say, or null when they say none that is certain. */
function periodOf(tokens: readonly Token[]): WrittenPeriod | null {
  const kinds = tokens.map(({ kind }) => kind).join(' ');
  if (kinds === 'unit' || kinds === 'this unit') return { kind: 'months', count: 1 };
  if (kinds === 'last unit') return { kind: 'previous_month' };
  const count = tokens.find((token) => token.kind === 'number')?.value ?? 0;
  if (/^(?:last )?number unit$/.test(kinds)) return count >= 1 && count <= MAX_MONTHS ? { kind: 'months', count } : null;

  // "с 1 декабря", "1-dekabrdan": up to now.
  const since = tokens[0]?.kind === 'since';
  const dan = tokens.at(-1)?.kind === 'dan';
  const parts: Token[][] = [[]];
  for (const token of tokens.slice(since ? 1 : 0, dan ? -1 : undefined)) {
    if (token.kind === 'to' || token.kind === 'dan') parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  if ((since || dan) && parts.length === 1) parts.push([{ kind: 'today' }]);
  // Alone it does not say from when.
  if (parts.length === 2 && parts[1].at(-1)?.kind === 'until') parts[1].pop();
  if (parts.length > 2) return null;
  const [from, to] = [endOf(parts[0]), parts.length === 1 ? endOf(parts[0]) : endOf(parts[1])];
  if (!from || !to) return null;
  const [start, end] = [withMonthOf(from, to), withMonthOf(to, from)];
  return start && end ? { kind: 'between', from: start, to: end } : null;
}

/** A bare day gets the month, and the year, of the other end; null when that has none. */
function withMonthOf(end: End, other: End): WrittenDate | Relative | null {
  if (typeof end === 'string' || !('bareDay' in end)) return end;
  return typeof other === 'string' || 'bareDay' in other || other.day === null ? null : { ...other, day: end.bareDay };
}

/** What the words after /payments say, or null when any part of them has no certain meaning. */
export function paymentsWords(text: string): PaymentsWords | null {
  const read = readWords(text);
  if (read) return read;
  const mended = text.replace(DASHED_SECOND_DAY, '$1.$2-$3.$4');
  return mended === text ? null : readWords(mended);
}

/**
 * Two days without years, the second written with a dash for its dot
 * ("1.12-25-12"). Only this slip: with the first day whole and a dash after it
 * the rest is far most likely the other day. Looser mixes ("17 1-10.12", "1-12-26-12")
 * have other readings, so they are not guessed. Tried only when the text means
 * nothing as it is written.
 */
const DASHED_SECOND_DAY = /(?<![\d./‐‑‒–—−-]\s*)(\d{1,2})[./](\d{1,2})\s*[‐‑‒–—−-]\s*(\d{1,2})\s*[‐‑‒–—−-]\s*(\d{1,2})(?!\s*[./‐‑‒–—−-]?\s*\d)/;

function readWords(text: string): PaymentsWords | null {
  const tokens = tokensOf(text);
  if (!tokens) return null;
  const names = tokens.flatMap((token) => (token.kind === 'name' ? [token.word] : []));
  const rest = tokens.filter(({ kind }) => kind !== 'name');
  if (rest.length === 0) return { period: null, names };
  const period = periodOf(rest);
  return period && { period, names };
}

export type PeriodProblem = 'impossible' | 'future';

const iso = (year: number, month: number, day: number) => (
  isoDateParam(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
);
const firstDayOf = ({ month, day }: WrittenDate, year: number) => iso(year, month, day ?? 1);
const lastDayOf = ({ month, day }: WrittenDate, year: number) => {
  if (day !== null) return iso(year, month, day);
  const first = iso(year, month, 1);
  return first && monthRange(first.slice(0, 7)).to;
};
/** 29 February is at most this many years away. */
const YEARS_BACK = 8;

/**
 * The period's dates, both included, for a club whose current payment day is
 * `today`. A day or month without a year is the most recent one that has begun,
 * by `latest`: the furthest day among the clubs asked for, so that one date
 * written is one date for all of them.
 * Two ends without years are in one year when they are written in the year's
 * order; otherwise they either go over New Year or are written the wrong way
 * round, whichever is the shorter period. A period that is still running ends today.
 */
export function periodRange(period: WrittenPeriod, today: string, latest = today): { from: string; to: string } | PeriodProblem {
  if (period.kind !== 'between') {
    let month = today.slice(0, 7);
    if (period.kind === 'previous_month') return monthRange(previousYearMonth(month));
    for (let back = 1; back < period.count; back += 1) month = previousYearMonth(month);
    return { from: `${month}-01`, to: today };
  }
  const thisYear = Number(latest.slice(0, 4));
  const written = (end: WrittenDate | Relative): WrittenDate => {
    if (typeof end !== 'string') return end;
    const [year, month, day] = (end === 'today' ? today : shiftPaymentDate(today, -1)).split('-').map(Number);
    return { year, month, day };
  };
  const recentYear = (end: WrittenDate): number | null => {
    for (let year = thisYear; year >= thisYear - YEARS_BACK; year -= 1) {
      const first = firstDayOf(end, year);
      if (first !== null && first <= latest) return year;
    }
    return null;
  };
  /** The dates from one end to the other, whichever comes first. */
  const between = (fromYear: number | null, toYear: number | null) => {
    if (fromYear === null || toYear === null) return null;
    const [a, b] = [firstDayOf(from, fromYear), firstDayOf(to, toYear)];
    if (a === null || b === null) return null;
    return a <= b ? { from: a, to: lastDayOf(to, toYear)! } : { from: b, to: lastDayOf(from, fromYear)! };
  };
  const [from, to] = [written(period.from), written(period.to)];

  let range;
  if (from.year !== null && to.year !== null) range = between(from.year, to.year);
  else if (from.month * 100 + (from.day ?? 1) <= to.month * 100 + (to.day ?? 1)) {
    const year = from.year ?? to.year ?? recentYear(from);
    range = between(year, year);
  } else {
    const overNewYear = to.year !== null ? to.year - 1 : from.year ?? recentYear(from);
    const sameYear = from.year ?? to.year ?? recentYear(to);
    const length = (dates: { from: string; to: string }) => Date.parse(dates.to) - Date.parse(dates.from);
    range = [between(overNewYear, overNewYear === null ? null : overNewYear + 1), between(sameYear, sameYear)]
      .filter((dates) => dates !== null)
      .sort((a, b) => length(a) - length(b))[0];
  }
  if (!range) return 'impossible';
  if (range.from > today) return 'future';
  return { from: range.from, to: range.to > today ? today : range.to };
}
