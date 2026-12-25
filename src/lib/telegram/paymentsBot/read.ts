import { isoDateParam, tashkentInstant } from '@/lib/utils';
import { CURRENCY_PATTERN, foldWord, saysNotSuccessful, SUCCESS_PHRASE } from './words';

/**
 * One reader for every payment service's message
 * (docs/plans/click-payments-bot.md). It finds facts by what they are, in any
 * order of lines and whichever service wrote them, and ignores the lines it
 * does not know. A payment needs exactly one amount, one time, one id and one
 * success status; anything missing, doubled or conflicting is a flag for a
 * person, never a guess. The same text always gives the same answer.
 *
 * Nothing here returns text of the message except the payment's id, so a
 * customer's name, phone or card cannot get out.
 */

/** What a message says about its payment; null where it could not be read. */
export interface PaymentFacts {
  paymentId: string | null;
  amount: number | null;
  /** ISO instant of the Tashkent wall clock in the message, never when it arrived. */
  paidAt: string | null;
  /** The digits in brackets on the first line, when there are any. */
  serviceNumber: number | null;
}

/** Why a message is not a payment. */
export type ReadProblem = 'unparsed' | 'not_successful';

export type PaymentReading = PaymentFacts & { problem: ReadProblem | null };

export const NOTHING_READ: PaymentReading = { paymentId: null, amount: null, paidAt: null, serviceNumber: null, problem: 'unparsed' };

/** The message's non-empty lines, without invisible characters, every space a plain one. */
function messageLines(text: string): string[] {
  return text
    .normalize('NFC')
    .replace(/[\p{Cf}\uFE0E\uFE0F]/gu, '')
    .split(/\r\n|[\n\r\u0085\u2028\u2029]/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** The value when there is exactly one and it could be read. */
const only = <T>(found: ReadonlyArray<T | null>): T | null => (found.length === 1 ? found[0] : null);

/**
 * A written amount: thousands in groups of three by one separator (space,
 * comma or dot) or not at all, then optionally another separator, comma or
 * dot, with exactly two decimals. Null for any other form.
 */
export function parseWrittenAmount(written: string): number | null {
  const match = /^(0|[1-9]\d*|[1-9]\d{0,2}(?:([ ,.])\d{3})(?:\2\d{3})*)(?:([,.])(\d{2}))?$/.exec(written);
  if (!match) return null;
  const [, whole, thousands, decimal, fraction] = match;
  if (decimal !== undefined && decimal === thousands) return null;
  const amount = Number(`${whole.replace(/[ ,.]/g, '')}.${fraction ?? '0'}`);
  // Above this the database's numeric(14,2) has no room.
  return amount > 0 && amount < 1e12 ? amount : null;
}

const CURRENCY = new RegExp(`${CURRENCY_PATTERN}(?![\\p{L}\\p{N}])`, 'giu');

/** Every number directly before a currency word; null for one that could be read in more than one way. */
function amountsOf(line: string): Array<number | null> {
  const found: Array<number | null> = [];
  for (const match of line.matchAll(CURRENCY)) {
    // Back from the word, not a search from the line's start: a long line with many amounts stays fast.
    let start = match.index;
    while (start > 0 && /[\d .,]/.test(line[start - 1])) start -= 1;
    const run = line.slice(start, match.index);
    if (!/\d/.test(run)) continue;
    const written = run.trim().replace(/^[.,] /, '').trim();
    const rest = line.slice(0, start);
    // Glued to something ("x2", "21:30", "№5"), or signed: which part is the amount is not certain.
    const glued = run[0] !== ' ' && /[\p{L}\p{N}:/%]$/u.test(rest) && !/\p{L}:$/u.test(rest);
    const signed = /[-+−–—*•#№]$/u.test(rest.trimEnd());
    found.push(glued || signed ? null : parseWrittenAmount(written));
  }
  return found;
}

/** The one date with the one time of day beside it, in either order; null for none, several or an impossible one. */
function readPaidAt(lines: readonly string[]): string | null {
  const text = lines.join('\n');
  const times = [...text.matchAll(/(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])/g)];
  const dates = [...text.matchAll(/(?<![\d.])\d{1,2}\.\d{1,2}\.\d{4}(?!\d)/g)];
  if (times.length !== 1 || dates.length !== 1) return null;
  const [time, date] = [times[0], dates[0]];
  const [first, second] = time.index < date.index ? [time, date] : [date, time];
  if (!/^,? $/.test(text.slice(first.index + first[0].length, second.index))) return null;
  const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time[0]);
  const day = /^(\d{2})\.(\d{2})\.(20\d{2})$/.exec(date[0]);
  const iso = day && isoDateParam(`${day[3]}-${day[2]}-${day[1]}`);
  if (!clock || !iso) return null;
  return tashkentInstant(iso, Number(clock[1]), Number(clock[2]), Number(clock[3] ?? 0)).toISOString();
}

/** What follows 🆔 on its line: 6 to 64 letters and digits, with a digit, that is not a phone or a card number. */
function paymentIdOf(line: string): string | null {
  const id = line.slice(line.indexOf('🆔') + '🆔'.length).replace(/^[\s:#№-]+/, '');
  if (!/^[A-Za-z0-9]{6,64}$/.test(id) || !/\d/.test(id)) return null;
  return /^998\d{9}$/.test(id) || /^\d{13,19}$/.test(id) ? null : id;
}

/** At most 8 digits: a longer number in brackets could be a phone. */
function readServiceNumber(firstLine: string | undefined): number | null {
  const found = [...(firstLine ?? '').matchAll(/\((\d+)\)/g)].map(([, digits]) => (digits.length <= 8 ? Number(digits) : null));
  return only(found);
}

export function readPaymentMessage(text: string): PaymentReading {
  const lines = messageLines(text);
  const folded = foldWord(lines.join('\n'));
  const facts: PaymentFacts = {
    paymentId: only(lines.filter((line) => line.includes('🆔')).map(paymentIdOf)),
    amount: only(lines.flatMap(amountsOf)),
    paidAt: readPaidAt(lines),
    serviceNumber: readServiceNumber(lines[0]),
  };
  const complete = facts.paymentId !== null && facts.amount !== null && facts.paidAt !== null;
  const successes = [...folded.matchAll(SUCCESS_PHRASE)].length;
  if (saysNotSuccessful(folded) || (complete && successes === 0)) return { ...facts, problem: 'not_successful' };
  return { ...facts, problem: complete && successes === 1 ? null : 'unparsed' };
}
