'use client';

import Link from 'next/link';
import { useState, type ComponentProps, type FocusEvent, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';

export type IntentLinkProps = ComponentProps<typeof Link>;

/**
 * `next/link` that prefetches only on intent: nothing while it merely sits on
 * screen, the route in full once the link is hovered, focused or touched.
 * Each prefetch of an admin page is a server render billed as Vercel Active
 * CPU, and a dashboard full of tappable cards prefetched every page they open
 * on every visit. `prefetch={false}` still turns prefetching off entirely.
 * Every in-app link uses this instead of `next/link` (sidebarPrefetch.test.ts).
 */
export function IntentLink({ prefetch, onMouseEnter, onMouseLeave, onFocus, onBlur, onTouchStart, onPointerCancel, ...rest }: IntentLinkProps) {
  const [wanted, setWanted] = useState(false);
  const allowed = prefetch !== false;
  const want = () => {
    if (allowed && !wanted) setWanted(true);
  };
  // A link left alone (or a touch that turned into a scroll) stops prefetching: Next fetches every link still in
  // prefetch mode again after a refresh or once its cache has expired.
  const release = () => setWanted(false);
  return (
    <Link
      {...rest}
      prefetch={allowed && wanted ? (prefetch ?? true) : false}
      onMouseEnter={(event: MouseEvent<HTMLAnchorElement>) => { want(); onMouseEnter?.(event); }}
      onMouseLeave={(event: MouseEvent<HTMLAnchorElement>) => { release(); onMouseLeave?.(event); }}
      onFocus={(event: FocusEvent<HTMLAnchorElement>) => { want(); onFocus?.(event); }}
      onBlur={(event: FocusEvent<HTMLAnchorElement>) => { release(); onBlur?.(event); }}
      onTouchStart={(event: TouchEvent<HTMLAnchorElement>) => { want(); onTouchStart?.(event); }}
      onPointerCancel={(event: PointerEvent<HTMLAnchorElement>) => { release(); onPointerCancel?.(event); }}
    />
  );
}
