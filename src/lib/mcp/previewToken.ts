import 'server-only';

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DeliveryLine } from '@/lib/calculations/barDelivery';
import type { PurchasePaidFrom } from '@/lib/calculations/purchaseMoneySource';

/**
 * The `saveId` of a previewed bar purchase: `<request id>.<expiry>.<signature>`.
 * The signature covers who asks, through which app, and everything the preview
 * showed that would be saved, so nothing else can be saved with it. The comment
 * is not covered: the preview does not have one.
 */

const VALID_SECONDS = 60 * 60;
const FORM = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([1-9]\d{9,11})\.([\w-]{43})$/;

export interface PreviewedPurchase {
  userId: string;
  /** The OAuth client the agent's token was issued to. */
  clientId: string;
  clubId: string;
  date: string;
  paidFrom: PurchasePaidFrom;
  /** In the order given. */
  lines: readonly DeliveryLine[];
}

/** Derived from the service role key like the gateway secret, under its own label; '' without the key, which signs nothing. */
function signingKey(): Buffer | '' {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createHmac('sha256', key).update('game-club-agent-purchase-preview').digest() : '';
}

function signature(key: Buffer, requestId: string, expiry: string, { userId, clientId, clubId, date, paidFrom, lines }: PreviewedPurchase): string {
  // JSON, so no two different purchases can be written the same way.
  const covered = JSON.stringify([requestId, expiry, userId, clientId, clubId, date, paidFrom, lines.map(({ productId, quantity, unitCost }) => [productId, quantity, unitCost])]);
  return createHmac('sha256', key).update(covered).digest('base64url');
}

/** A new `saveId` for exactly this purchase, good for one hour. */
export function signPreview(purchase: PreviewedPurchase): string {
  const key = signingKey();
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  const requestId = randomUUID();
  const expiry = String(Math.floor(Date.now() / 1000) + VALID_SECONDS);
  return [requestId, expiry, signature(key, requestId, expiry, purchase)].join('.');
}

/**
 * The request id inside a `saveId`, the same on every try. `other`: this server
 * did not give it for exactly this purchase; `expired`: it did, over an hour ago.
 */
export function readPreview(saveId: string, purchase: PreviewedPurchase): { requestId: string } | 'other' | 'expired' {
  const key = signingKey();
  const [, requestId, expiry, given] = FORM.exec(saveId) ?? [];
  if (!key || !given) return 'other';
  // Both are 43 characters: FORM's and base64url's of 32 bytes.
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(signature(key, requestId, expiry, purchase)))) return 'other';
  return Date.now() / 1000 < Number(expiry) ? { requestId } : 'expired';
}
