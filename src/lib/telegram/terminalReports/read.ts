import 'server-only';

import { generateText, Output, type LanguageModel, type ModelMessage } from 'ai';
import { assistantModels, fallbackReason, type FallbackReason } from 'hoggish-assistant/server';
import { acceptReading, badAmount, confirmedReports, isReportNumber, type AcceptedTerminalReport, readingDifference, type ReportProblem } from '@/lib/calculations/terminalReports';
import { formatDateShort } from '@/lib/formatters';
import { paperReport, type SeenReport } from './paper';
import { TERMINAL_REPORT_REQUEST, TERMINAL_REPORT_SYSTEM_PROMPT, terminalReportPhotoSchema, type TerminalReportPhoto } from './prompt';

type Generate = (options: {
  model: LanguageModel;
  instructions: string;
  messages: ModelMessage[];
  output: unknown;
  maxOutputTokens: number;
  maxRetries: number;
  providerOptions?: Record<string, Record<string, unknown>>;
  abortSignal: AbortSignal;
}) => Promise<{ output: TerminalReportPhoto; usage: { inputTokens?: number; outputTokens?: number } }>;

/** Longest one model may take for all its readings of a photo before the next one takes over; the bot gives less (`BOT_MODEL_TIMEOUT_MS`). */
export const MODEL_TIMEOUT_MS = 25_000;
/** A photo is used only when this many readings of it agree. */
const READINGS = 2;
/** Models that may look at a photo and find no usable report on it: one can miss what the next one reads, but a photo of something else must not use up the day's requests. */
const MAX_EMPTY_MODELS = 3;
/** With these the figures were seen and cannot be right; with the others some of the report was not seen. */
const UNCLEAR: ReadonlySet<ReportProblem['cause']> = new Set(['bad_amount', 'sums', 'total', 'count']);

export type UnsureReason =
  /** No model that looked found a complete report on the photo: another picture, or too blurred. */
  | 'no_report'
  /** Two readings are not the same, or a figure of the only reports is no whole sum: a misread digit or point. */
  | 'readings_differ'
  /** The readings have the same figures but another closing date or time. */
  | 'no_close_date'
  /** No model of the chain answered; `failures` says why. */
  | 'no_answer';

export interface ModelFailure {
  model: string;
  /** Never the provider's own message: it can hold the answer or the request. */
  reason: FallbackReason | 'timeout' | 'error';
}

/** `unreadable`: something with a digit that is no time `reportTime` knows. */
export type ClosingSeen = 'none' | 'clock' | 'dated' | 'unreadable';

/** One answer of a model that came: how many reports it gave, and why some of them cannot be used. Of `rejected` only the causes may be logged, as it has figures. */
export interface Look {
  model: string;
  reports: number;
  /** How many values it copied from a printed report; null for a screen. */
  paperValues: number | null;
  /** How it gave each report's closing, which may be logged as it has no figure. */
  closings: ClosingSeen[];
  rejected: Array<ReportProblem & { /** The fields it left empty. */ empty: string[] }>;
}

interface ReadingCost {
  /** The model that read the photo, null when none answered. */
  model: string | null;
  seconds: number;
  usage: { inputTokens: number; outputTokens: number };
  /** Models that were tried before it. */
  failures: ModelFailure[];
  /** Numbers of the reports that were seen on the photo but are not in the result: cut off, or read differently. */
  droppedReports: number[];
  /** Those of `droppedReports` that are beside a printed report, which is read alone. */
  besidePaper: number[];
  /** Reports seen on the photo without a readable number: the most in one reading. They are not in the result either. */
  unnumberedReports: number;
  /** Every answer that came, in order, to tell why a photo was not read. */
  looks: Look[];
  /** For an unsure photo what was wrong, for people: of each report the last look that saw any could not use, or what two looks differ in. Empty when no report was seen. */
  problems: ReportProblem[];
}

export type TerminalPhotoReading = ReadingCost & ({
  reports: AcceptedTerminalReport[];
  /** Numbers of those without a closing time although a reading saw one: not known to be open, and not confirmed as closed. */
  unclearClosings: number[];
  /** Whether enough readings agreed and every report seen had a readable number. The app must refuse the amounts when not. */
  confirmed: boolean;
  unsure?: undefined;
} | { unsure: UnsureReason });

export interface ReadOptions {
  /** Only this model of the chain, for the measurement. */
  model?: string;
  /** Readings that must agree, at least one. Fewer than two, only for the measurement, leave the result unconfirmed. */
  reads?: number;
  /** The moment (epoch ms) all models together must be done by, for the bot; without it only each model has a limit. */
  deadlineAt?: number;
}

