// Measures how the assistant's models read photos of card terminal reports
// (docs/plans/terminal-report-photos.md, slice 1):
//
//   npm run terminal-reports:test -- <folder> [--model <id>] [--limit <photos>] [--reads <n>] [--pause <seconds>]
//
// The folder has the photos and expected.json, the amounts a person read from
// them, and must be outside any git checkout: this repository is public.
// Without --model the chain runs as the bot runs it: the lite models first, with
// the bot's time for each. --limit takes photos
// spread evenly over the folder. --pause is the wait for each request made;
// raise it when the answers are "rate". It opens no database, and prints no key
// and no seller's name. For a photo that is not sure it says what each answer had and why it was refused. Exit code 1 when any amount was read wrong.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { gitCheckoutOf } from '../src/lib/telegram/paymentsBot/historyImport';
import { parseExpected, parseMeasureArgs, scorePhoto, spread, type PhotoScore } from '../src/lib/telegram/terminalReports/measure';
import { BOT_MODEL_TIMEOUT_MS } from '../src/lib/telegram/terminalReports/config';
import { createTerminalReportReader, type TerminalPhotoReading } from '../src/lib/telegram/terminalReports/read';
import { isClosed } from '../src/lib/calculations/terminalReports';
import { loadFromEnvLocal } from './telegramWebhookScript';

const MEDIA_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
/** Every key the library chooses models by, so that the run asks the same ones as the bot. */
const KEYS = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'ANTHROPIC_API_KEY'];
const VERDICTS: Record<PhotoScore['verdict'], string> = { right: 'right', unsure: 'not sure', wrong: 'WRONG', no_answer: 'no answer' };

interface Result {
  score: PhotoScore;
  reading: TerminalPhotoReading;
}

function openFolder(path: string): string {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    throw new Error(`No such folder: ${path}`);
  }
  const checkout = gitCheckoutOf(join(real, 'expected.json'), existsSync);
  if (checkout) throw new Error(`${path} is inside the git checkout ${checkout}. Move the photos out of it first: they have real amounts and names on them.`);
  return real;
}

function printSummary(model: string, results: readonly Result[]) {
  const count = (verdict: PhotoScore['verdict']) => results.filter(({ score }) => score.verdict === verdict).length;
  const sum = (value: (result: Result) => number) => results.reduce((total, result) => total + value(result), 0);
  const seconds = results.map(({ reading }) => reading.seconds).sort((a, b) => a - b);
  const reports = sum(({ reading }) => (reading.unsure ? 0 : reading.reports.length));
  const perPhoto = (total: number) => Math.round(total / results.length);
  console.log(`\n${model}: ${results.length} photos, ${reports} reports`);
  console.log(`  right ${count('right')}, not sure ${count('unsure')}, wrong ${count('wrong')}, no answer ${count('no_answer')}`);
  console.log(`  seconds per photo: middle ${seconds[Math.floor(seconds.length / 2)].toFixed(1)}, longest ${seconds.at(-1)!.toFixed(1)}`);
  console.log(`  tokens per photo: ${perPhoto(sum(({ reading }) => reading.usage.inputTokens))} in, ${perPhoto(sum(({ reading }) => reading.usage.outputTokens))} out`);
  console.log(`  times read wrong ${sum(({ score }) => score.wrongTimes)}; card sales given without cash sales ${sum(({ score }) => score.filledIn)}`);
}

async function main() {
  const args = parseMeasureArgs(process.argv.slice(2));
  const folder = openFolder(args.folder);
  const expected = parseExpected(readFileSync(join(folder, 'expected.json'), 'utf8'));
  const photos = spread(readdirSync(folder).filter((name) => MEDIA_TYPES[extname(name).toLowerCase()]).sort(), args.limit);
  if (photos.length === 0) throw new Error(`No photos in ${args.folder}`);

  loadFromEnvLocal(KEYS);
  const read = createTerminalReportReader(process.env, undefined, args.model === null ? BOT_MODEL_TIMEOUT_MS : undefined);
  if (!read) throw new Error('No model can read photos: set GEMINI_API_KEY in .env.local (Groq is not used for photos).');
  console.log(`${photos.length} photos, ${args.reads} reading(s) each, ${args.model ?? 'the whole chain'}\n`);

  const byModel = new Map<string, Result[]>();
  for (const [index, photo] of photos.entries()) {
    const image = readFileSync(join(folder, photo));
    const reading = await read(image, MEDIA_TYPES[extname(photo).toLowerCase()], { model: args.model ?? undefined, reads: args.reads });
    const score = scorePhoto(photo, reading, expected);
    const model = reading.model ?? args.model ?? 'no model';
    byModel.set(model, [...(byModel.get(model) ?? []), { score, reading }]);
    // The bot refuses a report without a closing time as an open shift, so the run shows how often one is not read.
    const numbers = reading.unsure ? '' : ` № ${reading.reports.map((report) => `${report.reportNumber}${isClosed(report) ? '' : report.kind !== 'x' && reading.unclearClosings.includes(report.reportNumber) ? ' (closing unclear)' : ' (read as open)'}`).join(', ')}`;
    const skipped = reading.model && reading.failures.length > 0 ? ` (after ${reading.failures.map(({ model: id, reason }) => `${id}: ${reason}`).join(', ')})` : '';
    console.log(`${photo}  ${VERDICTS[score.verdict]}${numbers}  ${model}  ${reading.seconds.toFixed(1)} s  ${reading.usage.inputTokens}+${reading.usage.outputTokens} tokens${skipped}`);
    for (const note of score.notes) console.log(`    ${note}`);
    if (score.verdict === 'unsure') {
      for (const { model: id, reports, paperValues, rejected } of reading.looks) {
        console.log(`    ${id} gave ${reports} report(s)${paperValues === null ? '' : `, ${paperValues} values of a printed one`}${rejected.map(({ cause, empty }) => `; ${cause}, empty: ${empty.join(', ') || 'none'}`).join('')}`);
      }
    }
    // Each answer's closings, one word for each report: a date written in another way, or a time only one of them saw.
    if (reading.unsure === 'no_close_date' || (!reading.unsure && !reading.reports.every(isClosed))) {
      console.log(`    closings as answered: ${reading.looks.map(({ closings }) => closings.join(' ')).join(' | ')}${reading.unsure ? '' : `; not clear: ${reading.unclearClosings.length}`}`);
    }
    if (reading.droppedReports.length > 0) console.log(`    seen but left out: № ${reading.droppedReports.join(', ')}`);

    if (reading.unsure === 'no_answer' && reading.failures.every(({ reason }) => reason === 'daily' || reason === 'missing')) {
      console.log(`\nStopped after ${index + 1} of ${photos.length} photos: no request is left for today, or no such model.`);
      break;
    }
    if (index < photos.length - 1) await wait(args.pause * args.reads * 1_000);
  }

  for (const [model, results] of byModel) printSummary(model, results);
  if ([...byModel.values()].flat().some(({ score }) => score.verdict === 'wrong')) process.exitCode = 1;
}

main().catch((error: unknown) => {
  let message = error instanceof Error ? error.message : 'failed';
  for (const name of KEYS) if (process.env[name]) message = message.split(process.env[name]!).join('[redacted]');
  console.error(message);
  process.exitCode = 1;
});
