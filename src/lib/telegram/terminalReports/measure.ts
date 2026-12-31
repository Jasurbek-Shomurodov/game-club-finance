import { reportCardAmount, type AcceptedTerminalReport } from '@/lib/calculations/terminalReports';
import { formatCurrency } from '@/lib/formatters';
import type { TerminalPhotoReading } from './read';

/**
 * `npm run terminal-reports:test` (scripts/terminal-report-read-test.ts): the
 * command line, the amounts a person read from the photos, and how one photo's
 * reading is judged against them. Only the measurement uses this.
 */

export interface MeasureArgs {
  folder: string;
  /** One model of the chain; null runs the chain as the app would. */
  model: string | null;
  /** This many photos, spread evenly over the folder; null is all of them. */
  limit: number | null;
  reads: number;
  /** Seconds to wait for each request made, for the free tier's per-minute limit. */
  pause: number;
}

const USAGE = 'Usage: npm run terminal-reports:test -- <folder> [--model <id>] [--limit <photos>] [--reads <n>] [--pause <seconds>]';

export function parseMeasureArgs(argv: readonly string[]): MeasureArgs {
  const args: MeasureArgs = { folder: '', model: null, limit: null, reads: 2, pause: 7 };
  for (let index = 0; index < argv.length; index += 1) {
    const [arg, value] = [argv[index], argv[index + 1] ?? ''];
    if (!arg.startsWith('--')) {
      if (args.folder) throw new Error(USAGE);
      args.folder = arg;
      continue;
    }
    const whole = /^\d{1,3}$/.test(value) ? Number(value) : null;
    if (arg === '--model' && value && !value.startsWith('--')) args.model = value;
    else if (arg === '--limit' && whole) args.limit = whole;
    else if (arg === '--reads' && whole) args.reads = whole;
    else if (arg === '--pause' && whole !== null) args.pause = whole;
    else throw new Error(USAGE);
    index += 1;
  }
  if (!args.folder) throw new Error(USAGE);
  return args;
}

/** `limit` items spread evenly, so that a small sample has both screen layouts. */
export function spread<T>(items: readonly T[], limit: number | null): T[] {
  if (limit === null || limit >= items.length) return [...items];
  return Array.from({ length: limit }, (_, index) => items[Math.floor((index * items.length) / limit)]);
}

interface ExpectedReport {
  amount: number;
  opened: string;
  closed: string;
  grossNonCash: number;
}

export interface ExpectedReports {
  terminal: string;
  reports: Record<string, ExpectedReport>;
  /** Which reports a photo shows, where that is known. */
  photos: Record<string, number[]>;
}

export function parseExpected(content: string): ExpectedReports {
  const file = JSON.parse(content) as Partial<ExpectedReports> | null;
  const reports = Object.values(file?.reports ?? {});
  const complete = reports.length > 0 && reports.every((report) => Number.isInteger(report.amount) && Number.isInteger(report.grossNonCash)
    && typeof report.opened === 'string' && typeof report.closed === 'string');
  if (typeof file?.terminal !== 'string' || !complete) {
    throw new Error('expected.json needs "terminal" and "reports" by number, each with amount, opened, closed and grossNonCash.');
  }
  return { terminal: file.terminal, reports: file.reports!, photos: file.photos ?? {} };
}

export interface PhotoScore {
  verdict: 'right' | 'unsure' | 'wrong' | 'no_answer';
  /** What was wrong or missing. */
  notes: string[];
  /** Times that differ. They are not money, so they do not make a photo wrong. */
  wrongTimes: number;
  /** Card sales given without cash sales, as when the screen prints neither. They can hold cash, so the photo is not right even when they fit. */
  filledIn: number;
}

/** A reading may have the clock time only. */
const sameTime = (read: string | null, expected: string) => read === null || expected.endsWith(read);

function scoreReport(report: AcceptedTerminalReport, expected: ExpectedReports) {
  const known = expected.reports[report.reportNumber];
  const name = `№ ${report.reportNumber}`;
  if (!known) return { wrong: [`${name}: no such report`], missing: [], wrongTimes: 0, filledIn: 0 };

  const wrong: string[] = [];
  const missing: string[] = [];
  const compare = (label: string, read: number | null, right: number) => {
    if (read === null) missing.push(`${name}: ${label} not read`);
    else if (read !== right) wrong.push(`${name}: ${label} ${formatCurrency(read)}, expected ${formatCurrency(right)}`);
  };
  if (report.terminalNumber !== expected.terminal) wrong.push(`${name}: another terminal number`);
  if (report.grossCard !== null) compare('card counter', report.grossCard, known.grossNonCash);
  // The amount as the app would take it, given a right card counter of the closed report before. The total
  // received is not compared: it can hold cash, which expected.json does not have.
  const before: AcceptedTerminalReport = {
    ...report, reportNumber: report.reportNumber - 1, kind: 'z', closedAt: known.opened, grossCash: null, grossCard: known.grossNonCash - known.amount,
  };
  compare('card amount', reportCardAmount(report, before), known.amount);
  const filledIn = report.cardSales !== null && report.cashSales === null;
  if (filledIn) missing.push(`${name}: card sales without cash sales`);
  return {
    wrong,
    missing,
    wrongTimes: [sameTime(report.openedAt, known.opened), sameTime(report.closedAt, known.closed)].filter((same) => !same).length,
    filledIn: filledIn ? 1 : 0,
  };
}

/** Wrong when anything read is wrong, right when every report the photo is known to show was read right, nothing was filled in and every report seen has a number, else not sure. */
export function scorePhoto(photo: string, reading: TerminalPhotoReading, expected: ExpectedReports): PhotoScore {
  if (reading.unsure === 'no_answer') {
    return { verdict: 'no_answer', notes: reading.failures.map(({ model, reason }) => `${model}: ${reason}`), wrongTimes: 0, filledIn: 0 };
  }
  const unnumbered = reading.unnumberedReports > 0 ? [`seen without a readable number: ${reading.unnumberedReports}`] : [];
  if (reading.unsure) return { verdict: 'unsure', notes: [reading.unsure, ...unnumbered], wrongTimes: 0, filledIn: 0 };

  const shown = expected.photos[photo];
  const scores = reading.reports.map((report) => scoreReport(report, expected));
  const wrong = scores.flatMap((score) => score.wrong);
  const missing = [...scores.flatMap((score) => score.missing), ...unnumbered];
  if (shown) {
    const read = reading.reports.map(({ reportNumber }) => reportNumber);
    wrong.push(...read.filter((number) => expected.reports[number] && !shown.includes(number)).map((number) => `№ ${number}: not on this photo`));
    missing.push(...shown.filter((number) => !read.includes(number)).map((number) => `№ ${number}: not read`));
  }
  return {
    verdict: wrong.length > 0 ? 'wrong' : missing.length > 0 || reading.reports.length === 0 ? 'unsure' : 'right',
    notes: [...wrong, ...missing],
    wrongTimes: scores.reduce((sum, score) => sum + score.wrongTimes, 0),
    filledIn: scores.reduce((sum, score) => sum + score.filledIn, 0),
  };
}
