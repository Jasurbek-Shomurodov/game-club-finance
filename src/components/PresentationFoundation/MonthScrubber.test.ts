import { describe, expect, it } from 'vitest';
import { clampYearMonth, scrubberIndex, scrubberKeyMonth, scrubberMonthAt, scrubberMonths, scrubberPosition, scrubberTrack, shiftYearMonth } from './MonthScrubber';

describe('shiftYearMonth', () => {
  it('moves across year boundaries both ways', () => {
    expect(shiftYearMonth('2026-11', 2)).toBe('2027-01');
    expect(shiftYearMonth('2026-02', -3)).toBe('2025-11');
    expect(shiftYearMonth('2026-06', 0)).toBe('2026-06');
    expect(shiftYearMonth('2026-11', -11)).toBe('2025-12');
  });
});

describe('clampYearMonth', () => {
  it('holds a month inside the range', () => {
    expect(clampYearMonth('2027-02', '2025-01', '2026-11')).toBe('2026-11');
    expect(clampYearMonth('2024-05', '2025-01', '2026-11')).toBe('2025-01');
    expect(clampYearMonth('2026-03', undefined, '2026-11')).toBe('2026-03');
  });
});

describe('scrubberMonths', () => {
  it('lists the twelve months ending at max, oldest first', () => {
    const months = scrubberMonths('2026-11', '2026-11', 12);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2025-12');
    expect(months[11]).toBe('2026-11');
  });

  it('keeps the recent window while the chosen month is inside it', () => {
    expect(scrubberMonths('2026-03', '2026-11', 12)[11]).toBe('2026-11');
  });

  it('starts the window at an older chosen month', () => {
    const months = scrubberMonths('2024-04', '2026-11', 6);
    expect(months).toEqual(['2024-04', '2024-05', '2024-06', '2024-07', '2024-08', '2024-09']);
  });

  it('leaves out months before min, so the track can be shorter', () => {
    expect(scrubberMonths('2026-10', '2026-11', 12, '2026-08')).toEqual(['2026-08', '2026-09', '2026-10', '2026-11']);
  });

  it('treats a chosen month past max as max', () => {
    expect(scrubberMonths('2027-05', '2026-11', 3)).toEqual(['2026-09', '2026-10', '2026-11']);
  });

  it('always shows at least one month', () => {
    expect(scrubberMonths('2026-11', '2026-11', 0)).toEqual(['2026-11']);
  });

  it('is empty when min is after max, so nothing can be picked', () => {
    expect(scrubberMonths('2026-11', '2026-11', 12, '2027-01')).toEqual([]);
  });
});

describe('scrubberTrack', () => {
  it('keeps the months frozen at the start of a drag while the chosen month moves', () => {
    // An older chosen month starts the window; picking a later month would move it.
    const atPress = scrubberMonths('2024-04', '2026-11', 6);
    expect(scrubberMonths('2024-07', '2026-11', 6)[0]).toBe('2024-07');
    const during = scrubberTrack(atPress, '2024-07', '2026-11', 6);
    expect(during).toBe(atPress);
    // Each pointer move is read against the same track, so the same point names the same month.
    expect(scrubberMonthAt(during, 0.6)).toBe('2024-07');
    expect(scrubberMonthAt(scrubberTrack(atPress, '2024-08', '2026-11', 6), 0.6)).toBe('2024-07');
  });

  it('follows the chosen month again once the pointer lets go', () => {
    expect(scrubberTrack(null, '2024-07', '2026-11', 6)[0]).toBe('2024-07');
    expect(scrubberTrack([], '2026-11', '2026-11', 3)).toEqual(['2026-09', '2026-10', '2026-11']);
  });
});

describe('scrubberMonthAt', () => {
  it('names the month under a point and nothing on an empty track', () => {
    expect(scrubberMonthAt(['2026-09', '2026-10', '2026-11'], 0.5)).toBe('2026-10');
    expect(scrubberMonthAt(['2026-09', '2026-10', '2026-11'], 1)).toBe('2026-11');
    expect(scrubberMonthAt([], 0.5)).toBeNull();
  });
});

describe('scrubberIndex', () => {
  it('maps a point on the track to a month and clamps at the ends', () => {
    expect(scrubberIndex(0, 12)).toBe(0);
    expect(scrubberIndex(0.5, 12)).toBe(6);
    expect(scrubberIndex(0.999, 12)).toBe(11);
    expect(scrubberIndex(1, 12)).toBe(11);
    expect(scrubberIndex(-0.3, 12)).toBe(0);
    expect(scrubberIndex(1.4, 12)).toBe(11);
    expect(scrubberIndex(0.5, 0)).toBe(0);
  });
});

describe('scrubberPosition', () => {
  const months = ['2026-09', '2026-10', '2026-11'];
  it('finds the month on the track or the nearest end', () => {
    expect(scrubberPosition(months, '2026-10')).toBe(1);
    expect(scrubberPosition(months, '2026-01')).toBe(0);
    expect(scrubberPosition(months, '2027-01')).toBe(2);
    expect(scrubberPosition([], '2026-10')).toBe(0);
  });
});

describe('scrubberKeyMonth', () => {
  it('steps one calendar month with the arrows and stays inside min and max', () => {
    expect(scrubberKeyMonth('ArrowLeft', '2026-06', '2026-11', undefined)).toBe('2026-05');
    expect(scrubberKeyMonth('ArrowDown', '2026-01', '2026-11', undefined)).toBe('2025-12');
    expect(scrubberKeyMonth('ArrowRight', '2026-06', '2026-11', undefined)).toBe('2026-07');
    expect(scrubberKeyMonth('ArrowUp', '2026-11', '2026-11', undefined)).toBe('2026-11');
    expect(scrubberKeyMonth('ArrowLeft', '2026-08', '2026-11', '2026-08')).toBe('2026-08');
  });

  it('keeps stepping back when the chosen month is older than the track', () => {
    expect(scrubberKeyMonth('ArrowLeft', '2024-04', '2026-11', undefined, '2024-04')).toBe('2024-03');
  });

  it('jumps to min (or the first month on the track) with Home and to max with End', () => {
    expect(scrubberKeyMonth('Home', '2026-06', '2026-11', '2025-01', '2025-12')).toBe('2025-01');
    expect(scrubberKeyMonth('Home', '2026-06', '2026-11', undefined, '2025-12')).toBe('2025-12');
    expect(scrubberKeyMonth('End', '2024-02', '2026-11', undefined)).toBe('2026-11');
  });

  it('reads an out-of-range value as the nearest end, and ignores other keys', () => {
    expect(scrubberKeyMonth('ArrowLeft', '2027-04', '2026-11', undefined)).toBe('2026-10');
    expect(scrubberKeyMonth('Enter', '2026-06', '2026-11', undefined)).toBeNull();
  });
});
