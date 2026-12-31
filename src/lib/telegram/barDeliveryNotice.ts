import type { ProductUnit } from '@/types';
import { deliveryCounts, deliveryLineTotal, deliveryTotal, type DeliveryLine } from '../calculations/barDelivery';
import { authorLine, details, lines, method, noticeDate, sum, unitSum, units, unitTotals } from './messageParts';
import { russianCount } from './russianCount';

/**
 * The notice of a bar delivery saved as one (record_stock_purchases, 258): a
 * caption with its image (`barDeliveryImage.ts`), or one text that lists every
 * product when the image cannot be sent.
 */
export interface BarDelivery {
  /** The club's business date the delivery was recorded for. */
  date: string;
  paymentMethod: string;
  /** Paid with bar money that was already collected (203), not from the till. */
  fromCollected: boolean;
  /** `unit`: what an ingredient is counted in (263); absent means pieces. */
  lines: Array<DeliveryLine & { name: string; unit?: ProductUnit }>;
}

/** Longest product name in the text list: 40 lines of it stay under Telegram's 4096 characters. */
const LISTED_NAME_LENGTH = 40;

export const deliveryPaidFrom = (delivery: Pick<BarDelivery, 'fromCollected'>) => (delivery.fromCollected ? 'Собранные деньги бара' : 'Касса бара');

export const deliveryUnits = (delivery: Pick<BarDelivery, 'lines'>) => {
  const { products } = deliveryCounts(delivery.lines);
  return details(russianCount(products, 'товар', 'товара', 'товаров'), unitTotals(delivery.lines));
};

const shortName = (name: string) => (name.length > LISTED_NAME_LENGTH ? `${name.slice(0, LISTED_NAME_LENGTH - 1)}…` : name);

/** `caption` goes under the image; `text` stands alone. Both start every line with an emoji. */
export function barDeliveryTexts(delivery: BarDelivery, by: string, comment: string | null): { caption: string; text: string } {
  const title = `📦 Закупка бара: ${sum(deliveryTotal(delivery.lines))}`;
  const facts = [
    `🧾 ${deliveryUnits(delivery)}`,
    `💵 ${details(method(delivery.paymentMethod), deliveryPaidFrom(delivery))}`,
    `📅 ${noticeDate(delivery.date)}`,
    `👤 ${authorLine(by, comment)}`,
  ];
  const listed = delivery.lines.map((line) => (
    `🔹 ${shortName(line.name)}: ${units(line.quantity, line.unit)} × ${unitSum(line.unitCost)} = ${sum(deliveryLineTotal(line))}`
  ));
  return { caption: lines(title, ...facts), text: lines(title, ...listed, ...facts) };
}
