'use client';

import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatMonthShort, formatYearMonth } from '@/lib/formatters';
import { cn, nextYearMonth, previousYearMonth } from '@/lib/utils';

/** A YYYY-MM month moved by `count` months (negative goes back). */
export function shiftYearMonth(month: string, count: number): string {
  let result = month;
  for (let step = 0; step < Math.abs(count); step += 1) result = count > 0 ? nextYearMonth(result) : previousYearMonth(result);
  return result;
}

/** `month` held inside `[min, max]`; YYYY-MM strings compare in calendar order. */
export function clampYearMonth(month: string, min: string | undefined, max: string): string {
  if (month > max) return max;
  if (min && month < min) return min;
  return month;
}

/**
 * The months a scrubber shows, oldest first: `count` months ending at `max`,
 * or, when the chosen month is older than that window, the window that starts
 * at the chosen month. Months before `min` are left out, so the track can be
 * shorter than `count`. With `min` after `max` no month can be picked and the
 * track is empty.
 */
export function scrubberMonths(value: string, max: string, count: number, min?: string): string[] {
  if (min && min > max) return [];
  const size = Math.max(1, Math.floor(count));
  const chosen = clampYearMonth(value, min, max);
  const end = chosen >= shiftYearMonth(max, -(size - 1)) ? max : shiftYearMonth(chosen, size - 1);
  return Array.from({ length: size }, (_, index) => shiftYearMonth(end, index - (size - 1))).filter((month) => !min || month >= min);
}

/**
 * The track to draw: while a press or drag is under way, the months frozen
 * when it started, so picking a month never slides the window under the
 * pointer; otherwise the window around the chosen month.
 */
export function scrubberTrack(frozen: readonly string[] | null, value: string, max: string, count: number, min?: string): readonly string[] {
  return frozen && frozen.length > 0 ? frozen : scrubberMonths(value, max, count, min);
}

/** The month under a point `fraction` (0–1) of the way along the track. */
export function scrubberIndex(fraction: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)));
}

/** The month under a point `fraction` (0–1) of the way along `months`, or null on an empty track. */
export function scrubberMonthAt(months: readonly string[], fraction: number): string | null {
  return months[scrubberIndex(fraction, months.length)] ?? null;
}

/** Where `value` sits on the track: its index, or the nearest end when it is off the track. */
export function scrubberPosition(months: readonly string[], value: string): number {
  const index = months.indexOf(value);
  if (index >= 0 || months.length === 0) return Math.max(0, index);
  return value < months[0] ? 0 : months.length - 1;
}

/**
 * The month a key moves to from `value`, or null for a key the scrubber
 * ignores. The arrows step one calendar month, so they keep working when the
 * chosen month is older than the track; Home goes to `min` (or, without one,
 * the track's first month) and End to `max`. The result stays in `[min, max]`.
 */
export function scrubberKeyMonth(key: string, value: string, max: string, min: string | undefined, firstOnTrack?: string): string | null {
  const step: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
  const from = clampYearMonth(value, min, max);
  const target = key in step
    ? shiftYearMonth(from, step[key])
    : key === 'Home' ? (min ?? firstOnTrack ?? from)
      : key === 'End' ? max
        : null;
  return target === null ? null : clampYearMonth(target, min, max);
}

export interface MonthScrubberProps {
  /** The chosen month, YYYY-MM. */
  value: string;
  onChange: (month: string) => void;
  /** The latest month on the track (usually the club's current month). */
  max: string;
  /** The earliest month that may be picked. */
  min?: string;
  /** How many months the track shows; defaults to 12. */
  months?: number;
  /** Accessible name; defaults to "Select month". */
  label?: string;
  /** Placement only. */
  className?: string;
}

/**
 * A period scrubber: the recent months as one track. Press or drag along it to
 * move through the months, or use the arrow keys, Home and End; the thumb
 * springs to the month. A `role="slider"` read as the month and year. It sits
 * beside a `MonthPicker` where there is room; the picker stays for older months.
 * The track is held still while a press or drag lasts, and follows the chosen
 * month once the pointer lets go.
 */
export function MonthScrubber({ value, onChange, max, min, months: count = 12, label, className }: MonthScrubberProps) {
  const t = useTranslations('calendar');
  const { locale } = useAppLocale();
  const track = useRef<HTMLDivElement>(null);
  // The months under the pointer, fixed when a press starts (see scrubberTrack): kept in state
  // for drawing, and in a ref for the pointer moves that arrive before the next render.
  const [held, setHeld] = useState<readonly string[] | null>(null);
  const heldRef = useRef<readonly string[] | null>(null);
  const months = scrubberTrack(held, value, max, count, min);
  const chosen = clampYearMonth(value, min, max);
  const at = scrubberPosition(months, chosen);

  if (months.length === 0) return null;

  const pick = (next: string | null) => {
    if (next && next !== value) onChange(next);
  };
  const pickAt = (clientX: number) => {
    const node = track.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    const fraction = box.width ? (clientX - box.left) / box.width : 0;
    pick(scrubberMonthAt(heldRef.current ?? months, getComputedStyle(node).direction === 'rtl' ? 1 - fraction : fraction));
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    // Only the main button picks (a touch or a pen counts as it); a right click keeps its menu.
    if (event.button !== 0) return;
    heldRef.current = months;
    setHeld(months);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pickAt(event.clientX);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (heldRef.current) pickAt(event.clientX);
  };
  const up = () => {
    if (!heldRef.current) return;
    heldRef.current = null;
    // Let go: the track may now follow the chosen month.
    setHeld(null);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = scrubberKeyMonth(event.key, value, max, min, months[0]);
    if (target === null) return;
    event.preventDefault();
    pick(target);
  };

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label={label ?? t('selectMonth')}
      aria-valuemin={1}
      aria-valuemax={months.length}
      aria-valuenow={at + 1}
      aria-valuetext={formatYearMonth(chosen, locale)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onKeyDown={key}
      className={cn(
        'relative isolate grid h-10 min-w-0 cursor-grab touch-pan-y select-none items-center rounded-xl border border-gray-200 bg-gray-100 p-1 active:cursor-grabbing',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2',
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}
    >
      {/* Anchored at the inline start and moved towards the inline end, so right to left it mirrors like the months. */}
      <span
        aria-hidden="true"
        className="absolute inset-y-1 start-1 -z-10 rounded-[8px] bg-raised shadow-sm ring-1 ring-gray-950/5 transition-transform duration-base ease-spring [transform:translateX(calc(var(--at)*100%))] motion-reduce:transition-none rtl:[transform:translateX(calc(var(--at)*-100%))]"
        style={{ width: `calc((100% - 0.5rem) / ${months.length})`, '--at': at } as CSSProperties}
      />
      {months.map((month) => (
        <span
          key={month}
          aria-hidden="true"
          className={cn(
            'micro-label min-w-0 truncate text-center transition-colors duration-fast max-sm:tracking-normal',
            month === chosen ? 'font-bold text-gray-950' : 'hover:text-gray-950',
            // A new year starts on a hairline.
            month.endsWith('-01') && month !== months[0] && 'shadow-[inset_1px_0_0_rgb(var(--c-gray-300))]',
          )}
        >
          {formatMonthShort(month, locale)}
        </span>
      ))}
    </div>
  );
}
