import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { entryReserveRequestId } from './entryReserveRequestId';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const entry = 'e2e00000-0000-4000-8000-000000000040';

describe('entryReserveRequestId', () => {
  it('gives the same entry and method the same id every time', async () => {
    const first = await entryReserveRequestId(entry, 'cash');
    expect(first).toMatch(UUID);
    expect(await entryReserveRequestId(entry, 'cash')).toBe(first);
  });

  it('gives each method and each entry an id of its own', async () => {
    const ids = await Promise.all([
      entryReserveRequestId(entry, 'cash'),
      entryReserveRequestId(entry, 'terminal'),
      entryReserveRequestId(entry, 'card'),
      entryReserveRequestId(entry, 'playstation'),
      entryReserveRequestId('e2e00000-0000-4000-8000-000000000041', 'cash'),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(UUID);
  });

  it('is the SHA-256 of the entry and method, shaped as a version 5 UUID', async () => {
    const hex = createHash('sha256').update(`entry-reserve:${entry}:terminal`).digest('hex').slice(0, 32);
    const id = (await entryReserveRequestId(entry, 'terminal')).replaceAll('-', '');
    // Only the version nibble and the variant bits differ from the digest.
    expect(id.slice(0, 12)).toBe(hex.slice(0, 12));
    expect(id.slice(13, 16)).toBe(hex.slice(13, 16));
    expect(id.slice(17)).toBe(hex.slice(17));
    expect(id[12]).toBe('5');
  });
});
