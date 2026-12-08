// Posts "the AI bot answered a review" notices to each club's Telegram group
// (Square → the PIXEL group, Algoritm → the MAIN group, the groups the daily
// report goes to), one message per reply:
//
//   npm run reviews:notify -- <file.json>                  print the messages, send nothing
//   npm run reviews:notify -- <file.json> --confirm-send   send them
//
// The file is a JSON array of
//   { "club": "square" | "algoritm", "platform": "Google Maps" | "Яндекс Карты" | "2ГИС",
//     "stars": 1-5, "reviewer": "...", "review": "...", "reply": "...", "id": "optional review id or date" }
// and is sent in its order. Every sent reply is recorded in
// artifacts/reviews/sent-notices.json, so running the same file again never
// posts a reply twice. Reads only .env.local (the bot token and group ids),
// never the database; nothing secret is printed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TELEGRAM_REPORT_TARGET_ENV } from '../src/lib/telegram/clubChat';
import {
  buildReviewReplyMessage,
  parseReviewReplyNotices,
  REVIEW_REPLY_CLUB_TARGET,
  reviewReplyNoticeKey,
  type ReviewReplyClub,
} from '../src/lib/telegram/reviewReplyNotification';
import { sendTelegramMessage, TelegramSendError } from '../src/lib/telegram/sendDailyFinanceReport';

const USAGE = 'Usage: npm run reviews:notify -- <file.json> [--confirm-send]';
const SENT_PATH = resolve(process.cwd(), 'artifacts', 'reviews', 'sent-notices.json');
const SECRET_NAMES = /KEY|SECRET|TOKEN|PASSWORD/i;

function loadLocalEnvironment() {
  const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8');
  for (const line of contents.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    process.env[trimmed.slice(0, separator)] = trimmed.slice(separator + 1).replace(/^['"]|['"]$/g, '');
  }
}

/** An error's message with every secret environment value blanked out. */
function safeMessage(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const [name, value] of Object.entries(process.env)) {
    if (value && value.length >= 8 && SECRET_NAMES.test(name)) message = message.split(value).join('[redacted]');
  }
  return message;
}

function clubChatId(club: ReviewReplyClub): string | null {
  const target = TELEGRAM_REPORT_TARGET_ENV.find(({ key }) => key === REVIEW_REPLY_CLUB_TARGET[club]);
  return (target && process.env[target.chatEnvName]?.trim()) || null;
}

type SentLog = Record<string, {
  club: string;
  platform: string;
  reviewer: string;
  messageId: number | null;
  sentAt: string;
  /** 'unknown': the request timed out or the connection broke, so Telegram may have posted it. Never sent again automatically. */
  outcome?: 'sent' | 'unknown';
}>;

function readSentLog(): SentLog {
  if (!existsSync(SENT_PATH)) return {};
  return JSON.parse(readFileSync(SENT_PATH, 'utf8')) as SentLog;
}

async function main() {
  const argv = process.argv.slice(2);
  const files = argv.filter((arg) => !arg.startsWith('--'));
  const flags = argv.filter((arg) => arg.startsWith('--'));
  if (files.length !== 1 || flags.some((flag) => flag !== '--confirm-send')) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const confirmSend = flags.includes('--confirm-send');

  const parsed = parseReviewReplyNotices(JSON.parse(readFileSync(resolve(process.cwd(), files[0]), 'utf8')));
  if (!parsed.ok) {
    for (const error of parsed.errors) console.error(error);
    process.exitCode = 1;
    return;
  }

  loadLocalEnvironment();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (confirmSend && !botToken) throw new Error('TELEGRAM_BOT_TOKEN is not set in .env.local');
  for (const club of new Set(parsed.notices.map((notice) => notice.club))) {
    if (!clubChatId(club)) throw new Error(`No Telegram group is configured for ${club} (${REVIEW_REPLY_CLUB_TARGET[club].toUpperCase()} target): nothing sent`);
  }

  mkdirSync(resolve(SENT_PATH, '..'), { recursive: true });
  const sentLog = readSentLog();
  let sent = 0;
  let skipped = 0;
  for (const [index, notice] of parsed.notices.entries()) {
    const key = reviewReplyNoticeKey(notice);
    const text = buildReviewReplyMessage(notice);
    const label = `${index + 1}/${parsed.notices.length} ${notice.club} · ${notice.platform} · ${notice.stars}★ · ${notice.reviewer}`;
    if (sentLog[key]) {
      console.log(`${label}: already sent ${sentLog[key].sentAt}, skipped`);
      skipped += 1;
      continue;
    }
    if (!confirmSend) {
      console.log(`${label}\n${text}\n`);
      continue;
    }
    let messageId: number | null;
    try {
      const result = await sendTelegramMessage({ botToken: botToken!, chatId: clubChatId(notice.club)!, text, parseMode: 'HTML', maxAttempts: 3, timeoutMs: 10_000 });
      messageId = result.result.message_id ?? null;
    } catch (error) {
      // Stop at the first failure: the rest keep their order for the next run.
      if (error instanceof TelegramSendError && error.requiresManualReview) {
        sentLog[key] = { club: notice.club, platform: notice.platform, reviewer: notice.reviewer, messageId: null, sentAt: new Date().toISOString(), outcome: 'unknown' };
        writeFileSync(SENT_PATH, `${JSON.stringify(sentLog, null, 2)}\n`);
        console.error(`${label}: Telegram may or may not have posted it (${safeMessage(error)}). Check the group; it is marked sent so a rerun does not post it twice. To post it again, delete its entry from ${SENT_PATH}`);
      } else {
        console.error(`${label}: Telegram send failed, nothing posted: ${safeMessage(error)}`);
      }
      process.exitCode = 1;
      break;
    }
    sentLog[key] = { club: notice.club, platform: notice.platform, reviewer: notice.reviewer, messageId, sentAt: new Date().toISOString(), outcome: 'sent' };
    writeFileSync(SENT_PATH, `${JSON.stringify(sentLog, null, 2)}\n`);
    console.log(`${label}: sent (message ${messageId ?? 'unknown'})`);
    sent += 1;
  }
  console.log(confirmSend
    ? `Sent ${sent}, already sent before ${skipped}, of ${parsed.notices.length}`
    : `Dry run: nothing sent. Add --confirm-send to send ${parsed.notices.length - skipped} message(s)`);
}

main().catch((error) => {
  console.error(safeMessage(error));
  process.exitCode = 1;
});
