/**
 * The keyboard focus ring for a control a page draws itself (a list row, a
 * chart, a chip): the accent ring every foundation control wears, so focus
 * looks the same everywhere. It appears at once and is never animated.
 */
export const focusRingClassName = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500';

/** The same ring drawn inside the element, for a row that fills a list or a clipped box. */
export const focusRingInsetClassName = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500';

/** The same ring held on a thing the page points at (a day opened from a link), with a gap from its edge. */
export const highlightRingClassName = 'ring-2 ring-accent-500 ring-offset-2';
