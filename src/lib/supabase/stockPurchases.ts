import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeliveryLine } from '@/lib/calculations/barDelivery';
import { isMissingDatabaseFunction } from './errors';

export interface RecordStockPurchasesInput {
  /** One for the whole delivery, reused when its answer was lost: it is recorded once. */
  requestId: string;
  clubId: string;
  date: string;
  /** 1 to 40, in the order the ids come back. */
  lines: readonly DeliveryLine[];
  paymentMethod: string;
  comment: string | null;
  paidFromCollected: boolean;
}

/**
 * Records a delivery, all of it or nothing (migration 258): each line through
 * `record_stock_purchase` with its own checks. The MCP server's one write, and
 * the only one the database lets an outside agent's token make.
 */
export async function recordStockPurchases(supabase: SupabaseClient, input: RecordStockPurchasesInput) {
  return supabase.rpc('record_stock_purchases', {
    p_request_id: input.requestId,
    p_club_id: input.clubId,
    p_date: input.date,
    p_items: input.lines.map((line) => ({ product_id: line.productId, quantity: line.quantity, cost_price: line.unitCost })),
    p_payment_method: input.paymentMethod,
    p_comment: input.comment,
    p_paid_from_collected: input.paidFromCollected,
  });
}

export interface RecordStockPurchaseInput {
  /** Reused across retries of one submit, so a lost response records the purchase once. */
  requestId: string;
  clubId: string;
  date: string;
  productId: string;
  quantity: number;
  costPrice: number;
  salePrice: number | null;
  paymentMethod: string;
  comment: string | null;
  /** Paid in cash from collected bar money instead of the bar till (migration 203). */
  paidFromCollected?: boolean;
}

/**
 * Records a purchase atomically. A purchase paid from collected bar money uses
 * the migration 203 overload, which has no fallback: recording it the older way
 * would take it from the bar till instead, so a database without 203 returns
 * its error. Every other purchase calls the 119 overload with the request id,
 * and databases before 119 the signature without it.
 */
export async function recordStockPurchase(supabase: SupabaseClient, input: RecordStockPurchaseInput) {
  const params = {
    p_club_id: input.clubId,
    p_date: input.date,
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_cost_price: input.costPrice,
    p_sale_price: input.salePrice,
    p_payment_method: input.paymentMethod,
    p_comment: input.comment,
  };
  if (input.paidFromCollected) {
    return supabase.rpc('record_stock_purchase', { p_request_id: input.requestId, ...params, p_paid_from_collected: true });
  }
  const result = await supabase.rpc('record_stock_purchase', { p_request_id: input.requestId, ...params });
  return isMissingDatabaseFunction(result.error, 'record_stock_purchase')
    ? supabase.rpc('record_stock_purchase', params)
    : result;
}
