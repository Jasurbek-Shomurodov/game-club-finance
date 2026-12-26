import { describe, expect, it } from 'vitest';
import { isQrMissing, isQrShownAsCounted, qrField, qrFieldAmount, qrRefusalOf, type QrFieldInput } from './qrField';

const START = '2026-12-27';
const auto = { total: 1_500.4, qr: { kind: 'auto' as const } };
const manual = { total: 0, qr: { kind: 'manual' as const } };
const field = (input: Partial<QrFieldInput> = {}) => qrField({ date: START, startsOn: START, entry: null, day: null, isUnread: false, refusal: null, hasTyped: false, ...input });

describe('the QR field of a day without an entry', () => {
  it('is there from the start date on, and is not known until the first answer', () => {
    expect([null, undefined, '2026-12-28'].map((startsOn) => field({ startsOn }).status)).toEqual(['off', 'off', 'off']);
    expect(field().status).toBe('checking');
    expect(field({ day: auto })).toEqual({ status: 'preview', amount: 1_500 });
    expect(field({ day: manual }).status).toBe('typed');
  });

  it('follows the server over what the page knew when it was opened', () => {
    expect(field({ startsOn: null, day: auto }).status).toBe('preview');
    expect(field({ day: { total: 9, qr: null } }).status).toBe('off');
  });

  it('a failed read never opens it for typing, and never shows an amount', () => {
    expect(field({ isUnread: true }).status).toBe('unknown');
    expect(field({ isUnread: true, day: auto }).status).toBe('unknown');
    expect(field({ isUnread: true, startsOn: null }).status).toBe('off');
    // It was open for typing already, by an answer: a refresh that failed does not close it over what was typed.
    expect(field({ isUnread: true, day: manual }).status).toBe('typed');
  });

  it('follows the database\'s answer to a save', () => {
    // Its own answer is from before the group was linked, so its total says nothing.
    expect(field({ day: manual, refusal: 'automatic' }).status).toBe('unknown');
    expect(field({ day: auto, refusal: 'automatic' }).status).toBe('preview');
    expect(field({ day: manual, isUnread: true, refusal: 'automatic' }).status).toBe('unknown');
    expect(field({ refusal: 'automatic' }).status).toBe('unknown');
    // A save that did not wait for the first answer.
    expect(field({ refusal: 'required' }).status).toBe('typed');
    expect(field({ day: auto, refusal: 'required' }).status).toBe('typed');
    expect(field({ isUnread: true, refusal: 'required' }).status).toBe('typed');
    expect(field({ day: manual, refusal: 'off' }).status).toBe('off');
  });
});

describe('an amount that was typed and not saved yet', () => {
  it('stays when a later answer says that the app counts the day, or that it has no field, until Save', () => {
    const answers = [{ day: auto }, { day: { total: 9, qr: null } }, { day: { total: 9 } }, { day: manual }, { day: auto, isUnread: true }, { startsOn: null }];
    for (const answer of answers) expect(field({ ...answer, hasTyped: true }).status, JSON.stringify(answer)).toBe('typed');
    // The database refused it: the page names it and clears it, and the field follows the database.
    expect(field({ day: auto, refusal: 'automatic', hasTyped: true }).status).toBe('preview');
    expect(field({ day: auto, refusal: 'off', hasTyped: true }).status).toBe('off');
    // Cleared by the person: the day's own state again.
    expect(field({ day: auto }).status).toBe('preview');
  });

  it('never opens a saved day that the app counted', () => {
    expect(field({ entry: { qr_kind: 'auto', qr_income: 5 }, hasTyped: true }).status).toBe('counted');
  });
});

describe('the QR field of a saved day', () => {
  it('is what the entry stored, whatever the club is now', () => {
    const saved = (qr_kind: 'auto' | 'manual' | null, qr_income: number | null) => field({ entry: { qr_kind, qr_income }, day: qr_kind === 'auto' ? manual : auto, refusal: 'required' });
    expect(saved(null, null).status).toBe('off');
    expect(saved('manual', 0).status).toBe('typed');
    expect(saved('auto', 0)).toEqual({ status: 'counted', amount: 0 });
    expect(saved('auto', null).status).toBe('uncounted');
  });
});

it('adds its amount to the total only when it is known', () => {
  expect(qrFieldAmount({ status: 'typed' }, null)).toBeNull();
  expect(qrFieldAmount({ status: 'typed' }, 0)).toBe(0);
  expect(qrFieldAmount({ status: 'preview', amount: 5 }, 9)).toBe(5);
  expect(qrFieldAmount({ status: 'counted', amount: 0 }, 9)).toBe(0);
  for (const status of ['off', 'checking', 'unknown', 'uncounted'] as const) expect(qrFieldAmount({ status }, 9)).toBeNull();
});

it('says that the total is without it while it is not known, and never when there is none or it is typed', () => {
  const missing = (['off', 'checking', 'unknown', 'typed', 'uncounted'] as const).map((status) => isQrMissing({ status }));
  expect(missing).toEqual([false, true, true, false, true]);
  expect(isQrMissing({ status: 'preview', amount: 0 }) || isQrMissing({ status: 'counted', amount: 0 })).toBe(false);
});

it('tells the database that the field was shown wherever the page showed it as the app\'s, also while its amount is not known', () => {
  expect((['off', 'typed', 'checking', 'unknown', 'uncounted'] as const).map((status) => isQrShownAsCounted({ status }))).toEqual([false, false, true, true, true]);
  expect(isQrShownAsCounted({ status: 'preview', amount: 0 })).toBe(true);
  // After the refusal the field is there, whatever the page could read, so the next save is never refused for it again.
  for (const answer of [{ day: auto }, { day: manual }, { isUnread: true }, { startsOn: null }, {}]) expect(isQrShownAsCounted(field({ ...answer, refusal: 'outdated' })), JSON.stringify(answer)).toBe(true);
});

it('reads the refusal from the database\'s hint alone', () => {
  expect(['qr_income_automatic', 'qr_page_outdated', 'qr_income_required', 'qr_income_off', 'day_collected', null].map((hint) => qrRefusalOf({ hint }))).toEqual(['automatic', 'outdated', 'required', 'off', null, null]);
  expect(qrRefusalOf(null)).toBeNull();
});
