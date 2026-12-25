import { formatNumber } from '../formatters';

/** A Russian count with its noun: "1 платёж", "3 платежа", "11 платежей". */
export function russianCount(count: number, one: string, few: string, many: string): string {
  const tens = count % 100;
  const ones = count % 10;
  const word = tens >= 11 && tens <= 14 ? many : ones === 1 ? one : ones >= 2 && ones <= 4 ? few : many;
  return `${formatNumber(count)} ${word}`;
}
