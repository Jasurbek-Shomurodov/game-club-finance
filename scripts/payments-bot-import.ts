// Reads the payments in Telegram Desktop's JSON exports of the payment groups
// (docs/runbooks/payments-bot.md), and saves them when told to:
//
//   npm run payments-bot:import -- <result.json> [more files] [--closings <file>] [--start-hour <0-23>]
//   npm run payments-bot:import -- <result.json> [more files] --apply
//
// The first form only reads the files: it opens no connection and knows no
// address or key. The second one reads NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY from the environment, or from .env.local, and saves
// through payments_bot_import (241). Neither prints a name, a phone or a card,
// and a file inside a git checkout is refused.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { CLOSE_REACH_DAYS, paymentCalendar, shiftPaymentDate, type PaymentDayCloses } from '../src/lib/calculations/paymentDays';
import { readGroupExport, readHistory, type GroupExport, type HistoryReading } from '../src/lib/telegram/paymentsBot/historyExport';
import { describeDays, describeHistory, gitCheckoutOf, importHistory, parseClosings, parseHistoryImportArgs } from '../src/lib/telegram/paymentsBot/historyImport';
import { serverTodayIso } from '../src/lib/utils';
import { loadFromEnvLocal } from './telegramWebhookScript';

function readPrivateFile(path: string): string {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    throw new Error(`No such file: ${path}`);
  }
  const checkout = gitCheckoutOf(real, existsSync);
  if (checkout) throw new Error(`${path} is inside the git checkout ${checkout}. Move the export out of it first: it has customers' names in it.`);
  return readFileSync(real, 'utf8');
}

interface ReadFile {
  path: string;
  group: GroupExport;
  reading: HistoryReading;
}

async function save(files: readonly ReadFile[]) {
  loadFromEnvLocal(['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  // Only here, so that reading a file cannot reach a database.
  const { createServiceClient } = await import('../src/lib/supabase/service');
  const { fetchPaymentDayCloses, fetchPaymentGroupSource } = await import('../src/lib/repositories/onlinePayments');
  const { fetchClubBusinessDayStartHour } = await import('../src/lib/repositories/clubs');
  const db = createServiceClient();
  console.log(`Database: ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host}`);
  for (const { group: { chatId, title }, reading } of files) {
    const link = await fetchPaymentGroupSource(db, chatId);
    if (!link) {
      console.log(`Group "${title}" (${chatId}): not linked to a club, or its service has not been seen yet. Write /start in the group first. Nothing saved.`);
      process.exitCode = 1;
      continue;
    }
    const payments = reading.senders.find(({ senderId }) => senderId === link.serviceId)?.payments ?? [];
    const others = reading.senders.filter(({ senderId }) => senderId !== link.serviceId).reduce((sum, sender) => sum + sender.payments.length, 0);
    console.log(`Group "${title}" (${chatId}): club ${link.clubId}, source ${link.source} (sender ${link.serviceId})`);
    if (others > 0) console.log(`  ${others} payments of other senders are left out`);
    if (payments.length === 0) { console.log('  No payments of this source.'); continue; }
    const startHour = await fetchClubBusinessDayStartHour(db, link.clubId);
    const dates = payments.map(({ paid_at: at }) => serverTodayIso(new Date(at), startHour)).sort();
    const closes = await fetchPaymentDayCloses(db, link.clubId, shiftPaymentDate(dates[0], -CLOSE_REACH_DAYS - 1), shiftPaymentDate(dates.at(-1)!, CLOSE_REACH_DAYS + 1));
    for (const line of describeDays(payments, paymentCalendar(startHour, closes, new Date()))) console.log(line);
    const { saved, alreadySaved, conflicting } = await importHistory(db, chatId, link.serviceId, payments);
    console.log(`  Saved ${saved} new payments; ${alreadySaved} were there already${conflicting > 0 ? `; ${conflicting} are there with other facts or for another club and stay as they are` : ''}.`);
  }
}

async function main() {
  const args = parseHistoryImportArgs(process.argv.slice(2));
  const files = args.files.map((path): ReadFile => {
    const group = readGroupExport(readPrivateFile(path));
    return { path, group, reading: readHistory(group.messages) };
  });
  if (args.apply) return save(files);

  const closings = args.closings === null ? null : parseClosings(readPrivateFile(args.closings));
  const closes: PaymentDayCloses = closings ?? { counts: [], saves: [] };
  const startHour = closings?.startHour ?? args.startHour;
  console.log(`Dry run: nothing is saved. Days start at ${String(startHour).padStart(2, '0')}:00${closings ? ' and end where the club closed them' : ' (no --closings file)'}.`);
  for (const { path, group, reading } of files) {
    console.log(`\n${path}`);
    for (const line of describeHistory(group, reading, closes, startHour)) console.log(line);
  }
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const message = String(text ?? 'failed');
  console.error(key ? message.split(key).join('[redacted]') : message);
  process.exitCode = 1;
});
