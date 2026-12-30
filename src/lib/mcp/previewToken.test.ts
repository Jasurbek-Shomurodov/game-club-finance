import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPreview, signPreview, type PreviewedPurchase } from './previewToken';

const purchase: PreviewedPurchase = {
  userId: 'user-1', clientId: 'claude', clubId: 'club-1', date: '2026-12-29', paidFrom: 'till',
  lines: [{ productId: 'cola', quantity: 24, unitCost: 8500 }, { productId: 'fanta', quantity: 10, unitCost: 7000.5 }],
};
const [cola, fanta] = purchase.lines;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T09:00:00Z') });
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('the saveId of a preview', () => {
  it('gives the same request id for exactly the purchase it was made for, a new one for each preview', () => {
    const saveId = signPreview(purchase);
    const read = readPreview(saveId, structuredClone(purchase));
    expect(read).toEqual({ requestId: saveId.split('.')[0] });
    expect(readPreview(saveId, purchase)).toEqual(read);
    expect(signPreview(purchase).split('.')[0]).not.toBe(saveId.split('.')[0]);
  });

  it('is broken by any one thing that differs', () => {
    const saveId = signPreview(purchase);
    const others: Record<string, Partial<PreviewedPurchase>> = {
      user: { userId: 'user-2' },
      app: { clientId: 'chatgpt' },
      club: { clubId: 'club-2' },
      date: { date: '2026-12-28' },
      source: { paidFrom: 'collected' },
      product: { lines: [{ ...cola, productId: 'light' }, fanta] },
      quantity: { lines: [{ ...cola, quantity: 25 }, fanta] },
      cost: { lines: [cola, { ...fanta, unitCost: 7000.49 }] },
      order: { lines: [fanta, cola] },
      fewer: { lines: [cola] },
      more: { lines: [cola, fanta, fanta] },
      none: { lines: [] },
    };
    for (const [what, other] of Object.entries(others)) expect(readPreview(saveId, { ...purchase, ...other }), what).toBe('other');
  });

  it('is good for one hour', () => {
    const saveId = signPreview(purchase);
    vi.setSystemTime(new Date('2026-12-29T09:59:59Z'));
    expect(readPreview(saveId, purchase)).toHaveProperty('requestId');
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
    expect(readPreview(saveId, purchase)).toBe('expired');
    // Another purchase is not told that it is only late.
    expect(readPreview(saveId, { ...purchase, date: '2026-12-28' })).toBe('other');
  });

  it('cannot be forged, prolonged or given another request id', () => {
    const [requestId, expiry, signature] = signPreview(purchase).split('.');
    const [other, , otherSignature] = signPreview(purchase).split('.');
    const swapped = signature.replace(/^./, (first) => (first === 'A' ? 'B' : 'A'));
    for (const forged of [
      `${requestId}.${Number(expiry) + 3600}.${signature}`, `${other}.${expiry}.${signature}`, `${requestId}.${expiry}.${otherSignature}`, `${requestId}.${expiry}.${swapped}`,
      '', requestId, crypto.randomUUID(), `${requestId}.${expiry}`, `${requestId}.${expiry}.`, `${requestId}..${signature}`, `${requestId}.${expiry}.${signature}A`, `${requestId}.${expiry}.${signature.slice(1)}`,
      ` ${requestId}.${expiry}.${signature}`, `${requestId}.${expiry}.${signature}\n`, `${requestId.toUpperCase()}x.${expiry}.${signature}`, `${requestId}.0${expiry}.${signature}`, `${requestId}.${expiry}.${signature}.x`,
      `${requestId}.${expiry}.${'é'.repeat(43)}`,
    ]) expect(readPreview(forged, purchase), JSON.stringify(forged)).toBe('other');
  });

  it("is another server key's to neither make nor read, and nobody's without one", () => {
    const saveId = signPreview(purchase);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'another-key');
    expect(readPreview(saveId, purchase)).toBe('other');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    expect(readPreview(saveId, purchase)).toBe('other');
    expect(() => signPreview(purchase)).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });
});
