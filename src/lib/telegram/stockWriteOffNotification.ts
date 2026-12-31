import type { ProductUnit } from '@/types';
import { WRITE_OFF_KIND_LABELS } from './dailyFinanceReport';
import { authorLine, details, lines, noticeDate, sum, units } from './messageParts';

export interface StockWriteOffNoticeInput {
  /** YYYY-MM-DD: the stock-count day the write-off belongs to. */
  date: string;
  productName: string;
  /** The write-off as saved now; quantity 0 means it was removed. */
  kind: 'shortage' | 'expired' | 'correction' | null;
  quantity: number;
  /** What the quantity is counted in; absent means pieces (263). */
  unit?: ProductUnit;
  /** quantity × the count's saved cost price; a write-off's comes off bar profit. */
  cost: number;
  note: string;
  by: string;
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);

/** A bar write-off was recorded, changed or removed on Closing Stock. */
export function buildStockWriteOffNotice(input: StockWriteOffNoticeInput): string {
  if (input.quantity <= 0 || !input.kind) {
    return lines(
      `↩️ Списание или корректировка бара отменены: ${input.productName}`,
      details(noticeDate(input.date), 'остаток пересчитан'),
      input.by,
    );
  }
  if (input.kind === 'correction') {
    return lines(
      `➕ Корректировка остатка бара: +${units(input.quantity, input.unit)}`,
      details(input.productName, 'больше ожидаемого', noticeDate(input.date)),
      `По себестоимости ${sum(input.cost)}; прибыль бара не меняется`,
      authorLine(input.by, input.note.trim() || null),
    );
  }
  return lines(
    `🗑 Списание бара: ${sum(input.cost)}`,
    details(input.productName, capitalize(WRITE_OFF_KIND_LABELS[input.kind]), units(input.quantity, input.unit), noticeDate(input.date)),
    'Себестоимость списана с прибыли бара',
    authorLine(input.by, input.note.trim() || null),
  );
}
