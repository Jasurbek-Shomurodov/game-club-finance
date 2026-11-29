'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** Exit length shared by dialogs, sheets, pickers and toasts: `--motion-exit` (globals.css), `duration-exit` below. */
export const DIALOG_EXIT_MS = 140;

/** An arrival or a settle: `--motion-base` (globals.css). Rows folding in and out (`useListPresence`) take this long. */
export const MOTION_BASE_MS = 250;

/**
 * Enter/exit state for an overlay. `mounted` keeps it in the DOM until the
 * exit transition has played; `visible` is the CSS state to transition to.
 * The closed state paints for one frame before `visible` flips, so the
 * entrance animates instead of appearing at its end state.
 */
export function usePresence(open: boolean, exitMs = DIALOG_EXIT_MS) {
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(false);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open) {
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }
    const timer = window.setTimeout(() => {
      setMounted(false);
      setEntered(false);
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [exitMs, open]);

  return { mounted: open || mounted, visible: open && entered };
}

/**
 * Returns `value` while open and the last open value while closing, so a
 * dialog whose content comes from state that clears on close (a selected
 * row, confirm options) keeps showing it during the exit animation.
 */
export function useHeldWhileClosing<T extends object>(open: boolean, value: T): T {
  const [held, setHeld] = useState(value);
  // Shallow compare: callers pass a fresh object of props on every render.
  if (open && !shallowEqual(held, value)) setHeld(value);
  return open ? value : held;
}

function shallowEqual<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as Array<keyof T>;
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

/**
 * Overlays arrive on the base time with the ease-out curve and leave sooner
 * (`--motion-exit`) with the ease-in curve. Under reduced motion nothing
 * travels or scales (every offset below is `motion-safe:`): the overlay only
 * fades, in at most 150ms and out within the exit time, so the fade always
 * ends before `DIALOG_EXIT_MS` unmounts it.
 */
function timing(visible: boolean) {
  return cn(
    visible ? 'duration-base ease-out motion-reduce:duration-fast' : 'duration-exit ease-in motion-reduce:duration-exit',
    'motion-reduce:transition-opacity',
  );
}

/**
 * The one scrim behind every dialog, sheet, drawer and picker. Plain black on
 * purpose: the gray scale flips to near-white in dark mode, so `gray-950`
 * would lighten the page instead of dimming it.
 */
export const SCRIM_CLASS = 'bg-black/40 backdrop-blur-[2px]';

/** Dimmed, blurred backdrop that fades with the dialog. */
export function backdropMotion(visible: boolean) {
  return cn('transition-opacity', timing(visible), visible ? 'opacity-100' : 'opacity-0');
}

/** Bottom sheet that slides up on phones; a card that fades and scales in from 0.97 from `sm` up. */
export function sheetMotion(visible: boolean) {
  return cn(
    'transition-[transform,opacity]',
    timing(visible),
    visible
      ? 'translate-y-0 opacity-100 sm:scale-100'
      : 'motion-safe:translate-y-full motion-reduce:opacity-0 sm:opacity-0 motion-safe:sm:translate-y-3 motion-safe:sm:scale-[0.97]',
  );
}

/** Side panel that slides in from the given edge. */
export function slideMotion(visible: boolean, side: 'left' | 'right') {
  return cn(
    'transition-[transform,opacity]',
    timing(visible),
    visible ? 'translate-x-0 opacity-100' : cn(side === 'left' ? 'motion-safe:-translate-x-full' : 'motion-safe:translate-x-full', 'motion-reduce:opacity-0'),
  );
}

/** Menu or popover that fades and grows out of the control that opened it, from 0.97 (set the `origin-*` on the element). */
export function popoverMotion(visible: boolean) {
  return cn('transition-[transform,opacity]', timing(visible), visible ? 'scale-100 opacity-100' : 'opacity-0 motion-safe:scale-[0.97]');
}

/** Toast that drops in from the top on phones and rises from the bottom from `sm` up. */
export function toastMotion(visible: boolean) {
  return cn(
    'transition-[transform,opacity]',
    timing(visible),
    visible ? 'translate-y-0 opacity-100' : 'opacity-0 motion-safe:-translate-y-3 motion-safe:sm:translate-y-3',
  );
}
