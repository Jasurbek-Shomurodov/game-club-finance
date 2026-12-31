/** One product of a bar delivery: how many units, and what one of them cost. */
export interface DeliveryLine {
  productId: string;
  quantity: number;
  unitCost: number;
}

/** Fractional unit costs multiply into float noise; money is kept to a hundredth of a sum. */
const toHundredths = (value: number) => Math.round(value * 100) / 100;

export const deliveryLineTotal = (line: Pick<DeliveryLine, 'quantity' | 'unitCost'>): number => toHundredths(line.quantity * line.unitCost);

/** What a delivery costs in all. */
export const deliveryTotal = (lines: readonly Pick<DeliveryLine, 'quantity' | 'unitCost'>[]): number => (
  toHundredths(lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0))
);

/** How many different products and how many units a delivery holds: a product on two lines is one product. */
export function deliveryCounts(lines: readonly Pick<DeliveryLine, 'productId' | 'quantity'>[]): { products: number; units: number } {
  return {
    products: new Set(lines.map((line) => line.productId)).size,
    units: lines.reduce((sum, line) => sum + line.quantity, 0),
  };
}

/** Part of the average cost a unit cost may differ by before it looks like a misread price. */
const UNUSUAL_COST_PART = 0.3;

/** Whether a unit cost is more than 30% away from the product's average cost. A product with no average yet has nothing to differ from. */
export function isUnusualUnitCost(unitCost: number, averageCost: number): boolean {
  return averageCost > 0 && Math.abs(unitCost - averageCost) > averageCost * UNUSUAL_COST_PART;
}

/**
 * Whether the same product, quantity and cost is among the purchases already
 * recorded. `measured` products (g, ml) are compared by what the line cost in
 * whole UZS: a hundredth of a sum a gram is much money over a sack.
 */
export function isRecordedLine(line: DeliveryLine, recorded: readonly DeliveryLine[], measured = false): boolean {
  const cost = (one: DeliveryLine) => (measured ? Math.round(one.quantity * one.unitCost) : toHundredths(one.unitCost));
  return recorded.some((other) => other.productId === line.productId && other.quantity === line.quantity && cost(other) === cost(line));
}
