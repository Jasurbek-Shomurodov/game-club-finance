/**
 * Each value's share of their sum in whole percents that add up to exactly 100
 * (largest remainder; a tie goes to the earlier value). A value at or below 0
 * has none, and with nothing above 0 all are 0.
 */
export function wholePercents(values: readonly number[]): number[] {
  const parts = values.map((value) => Math.max(0, value));
  const total = parts.reduce((sum, part) => sum + part, 0);
  if (total === 0) return parts;
  const percents = parts.map((part) => Math.floor((part * 100) / total));
  const missing = 100 - percents.reduce((sum, percent) => sum + percent, 0);
  parts
    .map((part, index) => ({ index, remainder: (part * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
    .slice(0, missing)
    .forEach(({ index }) => { percents[index] += 1; });
  return percents;
}
