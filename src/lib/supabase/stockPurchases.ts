import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingDatabaseFunction } from './errors';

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
