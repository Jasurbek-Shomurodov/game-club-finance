import 'server-only';

import { generateText, Output, type LanguageModel, type ModelMessage } from 'ai';
import { fallbackReason, providerFromEnv, type FallbackReason } from 'hoggish-assistant/server';
import { acceptReading, confirmedReports, isReportNumber, type AcceptedTerminalReport } from '@/lib/calculations/terminalReports';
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

export type UnsureReason =
  /** No complete report on the photo: another picture, or too blurred. */
  | 'no_report'
  /** Two readings are not the same, or a figure of the only reports is no whole sum: a misread digit or point. */
  | 'readings_differ'
  /** No model of the chain answered; `failures` says why. */
  | 'no_answer';

export interface ModelFailure {
  model: string;
  /** Never the provider's own message: it can hold the answer or the request. */
  reason: FallbackReason | 'timeout' | 'error';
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
  /** Reports seen on the photo without a readable number: the most in one reading. They are not in the result either. */
  unnumberedReports: number;
}

export type TerminalPhotoReading = ReadingCost & ({
  reports: AcceptedTerminalReport[];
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

/**
 * `2026-01-05T14:03:09` or `14:03:09`, else null. The printed report has the day
 * first (`05-01-2026 14:03:09`), which is turned around here and not by the model.
 * A report whose closing time is null is treated as an open shift by the bot.
 */
function reportTime(text: string | null): string | null {
  const written = text?.trim().replace(/^(\d{2})-(\d{2})-(\d{4})(?=[T ])/, '$3-$2-$1') ?? '';
  const match = /^(?:(\d{4}-\d{2}-\d{2})[T ])?((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/.exec(written);
  if (!match) return null;
  const [, date, clock] = match;
  if (!date) return clock;
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date ? null : `${date}T${clock}`;
}

/** The usable reports of one answer; the rest (a card cut off by the edge, an amount that cannot be) is left out. */
function acceptedReports({ terminalNumber, reports }: TerminalReportPhoto): { reports: AcceptedTerminalReport[]; hasBadAmount: boolean } {
  const readings = reports.map((report) => acceptReading({
    ...report,
    terminalNumber: terminalNumber?.replace(/\s/g, '') ?? null,
    openedAt: reportTime(report.openedAt),
    closedAt: reportTime(report.closedAt),
  }));
  return {
    reports: readings.flatMap((reading) => (reading.ok ? [reading.report] : [])),
    hasBadAmount: readings.some((reading) => !reading.ok && reading.reason === 'bad_amount'),
  };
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
 * agree, else the photo is unsure; when a model fails or runs out of time the
 * next one starts over. Null when no model may be used: no key, or the free
 * Gemini tier without its opt-in (as `assistantProvider` in
 * src/lib/assistant/handler.ts: Google may use what is sent there, and a
 * report is club finance).
 *
 * Nothing about a photo is logged here.
 */
export function createTerminalReportReader(
  env: Record<string, string | undefined> = process.env,
  generate: Generate = generateText as unknown as Generate,
  timeoutMs = MODEL_TIMEOUT_MS,
) {
  const provider = providerFromEnv(env, { provider: 'anthropic' });
  if (!provider.configured || provider.models.length === 0) return null;
  const freeTier = provider.models.some((entry) => entry.dailyLimit !== undefined);
  if (freeTier && env.ASSISTANT_ALLOW_FREE_GEMINI?.trim().toLowerCase() !== 'true') {
    console.error('[terminal-reports] free-tier Gemini needs ASSISTANT_ALLOW_FREE_GEMINI=true');
    return null;
  }

  return async (image: Uint8Array, mediaType: string, options: ReadOptions = {}): Promise<TerminalPhotoReading> => {
    const models = options.model === undefined ? liteFirst(provider.models) : provider.models.filter(({ model }) => model === options.model);
    if (models.length === 0) throw new Error(`Unknown model. Configured: ${provider.models.map(({ model }) => model).join(', ')}`);
    const asked = options.reads ?? READINGS;
    const reads = Number.isFinite(asked) ? Math.max(1, Math.floor(asked)) : 1;
    const started = Date.now();
    const usage = { inputTokens: 0, outputTokens: 0 };
    const failures: ModelFailure[] = [];
    let cutByDeadline: AbortSignal | null = null;

    for (const entry of models) {
      const untilDeadline = (options.deadlineAt ?? Number.POSITIVE_INFINITY) - Date.now();
      // A timer can fire a moment before the clock shows the deadline: an attempt it cut short is the last one.
      if (untilDeadline <= 0 || cutByDeadline?.aborted) break;
      const left = Math.min(timeoutMs, untilDeadline);
      const abortSignal = AbortSignal.timeout(left);
      cutByDeadline = untilDeadline <= timeoutMs ? abortSignal : null;
      const seen = new Set<number>();
      let unnumberedReports = 0;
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
        const numbers = result.output.reports.flatMap(({ reportNumber }) => (isReportNumber(reportNumber) ? [reportNumber] : []));
        for (const number of numbers) seen.add(number);
        unnumberedReports = Math.max(unnumberedReports, result.output.reports.length - numbers.length);
        return acceptedReports(result.output);
      };
      const cost = (kept: readonly AcceptedTerminalReport[] = []) => ({
        model: entry.model,
        seconds: (Date.now() - started) / 1_000,
        usage,
        failures,
        droppedReports: [...seen].filter((number) => !kept.some(({ reportNumber }) => reportNumber === number)),
        unnumberedReports,
      });

      try {
        const first = await readOnce();
        let { reports } = first;
        // A second look at a photo without a usable report would only use up the day's requests.
        if (reports.length === 0) return { unsure: first.hasBadAmount ? 'readings_differ' : 'no_report', ...cost() };
        for (let read = 1; read < reads; read += 1) {
          const confirmed = confirmedReports(reports, (await readOnce()).reports);
          if (!confirmed) return { unsure: 'readings_differ', ...cost() };
          reports = confirmed;
        }
        return { reports, confirmed: reads >= READINGS && unnumberedReports === 0, ...cost(reports) };
      } catch (error) {
        failures.push({ model: entry.model, reason: abortSignal.aborted ? 'timeout' : fallbackReason(error) ?? 'error' });
      }
    }
    return { unsure: 'no_answer', model: null, seconds: (Date.now() - started) / 1_000, usage, failures, droppedReports: [], unnumberedReports: 0 };
  };
}
