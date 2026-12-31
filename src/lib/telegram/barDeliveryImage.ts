import { deliveryLineTotal, deliveryTotal } from '../calculations/barDelivery';
import { formatDateOnly } from '../formatters';
import { fitLine, textWidth } from '../yandexMaps/priceCardImage';
import { deliveryPaidFrom, deliveryUnits, type BarDelivery } from './barDeliveryNotice';
import {
  BORDER, card, CONTENT_Y, escapeXml, GLYPH_BAG, INK, money, moneyText, MUTED, ORANGE, PAGE_WIDTH, PAGE_X, renderReportPng, reportHeader, svgDocument, TEXT, WIDTH,
} from './dailyFinanceReportImage';
import { method, unitSum, units } from './messageParts';

/** A bar delivery as one image in the daily report's style: every product on a row of its own, then the total. */
export interface BarDeliveryImageInput extends BarDelivery {
  /** The branch as the staff group knows it; null when it could not be read. */
  clubLabel: string | null;
}

const ROW_HEIGHT = 58;
const FACTS_HEIGHT = 116;
const LEFT = PAGE_X + 28;
const RIGHT = WIDTH - PAGE_X - 28;
const NAME_X = LEFT + 56;
const PRICE_X = RIGHT - 330;
const NAME_SIZE = 28;
const PRICE_SIZE = 24;
const NAME_GAP = 28;

function factsCard(delivery: BarDelivery, y: number): string {
  const facts = [
    { label: 'КУПЛЕНО', value: deliveryUnits(delivery) },
    { label: 'ОПЛАЧЕНО ИЗ', value: deliveryPaidFrom(delivery) },
    { label: 'СПОСОБ ОПЛАТЫ', value: method(delivery.paymentMethod) },
  ];
  const width = (PAGE_WIDTH - 56) / facts.length;
  return `${card(PAGE_X, y, PAGE_WIDTH, FACTS_HEIGHT)}
    ${facts.map((fact, index) => `<text x="${LEFT + index * width}" y="${y + 46}" font-size="18" font-weight="800" fill="${MUTED}">${escapeXml(fact.label)}</text>
    <text x="${LEFT + index * width}" y="${y + 86}" font-size="28" font-weight="700" fill="${INK}">${escapeXml(fact.value)}</text>`).join('\n    ')}`;
}

export function buildBarDeliverySvg(input: BarDeliveryImageInput): string {
  const listY = CONTENT_Y + FACTS_HEIGHT + 24;
  const rowsY = listY + 68;
  const totalY = rowsY + input.lines.length * ROW_HEIGHT;
  const listHeight = totalY + 84 - listY;
  const rows = input.lines.map((line, index) => {
    const y = rowsY + index * ROW_HEIGHT;
    const price = `${units(line.quantity, line.unit)} × ${unitSum(line.unitCost)}`;
    // The name ends before its row's price; the clip holds for letters the width table does not know.
    const nameRoom = Math.floor(PRICE_X - textWidth(price, PRICE_SIZE) - NAME_GAP - NAME_X);
    return `<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${BORDER}" stroke-width="2"/>
    <clipPath id="name${index}"><rect x="${NAME_X}" y="${y}" width="${nameRoom}" height="${ROW_HEIGHT}"/></clipPath>
    <text x="${LEFT}" y="${y + 39}" font-size="22" fill="${MUTED}">${index + 1}</text>
    <text x="${NAME_X}" y="${y + 39}" font-size="${NAME_SIZE}" fill="${INK}" clip-path="url(#name${index})">${escapeXml(fitLine(line.name, NAME_SIZE, NAME_SIZE, nameRoom).text)}</text>
    <text x="${PRICE_X}" y="${y + 39}" text-anchor="end" font-size="${PRICE_SIZE}" fill="${TEXT}">${escapeXml(price)}</text>
    <text x="${RIGHT}" y="${y + 39}" text-anchor="end" font-size="28" font-weight="700" fill="${INK}">${escapeXml(money(deliveryLineTotal(line)))}</text>`;
  }).join('\n    ');
  const heading = (x: number, text: string, anchor: 'start' | 'end') => (
    `<text x="${x}" y="${listY + 44}" text-anchor="${anchor}" font-size="18" font-weight="800" fill="${MUTED}">${text}</text>`
  );

  return svgDocument(listY + listHeight + 40, `${reportHeader('ЗАКУПКА БАРА', [input.clubLabel, formatDateOnly(input.date, 'ru')].filter(Boolean).join(' · '), GLYPH_BAG)}

    ${factsCard(input, CONTENT_Y)}

    ${card(PAGE_X, listY, PAGE_WIDTH, listHeight)}
    ${heading(NAME_X, 'ТОВАР', 'start')}
    ${heading(PRICE_X, 'КОЛИЧЕСТВО × ЦЕНА', 'end')}
    ${heading(RIGHT, 'СУММА', 'end')}
    ${rows}
    <line x1="${LEFT}" y1="${totalY}" x2="${RIGHT}" y2="${totalY}" stroke="${ORANGE}" stroke-width="3"/>
    <text x="${LEFT}" y="${totalY + 54}" font-size="30" font-weight="800" fill="${INK}">ИТОГО</text>
    ${moneyText(RIGHT, totalY + 56, deliveryTotal(input.lines), 40, ORANGE, 'end')}`);
}

export const renderBarDeliveryPng = (input: BarDeliveryImageInput): Promise<Buffer> => renderReportPng(buildBarDeliverySvg(input));
