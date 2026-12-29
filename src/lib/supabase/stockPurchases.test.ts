import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { recordStockPurchase, recordStockPurchases } from './stockPurchases';

const input = {
  requestId: 'request', clubId: 'club', date: '2026-11-02', productId: 'cola', quantity: 3,
  costPrice: 2108.42, salePrice: null, paymentMethod: 'cash', comment: null,
};
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient;

describe('recordStockPurchase', () => {
  it('sends the request id once when the database has migration 119', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'request', error: null });
    await expect(recordStockPurchase(client(rpc), input)).resolves.toMatchObject({ data: 'request', error: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_request_id: 'request', p_club_id: 'club', p_cost_price: 2108.42 });
  });

  it('falls back to the older signature when the overload is missing', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.record_stock_purchase' } })
      .mockResolvedValueOnce({ data: 'generated', error: null });
    await expect(recordStockPurchase(client(rpc), input)).resolves.toMatchObject({ data: 'generated' });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1]).not.toHaveProperty('p_request_id');
  });

  it('calls the request-id overload without the new argument for a purchase paid the usual way', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'request', error: null });
    await recordStockPurchase(client(rpc), { ...input, paidFromCollected: false });
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('p_paid_from_collected');
  });

  it('sends paid from collected bar money through the 203 overload', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'request', error: null });
    await recordStockPurchase(client(rpc), { ...input, paidFromCollected: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_request_id: 'request', p_paid_from_collected: true, p_payment_method: 'cash' });
  });

  it('never records a purchase paid from collected money from the bar till on a database without 203', async () => {
    const error = { code: 'PGRST202', message: 'Could not find the function public.record_stock_purchase' };
    const rpc = vi.fn().mockResolvedValue({ data: null, error });
    await expect(recordStockPurchase(client(rpc), { ...input, paidFromCollected: true })).resolves.toMatchObject({ error });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('does not retry a real rejection through the older signature', async () => {
    const error = { code: '55000', message: 'Cannot add a purchase on or before a saved stock closing.' };
    const rpc = vi.fn().mockResolvedValue({ data: null, error });
    await expect(recordStockPurchase(client(rpc), input)).resolves.toMatchObject({ error });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('recordStockPurchases', () => {
  it('sends the whole delivery to the one RPC, once, with no fallback', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    await recordStockPurchases(client(rpc), {
      requestId: 'request', clubId: 'club', date: '2026-12-29', paymentMethod: 'cash', comment: 'Поставка', paidFromCollected: true,
      lines: [{ productId: 'cola', quantity: 24, unitCost: 8500.5 }, { productId: 'fanta', quantity: 1, unitCost: 7000 }],
    });
    expect(rpc.mock.calls).toEqual([['record_stock_purchases', {
      p_request_id: 'request', p_club_id: 'club', p_date: '2026-12-29', p_payment_method: 'cash', p_comment: 'Поставка', p_paid_from_collected: true,
      p_items: [{ product_id: 'cola', quantity: 24, cost_price: 8500.5 }, { product_id: 'fanta', quantity: 1, cost_price: 7000 }],
    }]]);
  });
});
