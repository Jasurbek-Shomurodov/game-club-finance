/** How many open overlays hold the page still, and the page's own `overflow` from before the first of them. */
let locks = 0;
let originalOverflow = '';

/**
 * Stops the page behind an overlay from scrolling; returns its release, which
 * is safe to call twice. Overlays nest (a "?" or a date picker over a dialog)
 * and can go in any order (leaving the page unmounts the outer one first), so
 * none restores what it saw itself: the page scrolls again once the last one
 * has released.
 */
export function lockBodyScroll(): () => void {
  if (locks === 0) {
    originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks -= 1;
    if (locks === 0) document.body.style.overflow = originalOverflow;
  };
}
