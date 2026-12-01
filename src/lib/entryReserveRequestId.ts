import type { OwnerWithdrawalPaymentMethod } from '@/types';

/**
 * A request id derived from a name: SHA-256 of `name`, its first 16 bytes
 * shaped as a name-based UUID (version 5 bits, RFC 4122 variant). The same
 * name always gives the same id.
 */
export async function nameBasedRequestId(name: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The reserve deposit id for one method of one Daily club entry, moved with
 * one tap from its Reports sheet (until 1 December 2026, when the sheet's
 * one-tap action became Collect). The same entry and method always give the
 * same id, so a repeat tap (another session, a reload, a lost reply) is the
 * same deposit: the database records it once (`created = false` on a repeat),
 * the club's Telegram group hears it once, and a different amount or day under
 * the same id is refused as already used. Stored deposits are still asked
 * about by this id (196), so its output must never change.
 *
 * `nameBasedRequestId` of `entry-reserve:<entryId>:<method>`.
 */
export function entryReserveRequestId(entryId: string, method: OwnerWithdrawalPaymentMethod): Promise<string> {
  return nameBasedRequestId(`entry-reserve:${entryId}:${method}`);
}
