import { foldWord, KEPT_WORDS } from './words';

/** The most a flag keeps of a message (payment_message_flags.shape, migration 238). */
export const SHAPE_MAX_LENGTH = 1_000;

/**
 * How a message is built, without anything it says about a person: every
 * digit is "#" and every letter "x", except in whole currency and status words.
 * Punctuation, symbols and emoji stay; anything else is an "x" too. This is
 * the only form in which a message is ever stored or printed.
 */
export function messageShape(text: string): string {
  const masked = text
    .normalize('NFC')
    .replace(/[\p{Cf}\p{Cs}\uFE0E\uFE0F]/gu, '')
    .replace(/\r\n|[\r\u0085\u2028\u2029]/g, '\n')
    // "so'm" is one word in spite of its apostrophe.
    .replace(/so['‘’ʻʼ`´]m(?![\p{L}\p{M}\p{N}])|[\p{L}\p{M}\p{N}]+|[^\n]/giu, (part) => {
      if (KEPT_WORDS.has(foldWord(part))) return part;
      return Array.from(part, (char) => {
        if (/\p{N}/u.test(char)) return '#';
        if (/\p{Zs}|\t/u.test(char)) return ' ';
        // Letters in circles and squares are symbols too, and letters all the same.
        return /[\p{P}\p{S}]/u.test(char) && !/\p{Alphabetic}/u.test(char) ? char : 'x';
      }).join('');
    });
  // By code point, so an emoji is never cut in half.
  return Array.from(masked).slice(0, SHAPE_MAX_LENGTH).join('');
}
