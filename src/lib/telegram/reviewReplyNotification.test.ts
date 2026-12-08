import { describe, expect, it } from 'vitest';
import {
  buildReviewReplyMessage,
  escapeTelegramHtml,
  parseReviewReplyNotices,
  REVIEW_REPLY_TEXT_MAX_LENGTH,
  reviewReplyNoticeKey,
  type ReviewReplyNotice,
} from './reviewReplyNotification';

const notice: ReviewReplyNotice = {
  club: 'square',
  platform: 'Яндекс Карты',
  stars: 5,
  reviewer: 'Мохинур Алиева',
  review: 'Хороший гейм-клуб. Рекомендую!',
  reply: 'Мохинур, спасибо! Ждём снова в Pixel Gaming 🎮',
};

describe('buildReviewReplyMessage', () => {
  it('posts the header, stars, reviewer, review and reply in Telegram HTML', () => {
    expect(buildReviewReplyMessage(notice)).toBe([
      '🤖 <b>ИИ-бот Pixel Gaming ответил на отзыв в Яндекс Карты</b>',
      '🟢 ⭐⭐⭐⭐⭐ 5/5 · Мохинур Алиева',
      '',
      '<b>Отзыв:</b>',
      'Хороший гейм-клуб. Рекомендую!',
      '',
      '<b>Наш ответ:</b>',
      'Мохинур, спасибо! Ждём снова в Pixel Gaming 🎮',
    ].join('\n'));
  });

  it('colours the dot by rating: green 4-5, yellow 3, red 1-2', () => {
    const line = (stars: ReviewReplyNotice['stars']) => buildReviewReplyMessage({ ...notice, stars }).split('\n')[1];
    expect(line(4)).toBe('🟢 ⭐⭐⭐⭐ 4/5 · Мохинур Алиева');
    expect(line(3)).toBe('🟡 ⭐⭐⭐ 3/5 · Мохинур Алиева');
    expect(line(2)).toBe('🔴 ⭐⭐ 2/5 · Мохинур Алиева');
    expect(line(1)).toBe('🔴 ⭐ 1/5 · Мохинур Алиева');
  });

  it('escapes HTML in every user-written field', () => {
    const message = buildReviewReplyMessage({ ...notice, reviewer: '<i>Ali</i>', review: 'a < b & c > d', reply: '<b>ok</b>' });
    expect(message).toContain('5/5 · &lt;i&gt;Ali&lt;/i&gt;');
    expect(message).toContain('a &lt; b &amp; c &gt; d');
    expect(message).toContain('&lt;b&gt;ok&lt;/b&gt;');
    expect(message).not.toContain('<i>');
  });

  it('shows a rating-only review and leaves out a missing reviewer', () => {
    const message = buildReviewReplyMessage({ ...notice, reviewer: '  ', review: '' });
    expect(message.split('\n')[1]).toBe('🟢 ⭐⭐⭐⭐⭐ 5/5');
    expect(message).toContain('<b>Отзыв:</b>\n(без текста, только оценка)');
  });

  it('clips long text without splitting an entity and stays under Telegram\'s limit', () => {
    const message = buildReviewReplyMessage({ ...notice, review: '&'.repeat(5_000), reply: 'я'.repeat(5_000) });
    const [, review] = message.split('<b>Отзыв:</b>\n');
    const reviewText = review.split('\n')[0];
    expect(reviewText.length).toBeLessThanOrEqual(REVIEW_REPLY_TEXT_MAX_LENGTH);
    expect(reviewText).toMatch(/^(&amp;)+…$/);
    expect(message.length).toBeLessThan(4_096);
  });
});

describe('escapeTelegramHtml', () => {
  it('escapes the three characters Telegram HTML reserves', () => {
    expect(escapeTelegramHtml('<a href="x">&</a>')).toBe('&lt;a href="x"&gt;&amp;&lt;/a&gt;');
  });
});

describe('reviewReplyNoticeKey', () => {
  it('is the same for the same reply and differs when any field changes', () => {
    expect(reviewReplyNoticeKey({ ...notice, reviewer: ` ${notice.reviewer} ` })).toBe(reviewReplyNoticeKey(notice));
    expect(reviewReplyNoticeKey({ ...notice, club: 'algoritm' })).not.toBe(reviewReplyNoticeKey(notice));
    expect(reviewReplyNoticeKey({ ...notice, reply: 'другой ответ' })).not.toBe(reviewReplyNoticeKey(notice));
    expect(reviewReplyNoticeKey({ ...notice, id: 'review-2' })).not.toBe(reviewReplyNoticeKey({ ...notice, id: 'review-1' }));
  });
});

describe('parseReviewReplyNotices', () => {
  it('reads a valid array and treats a missing review as empty', () => {
    const withoutReview: Omit<ReviewReplyNotice, 'review'> = { club: notice.club, platform: notice.platform, stars: notice.stars, reviewer: notice.reviewer, reply: notice.reply };
    expect(parseReviewReplyNotices([notice, { ...withoutReview, club: 'algoritm', platform: '2ГИС', stars: 1 }])).toEqual({
      ok: true,
      notices: [notice, { ...withoutReview, club: 'algoritm', platform: '2ГИС', stars: 1, review: '' }],
    });
  });

  it('keeps a given review id', () => {
    expect(parseReviewReplyNotices([{ ...notice, id: 'abc' }])).toEqual({ ok: true, notices: [{ ...notice, id: 'abc' }] });
  });

  it('rejects a non-array or empty file', () => {
    expect(parseReviewReplyNotices({})).toEqual({ ok: false, errors: ['The file must hold a JSON array of replies'] });
    expect(parseReviewReplyNotices([])).toEqual({ ok: false, errors: ['The file has no replies'] });
  });

  it('reports every bad item with its number', () => {
    const result = parseReviewReplyNotices([
      notice,
      'text',
      { ...notice, club: 'bunker', platform: 'Instagram', stars: 6, reply: ' ' },
      { ...notice, stars: 4.5, reviewer: 3, id: 7 },
    ]);
    expect(result).toEqual({
      ok: false,
      errors: [
        'Item 2: not an object',
        'Item 3: club must be one of square, algoritm; platform must be one of Google Maps, Яндекс Карты, 2ГИС; stars must be a whole number from 1 to 5; reply must be non-empty text',
        'Item 4: stars must be a whole number from 1 to 5; reviewer must be text; id must be text',
      ],
    });
  });
});
