import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { entryCollectIds, entryCollectRequestId } from './entryCollectRequestId';
import { entryReserveRequestId } from './entryReserveRequestId';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const entry = 'e2e00000-0000-4000-8000-000000000040';

describe('entryCollectRequestId', () => {
  it('gives the same entry and method the same id every time', async () => {
    const first = await entryCollectRequestId(entry, 'cash');
    expect(first).toMatch(UUID);
    expect(await entryCollectRequestId(entry, 'cash')).toBe(first);
  });

  it('gives each method and each entry an id of its own', async () => {
    const ids = await Promise.all([
      entryCollectRequestId(entry, 'cash'),
      entryCollectRequestId(entry, 'terminal'),
      entryCollectRequestId(entry, 'card'),
      entryCollectRequestId(entry, 'playstation'),
      entryCollectRequestId('e2e00000-0000-4000-8000-000000000041', 'cash'),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never matches the entry\'s reserve deposit id', async () => {
    for (const method of ['cash', 'terminal', 'card', 'playstation'] as const) {
      expect(await entryCollectRequestId(entry, method)).not.toBe(await entryReserveRequestId(entry, method));
    }
  });

  it('is the SHA-256 of the entry and method under its own namespace, shaped as a version 5 UUID', async () => {
    const hex = createHash('sha256').update(`entry-collect:${entry}:card`).digest('hex').slice(0, 32);
    const id = (await entryCollectRequestId(entry, 'card')).replaceAll('-', '');
    expect(id.slice(0, 12)).toBe(hex.slice(0, 12));
    expect(id.slice(13, 16)).toBe(hex.slice(13, 16));
    expect(id.slice(17)).toBe(hex.slice(17));
    expect(id[12]).toBe('5');
  });

  it('gives the remainder of a part its own id, named by the part, distinct from the first collect\'s', async () => {
    const hex = createHash('sha256').update(`entry-collect:${entry}:cash:1200000`).digest('hex').slice(0, 32);
    const remainder = await entryCollectRequestId(entry, 'cash', 1_200_000);
    expect(remainder).toMatch(UUID);
    expect(remainder.replaceAll('-', '').slice(0, 12)).toBe(hex.slice(0, 12));
    expect(remainder).not.toBe(await entryCollectRequestId(entry, 'cash'));
    expect(remainder).not.toBe(await entryCollectRequestId(entry, 'cash', 1_300_000));
    expect(await entryCollectIds(entry, 'cash', 1_200_000)).toEqual({ base: await entryCollectRequestId(entry, 'cash'), remainder });
  });
});
