import type { ReactNode } from 'react';
import { IntentLink as Link } from './IntentLink';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Makes a surface open more detail: a link with `href`, a button with `onClick`, otherwise a plain box. */
export interface TappableCardProps {
  /** Where tapping goes (a page with the records behind the figure, built with `@/lib/detailLinks`). */
  href?: string;
  /** Tapping opens something in place, such as a details sheet. */
  onClick?: () => void;
  /** The surface is a filter that is switched on: draws the selected ring and reports `aria-pressed`. */
  selected?: boolean;
}

/**
 * Hover lift, press dip (`.tappable`, globals.css) and the focus ring every
 * tappable surface shares: under a fine pointer the surface floats up onto
 * `shadow-float` and its hairline firms up. `group` lets children react to
 * the hover.
 */
export const tappableClassName =
  'tappable group relative block w-full text-left hover:border-gray-300 [@media(hover:hover)]:hover:shadow-float ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2';

/**
 * The shell of anything a person can tap for more: renders a link, a button
 * or a plain `div` from the same classes, and draws the corner chevron that
 * says "this opens". Cards, metric cards and stat tiles are all built on it.
 */
/** The ring a tappable surface wears while the filter it stands for is on: a 1px accent ring over an accent hairline (the selected thing is blue). */
export const selectedClassName = 'border-accent-600 ring-1 ring-accent-600 hover:border-accent-600';

export function TappableSurface({ href, onClick, selected, className, chevron = true, label, expanded, controls, fit = false, children }: TappableCardProps & {
  className?: string;
  /** Corner chevron on a tappable surface; turn off when the content already shows one. */
  chevron?: boolean;
  /** Accessible name when the content does not name the destination. */
  label?: string;
  /** The button shows or hides something in place: reported as `aria-expanded`. */
  expanded?: boolean;
  /** Id of the element the button shows or hides (`aria-controls`). */
  controls?: string;
  /** As wide as its content instead of the full row. */
  fit?: boolean;
  children: ReactNode;
}) {
  const mark = chevron ? (
    <ChevronRight
      size={15}
      aria-hidden="true"
      className="absolute right-3 top-3.5 text-gray-400 transition-[color,transform] duration-base ease-out motion-safe:group-hover:translate-x-0.5 group-hover:text-gray-950 sm:top-4"
    />
  ) : null;
  if (href) {
    return <Link href={href} aria-label={label} aria-current={selected || undefined} className={cn(tappableClassName, className, fit && 'w-fit', selected && selectedClassName)}>{children}{mark}</Link>;
  }
  if (onClick) {
    return <button type="button" onClick={onClick} aria-label={label} aria-pressed={selected} aria-expanded={expanded} aria-controls={controls} className={cn(tappableClassName, className, fit && 'w-fit', selected && selectedClassName)}>{children}{mark}</button>;
  }
  return <div className={cn(className, selected && selectedClassName)}>{children}</div>;
}
