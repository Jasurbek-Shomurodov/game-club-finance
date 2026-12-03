/**
 * Turns off the phone keyboard's autocorrect, auto-capitalisation, spellcheck
 * underlines and the browser's saved-entry suggestions. Every typed field in
 * the app spreads these first (`Input`, `Textarea`, `SearchInput`, `Stepper`
 * do it for you), so a field that needs one back, such as the sign-in email
 * with `autoComplete="email"`, passes it after the spread.
 *
 * Lint enforces it: a raw `<input>` or `<textarea>` without
 * `{...textEntryProps}` fails `npm run lint` (eslint.config.mjs).
 */
export const textEntryProps = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const;
