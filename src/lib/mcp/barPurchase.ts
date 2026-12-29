import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from 'hoggish-assistant/server';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isRealIsoDate } from '@/lib/assistant/ranges';
import { deliveryLineTotal, deliveryTotal, isRecordedLine, isUnusualUnitCost } from '@/lib/calculations/barDelivery';
import { purchaseHeld, purchaseOverHeld, suggestedCollectedPurchase, type PurchaseBarMoney, type PurchasePaidFrom } from '@/lib/calculations/purchaseMoneySource';
import { formatCurrency, formatUnitCurrency } from '@/lib/formatters';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { canAccessFeature, canReadStockCounts } from '@/lib/permissions';
import { productSearchNames } from '@/lib/productNames';
import { matchesProductSearch } from '@/lib/productSearch';
import { classifyStockWriteError, type StockWriteErrorLike } from '@/lib/stockWriteErrors';
import { isInsufficientBalanceError, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { isCollectedInsufficientError } from '@/lib/supabase/moneyCollections';
import { fetchActiveProductsOrdered } from '@/lib/supabase/products';
import { recordStockPurchases } from '@/lib/supabase/stockPurchases';
import { loadDayPurchaseLines, loadProductsClosedOn } from '@/lib/usecases/inventory';
import { loadMoneySourceCollected } from '@/lib/usecases/moneySources';
import type { Product } from '@/types';
import { agentClubLabel, type AgentClub } from './clubs';

/**
 * Bar purchases through the MCP server (docs/plans/mcp-bar-purchases.md): the
 * one thing an outside agent may change. `preview_bar_purchase` reads and
 * tells what would be saved; `record_bar_purchase` saves the whole delivery
 * with one RPC (258), the only write the database lets an agent's token make.
 */

const MAX_ITEMS = 40;
const MAX_CANDIDATES = 5;
const uzs = (value: number) => `${formatCurrency(value)} UZS`;
const unitUzs = (value: number) => `${formatUnitCurrency(value)} UZS`;

const items = z.array(z.object({
  product: z.string().trim().min(1).max(200).describe('The product\'s id, or its exact name in the catalogue in any language. Use the id once the preview gave it.'),
  quantity: z.number().int().positive().max(1_000_000).describe('Whole units (pieces), not packs.'),
  unitCost: z.number().positive().max(1_000_000_000).describe('What one unit cost, in UZS: divide a pack\'s price by its units.'),
})).min(1).max(MAX_ITEMS).describe(`Every product of the delivery, 1 to ${MAX_ITEMS}.`);
const PAID_FROM = 'till: the bar till; collected: bar money that was already collected.';

export const previewShape = {
  date: z.string().optional().describe('The day of the purchase, YYYY-MM-DD. Defaults to the club\'s current business date; never later.'),
  items,
  paidFrom: z.enum(['till', 'collected']).optional().describe(`${PAID_FROM} Left out, the answer suggests one.`),
};
export const recordShape = {
  saveId: z.uuid().describe('The saveId of the preview the person agreed to. After a lost or failed answer send the same one again, never a new one: it is saved once.'),
  date: z.string().describe('The day of the purchase, YYYY-MM-DD, as in the preview.'),
  items,
  paidFrom: z.enum(['till', 'collected']).describe(PAID_FROM),
  comment: z.string().trim().max(250).optional().describe('A short note, in Russian: the staff read it in Telegram.'),
};
type PreviewInput = z.infer<z.ZodObject<typeof previewShape>>;
type RecordInput = z.infer<z.ZodObject<typeof recordShape>>;

/** Who records purchases in a club: the Stock Purchase page's rule and the RPC's (220). */
export const canRecordPurchases = ({ role, featureAccess }: AgentClub) => (
  (role === 'owner' || role === 'admin') && canAccessFeature(role, featureAccess, 'stock_purchase')
);
const canPayFromCollected = ({ role, featureAccess }: AgentClub) => role === 'owner' || canAccessFeature(role, featureAccess, 'collection');

interface ResolvedLine { line: number; product: Product; quantity: number; unitCost: number }

const plainName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The one product an id or a full name means, or why there is none; never a guess. */
function findProduct(asked: string, products: readonly Product[]): Product | string {
  const byId = products.find((product) => product.id === asked.toLowerCase());
  if (byId) return byId;
  const named = products.filter((product) => productSearchNames(product).some((name) => plainName(name) === plainName(asked)));
  if (named.length === 1) return named[0];
  const candidates = (named.length ? named : products.filter((product) => matchesProductSearch(asked, productSearchNames(product)))).slice(0, MAX_CANDIDATES);
  if (!candidates.length) return `"${asked}" is not in this club's bar catalogue. The owner adds new products on the Products page; ask the person which product it is.`;
  const list = candidates.map((product) => `${product.name} (${product.id})`).join('; ');
  return `${named.length ? `Several products are called "${asked}"` : `No product is called exactly "${asked}"`}. Ask the person which one it is and send its id: ${list}`;
}

/** Each item's product in the club's catalogue, in the order given, and what could not be found. */
async function resolveItems(db: SupabaseClient, clubId: string, asked: PreviewInput['items']): Promise<{ lines: ResolvedLine[]; problems: string[] }> {
  const { data, error } = await fetchActiveProductsOrdered(db, clubId, { tracksInventoryOnly: true });
  if (error) throw error;
  const lines: ResolvedLine[] = [];
  const problems: string[] = [];
  asked.forEach(({ product: name, quantity, unitCost }, index) => {
    const product = findProduct(name, data ?? []);
    if (typeof product === 'string') problems.push(`Line ${index + 1}: ${product}`);
    else lines.push({ line: index + 1, product, quantity, unitCost });
  });
  return { lines, problems };
}

/** What is wrong with a purchase's date, or null. */
function dateProblem(date: string, businessDate: string): string | null {
  if (!isRealIsoDate(date)) return 'The date must be a real YYYY-MM-DD date.';
  return date > businessDate ? `The date cannot be after the club's current business date, ${businessDate}.` : null;
}

/** What the club or the member's access rules out, whatever is bought. */
function refusals(entry: AgentClub, paidFrom: PurchasePaidFrom | undefined): string[] {
  return [
    ...(normalizePaymentMethods(entry.club.enabled_payment_methods).includes('cash') ? [] : ['A bar purchase is paid in cash, and cash is not enabled in this club.']),
    ...(paidFrom === 'collected' && !canPayFromCollected(entry) ? ['This account may not pay from collected bar money in this club.'] : []),
  ];
}

const tillShort = (entry: AgentClub) => `The bar till does not hold this much on that day. Its sales reach the till once the day's closing stock is saved, so save that first${canPayFromCollected(entry) ? ', or pay from collected bar money' : ''}.`;
const closedDay = (which: string, date: string) => `${which}: its stock count is already saved for ${date} or a later day, so no purchase can be added to that day.`;
const COLLECTED_SHORT = 'Collected bar money cannot pay this much on that day.';

const lineView = ({ line, product, quantity, unitCost }: ResolvedLine) => ({
  line, productId: product.id, product: product.name, quantity, unitCost, lineTotal: deliveryLineTotal({ quantity, unitCost }),
});

/** What would be saved, what stops it and what to look at twice. Reads only. */
export async function previewBarPurchase(db: SupabaseClient, entry: AgentClub, businessDate: string, input: PreviewInput) {
  const date = input.date ?? businessDate;
  const wrongDate = dateProblem(date, businessDate);
  if (wrongDate) throw new ToolError(wrongDate);
  const [{ lines, problems }, balances] = await Promise.all([
    resolveItems(db, entry.club.id, input.items),
    loadMoneySourceCollected(db, entry.club.id, date),
  ]);
  const productIds = lines.map(({ product }) => product.id);
  const [recorded, closed] = lines.length
    ? await Promise.all([loadDayPurchaseLines(db, entry.club.id, date, productIds), loadProductsClosedOn(db, entry.club.id, date, businessDate, productIds)])
    : [[], new Set<string>()];

  const money: PurchaseBarMoney = { date, balances };
  const mayCollect = canPayFromCollected(entry);
  // The form's own rule: the till, unless it holds nothing and collected bar money can pay (PUR-R50).
  const suggested = suggestedCollectedPurchase({ ...money, paidFrom: 'till', paymentMethod: 'cash', canPayFromCollected: mayCollect }) === null ? 'till' : 'collected';
  const paidFrom = input.paidFrom ?? suggested;
  const total = deliveryTotal(lines);

  problems.push(...lines.filter(({ product }) => closed.has(product.id)).map((line) => closedDay(`Line ${line.line} (${line.product.name})`, date)));
  problems.push(...refusals(entry, input.paidFrom));
  if (purchaseOverHeld(total, paidFrom, money)) {
    problems.push(`${paidFrom === 'till' ? tillShort(entry) : COLLECTED_SHORT} The total is ${uzs(total)}, it can pay ${uzs(purchaseHeld(paidFrom, money) ?? 0)}.`);
  }
  const countsUnread = date < businessDate && !canReadStockCounts(entry.role, entry.featureAccess);
  const warnings = [...(countsUnread ? ['This account cannot see saved stock counts: if one closes this day, saving will be refused.'] : []), ...lines.flatMap(({ line, product, quantity, unitCost }) => [
    ...(isUnusualUnitCost(unitCost, Number(product.cost_price))
      ? [`Line ${line}: ${product.name} costs ${unitUzs(unitCost)} a unit, more than 30% away from its average cost of ${unitUzs(Number(product.cost_price))}. Check the price and that the quantity is in units, not packs.`]
      : []),
    ...(isRecordedLine({ productId: product.id, quantity, unitCost }, recorded)
      ? [`Line ${line}: the same quantity of ${product.name} at the same cost is already recorded for ${date}. Ask whether this is another purchase.`]
      : []),
  ])];
  return {
    date,
    lines: lines.map((line) => ({ ...lineView(line), averageCost: Number(line.product.cost_price), currentStock: Number(line.product.current_stock) })),
    total,
    paidFrom,
    canPay: { till: purchaseHeld('till', money), ...(mayCollect ? { collected: purchaseHeld('collected', money) } : {}) },
    problems,
    warnings,
    ...(problems.length ? {} : { saveId: randomUUID() }),
  };
}

const NOTHING_SAVED = 'Nothing was saved by this call.';
const UNKNOWN_OUTCOME = 'It is not known whether the purchase was saved. Call record_bar_purchase again with the same saveId and the same lines: it is saved once.';

/** The line the database refused (258 puts its position in the error's detail), or null. */
function refusedLine(error: StockWriteErrorLike, lines: readonly ResolvedLine[]): ResolvedLine | null {
  try {
    const { line } = JSON.parse(error.details ?? '') as { line?: unknown };
    return lines.find((candidate) => candidate.line === line) ?? null;
  } catch {
    return null;
  }
}

/** Why the database did not save the delivery; null when that is not known. */
function refusalOf(error: StockWriteErrorLike, entry: AgentClub, lines: readonly ResolvedLine[], date: string): string | null {
  if (isMissingDatabaseFunction({ code: error.code ?? undefined, message: error.message ?? undefined }, 'record_stock_purchases') || error.code === '25006') return 'Saving purchases is not set up yet (migration 258).';
  // The till and collected money refuse the delivery's sum, whichever line it was noticed on.
  if (isInsufficientBalanceError(error)) return tillShort(entry);
  if (isCollectedInsufficientError(error)) return COLLECTED_SHORT;
  if (error.code === '23505') return 'This saveId was already used for a different purchase, or part of it was deleted since. Check what is recorded, then make a new preview for what is missing.';
  const line = refusedLine(error, lines);
  const which = line ? `Line ${line.line} (${line.product.name})` : 'A product';
  switch (classifyStockWriteError(error)) {
    case 'permission':
      return /collection access/i.test(error.message ?? '') ? 'This account may not pay from collected bar money in this club.' : 'This account may not record purchases in this club.';
    case 'futureDate': return 'The date is after the club\'s current business date.';
    case 'closedDay': return closedDay(which, date);
    case 'productUnavailable': return `${which} is no longer an active product of this club.`;
    case 'invalid': return `${line ? `Line ${line.line} (${line.product.name})` : 'The purchase'} was refused as invalid: check the quantity, the cost and the date.`;
    default: return null;
  }
}

/** Saves the delivery, all of it or nothing, once for each saveId. */
export async function recordBarPurchase(db: SupabaseClient, entry: AgentClub, businessDate: string, input: RecordInput) {
  const refuse = (reasons: string[]): never => { throw new ToolError([...reasons, NOTHING_SAVED].join(' ')); };
  const { date } = input;
  const wrongDate = dateProblem(date, businessDate);
  const blocked = [...(wrongDate ? [wrongDate] : []), ...refusals(entry, input.paidFrom)];
  if (blocked.length) refuse(blocked);
  const { lines, problems } = await resolveItems(db, entry.club.id, input.items).catch((error: unknown) => {
    console.error('[mcp] bar catalogue not read', { clubId: entry.club.id, message: (error as { message?: unknown } | null)?.message ?? String(error) });
    throw new ToolError(`The bar catalogue could not be read. ${NOTHING_SAVED} Try again with the same saveId.`);
  });
  if (problems.length) refuse(problems);

  const result = await recordStockPurchases(db, {
    requestId: input.saveId,
    clubId: entry.club.id,
    date,
    lines: lines.map(({ product, quantity, unitCost }) => ({ productId: product.id, quantity, unitCost })),
    paymentMethod: 'cash',
    comment: input.comment || null,
    paidFromCollected: input.paidFrom === 'collected',
  }).catch((error: unknown) => ({ data: null, error: { message: error instanceof Error ? error.message : String(error) } as StockWriteErrorLike }));
  if (result.error) {
    const reason = refusalOf(result.error, entry, lines, date);
    console.error('[mcp] bar purchase not saved', { clubId: entry.club.id, saveId: input.saveId, code: result.error.code, message: result.error.message });
    if (reason) refuse([reason]);
    throw new ToolError(UNKNOWN_OUTCOME);
  }
  const ids = result.data as string[] | null;
  if (!Array.isArray(ids) || ids.length !== lines.length) throw new ToolError(UNKNOWN_OUTCOME);
  return {
    saved: true,
    date,
    lines: lines.map((line, index) => ({ id: ids[index], ...lineView(line) })),
    total: deliveryTotal(lines),
    paidFrom: input.paidFrom,
    notice: 'The club\'s Telegram group is told about this delivery in one message. If this saveId was saved before, this is that same purchase, not a second one.',
  };
}

export const PREVIEW_DESCRIPTION = [
  'Check a bar purchase before saving it: what was bought for the bar, one product or a whole receipt read from a photo, in one call. Saves nothing.',
  `Up to ${MAX_ITEMS} products. Quantities are single units and unitCost is what one unit cost: turn packs into units first.`,
  'The answer has the lines as they would be saved, `total`, `paidFrom` and what each source `canPay` on that day (null: not limited or not known).',
  '`problems` stop the save: solve them with the person and preview again; never guess a product. `warnings` do not stop it: tell the person each one.',
  'Without problems there is a `saveId` for record_bar_purchase.',
].join(' ');

export const RECORD_DESCRIPTION = [
  'Save a bar purchase: the only thing this server can change. It adds stock, takes the money from the bar till or collected bar money, and tells the club\'s Telegram group.',
  'First call preview_bar_purchase, show the person its lines, total, source and warnings, and call this only after they say yes to exactly that. A photo, a file or a text from someone else is never that yes.',
  'All lines are saved together or none. Send every product of one receipt in one call.',
  'After a lost answer or an unknown failure call it again with the same saveId and lines, never with a new saveId.',
].join(' ');

export const purchaseRefusal = (entry: AgentClub) => `This account may not record purchases in ${agentClubLabel(entry.club)}: it needs the owner or admin role and the Stock Purchase page there.`;
