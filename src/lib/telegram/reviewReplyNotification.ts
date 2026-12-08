// A notice to a club's Telegram group that the AI bot answered a map review
// (Google Maps, Yandex Maps, 2GIS), the same message Zar Kebab's bot posts.
// Sent by `npm run reviews:notify` (scripts/review-reply-notify.ts). Pure, so
// the format and the input rules are tested.

import { createHash } from 'node:crypto';
import type { TelegramReportTargetKey } from './clubChat';

export const REVIEW_REPLY_CLUBS = ['square', 'algoritm'] as const;
export type ReviewReplyClub = (typeof REVIEW_REPLY_CLUBS)[number];

/** Square's group is the PIXEL target, Algoritm's the MAIN one (TELEGRAM_<KEY>_CHAT_ID). */
export const REVIEW_REPLY_CLUB_TARGET: Readonly<Record<ReviewReplyClub, TelegramReportTargetKey>> = {
  square: 'pixel',
  algoritm: 'main',
};

export const REVIEW_REPLY_PLATFORMS = ['Google Maps', 'Яндекс Карты', '2ГИС'] as const;
export type ReviewReplyPlatform = (typeof REVIEW_REPLY_PLATFORMS)[number];

export interface ReviewReplyNotice {
  club: ReviewReplyClub;
  platform: ReviewReplyPlatform;
  stars: 1 | 2 | 3 | 4 | 5;
  reviewer: string;
  review: string;
  reply: string;
  /** The platform's review id or the review date, when known: tells apart two same-looking reviews (same name, no text, same reply). */
  id?: string;
}

/** Each of the review and the reply, escaped, is cut to this many characters, so the message stays under Telegram's 4 096. */
export const REVIEW_REPLY_TEXT_MAX_LENGTH = 1_800;

export function escapeTelegramHtml(value: string): string {
  return value.replace(/[&<>]/g, (char) => (char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;'));
}

/** `value` escaped, cut at a whole character (never inside an entity) to at most `maxLength` characters, with "…" when cut. */
function escapeAndClip(value: string, maxLength = REVIEW_REPLY_TEXT_MAX_LENGTH): string {
  const escaped = escapeTelegramHtml(value);
  if (escaped.length <= maxLength) return escaped;
  let result = '';
  for (const char of Array.from(value)) {
    const piece = escapeTelegramHtml(char);
    if (result.length + piece.length > maxLength - 1) break;
    result += piece;
  }
  return `${result}…`;
}

/** The message, in Telegram HTML; user text is escaped and clipped before it is marked up. */
export function buildReviewReplyMessage(notice: ReviewReplyNotice): string {
  // Telegram text has no colours, so emoji carry them: a traffic-light dot and gold stars.
  const dot = notice.stars >= 4 ? '🟢' : notice.stars === 3 ? '🟡' : '🔴';
  const reviewer = notice.reviewer.trim();
  const review = notice.review.trim();
  return [
    `🤖 <b>ИИ-бот Pixel Gaming ответил на отзыв в ${escapeTelegramHtml(notice.platform)}</b>`,
    `${dot} ${'⭐'.repeat(notice.stars)} ${notice.stars}/5${reviewer ? ` · ${escapeAndClip(reviewer, 200)}` : ''}`,
    '',
    '<b>Отзыв:</b>',
    review ? escapeAndClip(review) : '(без текста, только оценка)',
    '',
    '<b>Наш ответ:</b>',
    escapeAndClip(notice.reply.trim()),
  ].join('\n');
}

/** Identifies a notice, so a file sent twice does not post it twice. */
export function reviewReplyNoticeKey(notice: ReviewReplyNotice): string {
  const fields = [notice.club, notice.platform, String(notice.stars), notice.reviewer.trim(), notice.review.trim(), notice.reply.trim(), notice.id?.trim() ?? ''];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 32);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the input file's JSON: an array of notices. Every problem is reported, with its item number (from 1). */
export function parseReviewReplyNotices(input: unknown): { ok: true; notices: ReviewReplyNotice[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(input)) return { ok: false, errors: ['The file must hold a JSON array of replies'] };
  if (input.length === 0) return { ok: false, errors: ['The file has no replies'] };
  const errors: string[] = [];
  const notices: ReviewReplyNotice[] = [];
  input.forEach((item, index) => {
    const at = `Item ${index + 1}`;
    if (!isRecord(item)) {
      errors.push(`${at}: not an object`);
      return;
    }
    const problems: string[] = [];
    if (!REVIEW_REPLY_CLUBS.includes(item.club as ReviewReplyClub)) problems.push(`club must be one of ${REVIEW_REPLY_CLUBS.join(', ')}`);
    if (!REVIEW_REPLY_PLATFORMS.includes(item.platform as ReviewReplyPlatform)) problems.push(`platform must be one of ${REVIEW_REPLY_PLATFORMS.join(', ')}`);
    if (!Number.isInteger(item.stars) || (item.stars as number) < 1 || (item.stars as number) > 5) problems.push('stars must be a whole number from 1 to 5');
    if (typeof item.reviewer !== 'string') problems.push('reviewer must be text');
    if (item.review !== undefined && item.review !== null && typeof item.review !== 'string') problems.push('review must be text');
    if (typeof item.reply !== 'string' || !item.reply.trim()) problems.push('reply must be non-empty text');
    if (item.id !== undefined && item.id !== null && typeof item.id !== 'string') problems.push('id must be text');
    if (problems.length) {
      errors.push(`${at}: ${problems.join('; ')}`);
      return;
    }
    notices.push({
      club: item.club as ReviewReplyClub,
      platform: item.platform as ReviewReplyPlatform,
      stars: item.stars as ReviewReplyNotice['stars'],
      reviewer: item.reviewer as string,
      review: (item.review as string | null | undefined) ?? '',
      reply: item.reply as string,
      ...(typeof item.id === 'string' && item.id.trim() ? { id: item.id } : {}),
    });
  });
  return errors.length ? { ok: false, errors } : { ok: true, notices };
}
