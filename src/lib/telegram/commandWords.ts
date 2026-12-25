/** Longest text kept of what follows a command: more than any club and source need. */
const MAX_WORDS_LENGTH = 64;

/** A command as it was meant: without invisible characters, every run of spaces, line breaks or control characters one plain space. */
export function plainCommand(text: string): string {
  return text.replace(/[\p{Cf}\p{Cs}\uFE0E\uFE0F]/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
}

/** What follows a command, never cut inside a character. A cut one ends in "…", so that its beginning is not taken for the whole. */
export function commandWords(rest: string | undefined): string {
  const letters = Array.from((rest ?? '').trim());
  return letters.length > MAX_WORDS_LENGTH ? `${letters.slice(0, MAX_WORDS_LENGTH).join('').trim()} …` : letters.join('');
}