/** `января` to `декабря`, as the headings have them. */
const MONTHS = Array.from({ length: 12 }, (_, index) => formatDateShort(`2026-${String(index + 1).padStart(2, '0')}-01`, 'ru').split(' ')[1]);
/** A date heading of the list copied as it stands, with a clock time right behind it: `5 января 2026 14:03:09`, also without the last space, or with `г.` after the year. */
const HEADING_DATE = new RegExp(`^(\\d{1,2})\\s+(${MONTHS.join('|')})\\s+(\\d{4})(?:\\s*г\\.?)?[T,\\s]*(?=\\d{2}:)`, 'i');

/**
 * `2026-01-05T14:03:09` or `14:03:09`, else null. The printed report has the day
 * first (`05-01-2026 14:03:09`), which is turned around here and not by the model,
 * and so is the heading of the list, which a model sometimes copies instead of
 * writing it in digits. Only a date with its day, month and year: nothing is filled in.
 * A report whose closing time is null is never taken for a closed one by the bot.
 */
function reportTime(text: string | null): string | null {
  const written = (text?.trim() ?? '')
    .replace(/^(\d{2})-(\d{2})-(\d{4})(?=[T ])/, '$3-$2-$1')
    .replace(HEADING_DATE, (_, day: string, month: string, year: string) => `${year}-${String(MONTHS.indexOf(month.toLowerCase()) + 1).padStart(2, '0')}-${day.padStart(2, '0')}T`);
  const match = /^(?:(\d{4}-\d{2}-\d{2})[T ])?((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/.exec(written);
  if (!match) return null;
  const [, date, clock] = match;
  if (!date) return clock;
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date ? null : `${date}T${clock}`;
}

function closingSeen(text: string | null): ClosingSeen {
  const time = reportTime(text);
  if (time === null) return /\d/.test(text ?? '') ? 'unreadable' : 'none';
  return time.includes('T') ? 'dated' : 'clock';
}

/** A date as only the printed report has it. */
const isDayFirst = (time: string | null) => /^\s*\d{1,2}[-./]\d{1,2}[-./]\d{4}/.test(time ?? '');
/** Nothing, or a clock time, also one that was not read to its end: all the list shows of an opening. */
const isBareClock = (time: string | null) => /^\s*(\d{1,2}:\d{0,2}(:\d{0,2})?\s*)?$/.test(time ?? '');

/**
 * Whether a report has together what only paper shows together. On a screen the sales
 * lines are in the list, beside the times but without a total, a counter or anything but
 * the clock time of the opening, however a date there is written; or at the top of one report, whose closing time and counters are a
 * screen further down.
 */
function isSlipShaped({ cashSales, cardSales, totalReceived, openedAt, closedAt, grossCash, grossCard }: TerminalReportPhoto['reports'][number]): boolean {
  if (isDayFirst(openedAt) || isDayFirst(closedAt)) return true;
  if (cashSales === null || cardSales === null) return false;
  return (totalReceived !== null && closedAt !== null) || grossCash !== null || grossCard !== null || !isBareClock(openedAt);
}

/**
 * Every report of one answer, as it was read. A printed one is read only from its
 * column of values: one that the model put among the reports of a screen, with the
 * values paired by itself, can have cash in the place of card and still add up.
 * `others`: numbers of more reports the model named beside a slip, which are not read.
 */
function seenReports({ layout, terminalNumber, reports, paper }: TerminalReportPhoto): { seen: SeenReport[]; isPaper: boolean; others: number[] } {
  const numberOf = ({ reportNumber }: { reportNumber: number | null }) => (isReportNumber(reportNumber) ? reportNumber : null);
  if (layout === 'paper' || paper?.values.some((value) => value.trim() !== '')) {
    return { seen: [paperReport(paper ?? { kind: null, values: [] })], isPaper: true, others: reports.flatMap((report) => numberOf(report) ?? []) };
  }
  const seen = reports.map((report): SeenReport => {
    const cause = isSlipShaped(report) ? 'paper_unread' : layout === 'screen' ? null : 'unknown_layout';
    return { report: { ...report, terminalNumber: terminalNumber?.replace(/\s/g, '') ?? null }, problem: cause && { cause, reportNumber: numberOf(report) } };
  });
  return { seen, isPaper: seen.some(({ problem }) => problem?.cause === 'paper_unread'), others: [] };
}

/** The usable ones among them; the rest (a card cut off by the edge, an amount that cannot be) is left out. */
function acceptedReports(seen: readonly SeenReport[]): { reports: AcceptedTerminalReport[]; rejected: Look['rejected'] } {
  const accepted: AcceptedTerminalReport[] = [];
  const rejected: Look['rejected'] = [];
  for (const { report, problem } of seen) {
    const fields = { ...report, openedAt: reportTime(report.openedAt), closedAt: reportTime(report.closedAt) };
    const reading = acceptReading(fields);
    if (reading.ok && !problem) {
      accepted.push(reading.report);
      continue;
    }
    const reportNumber = isReportNumber(report.reportNumber) ? report.reportNumber : null;
    const why: ReportProblem = problem ?? (reading.ok || reading.reason === 'bad_amount'
      ? { cause: 'bad_amount', reportNumber, amount: badAmount(fields) }
      : { cause: reading.reason, reportNumber });
    rejected.push({ ...why, empty: Object.entries(fields).flatMap(([field, value]) => (value === null ? [field] : [])) });
  }
  return { reports: accepted, rejected };
}

/** The lite models first, each group in its own order. Nothing but its name says that a model is a lite one. */
const liteFirst = <T extends { model: string }>(models: readonly T[]): T[] => {
  const isLite = ({ model }: T) => /-lite\b/.test(model);
  return [...models.filter(isLite), ...models.filter((entry) => !isLite(entry))];
};

/**
 * Reads the X and Z reports on a photo of a card terminal with the assistant's
 * configured models, the lite ones first: they read these photos right in a few
 * seconds, and two slow full models would use up the bot's time before a lite one is
 * asked. One model reads the photo twice and both readings must
 * agree, else the photo is unsure; when a model fails, runs out of time or finds
 * no usable report the next one starts over (`MAX_EMPTY_MODELS`). Null when no model may be used: the
 * library chooses them from the API keys (`assistantModels`) and gives no photo to
 * Groq, so without a key, or with only Groq's, there is none.
 *
 * Nothing about a photo is logged here.
 */
export function createTerminalReportReader(
  env: Record<string, string | undefined> = process.env,
  generate: Generate = generateText as unknown as Generate,
  timeoutMs = MODEL_TIMEOUT_MS,
) {
  const provider = assistantModels(env, { task: 'photos' });
  if (!provider.configured || provider.models.length === 0) return null;

  return async (image: Uint8Array, mediaType: string, options: ReadOptions = {}): Promise<TerminalPhotoReading> => {
    const models = options.model === undefined ? liteFirst(provider.models) : provider.models.filter(({ model }) => model === options.model);
    if (models.length === 0) throw new Error(`Unknown model. Configured: ${provider.models.map(({ model }) => model).join(', ')}`);
    const asked = options.reads ?? READINGS;
    const reads = Number.isFinite(asked) ? Math.max(1, Math.floor(asked)) : 1;
    const started = Date.now();
    const usage = { inputTokens: 0, outputTokens: 0 };
    const failures: ModelFailure[] = [];
    const looks: Look[] = [];
    /** What is said when no later model does better than the ones that found no usable report. */
    let unread = null as (ReadingCost & { unsure: UnsureReason }) | null;
    let emptyModels = 0;
    /** What the models without a usable report saw on a screen: a later one that misses a report does not make it unseen. */
    const before = { numbers: new Set<number>(), unnumbered: 0 };
    /** Numbers of the reports any answer, of whichever model, saw a closing of on a screen. */
    const closedOnScreen = new Set<number>();
    let cutByDeadline: AbortSignal | null = null;

    for (const entry of models) {
      const untilDeadline = (options.deadlineAt ?? Number.POSITIVE_INFINITY) - Date.now();
      // A timer can fire a moment before the clock shows the deadline: an attempt it cut short is the last one.
      if (untilDeadline <= 0 || cutByDeadline?.aborted) break;
      const left = Math.min(timeoutMs, untilDeadline);
      const abortSignal = AbortSignal.timeout(left);
      cutByDeadline = untilDeadline <= timeoutMs ? abortSignal : null;
      const seen = new Set<number>();
      const beside = new Set<number>();
      const withClosing = new Set<number>();
      let unnumberedReports = 0;
      // A slip is one report: what an earlier look took for its number is no other one.
      let isPaper = false;
      const readOnce = async () => {
        const result = await generate({
          model: entry.languageModel,
          instructions: TERMINAL_REPORT_SYSTEM_PROMPT,
          messages: [{
            role: 'user',
            content: [
              { type: 'file', mediaType, data: image },
              { type: 'text', text: TERMINAL_REPORT_REQUEST },
            ],
          }],
          output: Output.object({ schema: terminalReportPhotoSchema }),
          // Thinking counts too; four reports take about 800.
          maxOutputTokens: 4_096,
          maxRetries: provider.maxRetries,
          providerOptions: entry.providerOptions ?? provider.providerOptions,
          abortSignal,
        });
        usage.inputTokens += result.usage.inputTokens ?? 0;
        usage.outputTokens += result.usage.outputTokens ?? 0;
        const { seen: given, isPaper: isPaperLook, others } = seenReports(result.output);
        isPaper ||= isPaperLook;
        const numbers = given.flatMap(({ report: { reportNumber } }) => (isReportNumber(reportNumber) ? [reportNumber] : []));
        for (const number of [...numbers, ...others]) seen.add(number);
        for (const number of others) beside.add(number);
        unnumberedReports = Math.max(unnumberedReports, given.length - numbers.length);
        const { reports, rejected } = acceptedReports(given);
        const closings = given.map(({ report: { closedAt } }) => closingSeen(closedAt));
        for (const [index, { report: { reportNumber } }] of given.entries()) {
          if (reportNumber === null || closings[index] === 'none') continue;
          withClosing.add(reportNumber);
          if (!isPaperLook) closedOnScreen.add(reportNumber);
        }
        looks.push({ model: entry.model, reports: given.length, paperValues: isPaperLook ? result.output.paper?.values.length ?? 0 : null, closings, rejected });
        return { reports, rejected };
      };
      const unnumberedInAll = () => Math.max(unnumberedReports, isPaper ? 0 : before.unnumbered);
      const cost = (kept: readonly AcceptedTerminalReport[] = [], problems: ReportProblem[] = []) => {
        const droppedReports = [...new Set([...(isPaper ? [] : before.numbers), ...seen])].filter((number) => !kept.some(({ reportNumber }) => reportNumber === number));
        return {
          model: entry.model,
          seconds: (Date.now() - started) / 1_000,
          usage,
          failures,
          droppedReports,
          besidePaper: droppedReports.filter((number) => beside.has(number)),
          unnumberedReports: unnumberedInAll(),
          looks,
          problems,
        };
      };

      try {
        let reports: AcceptedTerminalReport[] | null = null;
        let isEmpty = false;
        for (let read = 0; read < reads && !isEmpty; read += 1) {
          const look = await readOnce();
          isEmpty = look.reports.length === 0;
          if (isEmpty) {
            // Figures were seen, but no whole sums, or by one of the two readings only.
            const isUnclear = look.rejected.some(({ cause }) => UNCLEAR.has(cause)) || reports !== null || unread?.unsure === 'readings_differ';
            unread = { unsure: isUnclear ? 'readings_differ' : 'no_report', ...cost([], look.rejected.length > 0 ? look.rejected : unread?.problems) };
            continue;
          }
          const confirmed: AcceptedTerminalReport[] | null = reports === null ? look.reports : confirmedReports(reports, look.reports);
          if (!confirmed) {
            const difference = readingDifference(reports ?? [], look.reports);
            return { unsure: difference?.cause === 'closings_differ' ? 'no_close_date' : 'readings_differ', ...cost([], difference ? [difference] : []) };
          }
          reports = confirmed;
        }
        if (reports && !isEmpty) {
          const hasClosing = (number: number) => withClosing.has(number) || (!isPaper && closedOnScreen.has(number));
          const unclearClosings = reports.filter(({ reportNumber, closedAt }) => closedAt === null && hasClosing(reportNumber)).map(({ reportNumber }) => reportNumber);
          return { reports, unclearClosings, confirmed: reads >= READINGS && unnumberedInAll() === 0, ...cost(reports) };
        }
        if ((emptyModels += 1) >= MAX_EMPTY_MODELS) break;
        if (!isPaper) {
          for (const number of seen) before.numbers.add(number);
          before.unnumbered = Math.max(before.unnumbered, unnumberedReports);
        }
      } catch (error) {
        failures.push({ model: entry.model, reason: abortSignal.aborted ? 'timeout' : fallbackReason(error) ?? 'error' });
      }
    }
    const seconds = (Date.now() - started) / 1_000;
    if (unread) return { ...unread, seconds };
    return { unsure: 'no_answer', model: null, seconds, usage, failures, droppedReports: [], besidePaper: [], unnumberedReports: 0, looks, problems: [] };
  };
}
