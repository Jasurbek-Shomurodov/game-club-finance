'use client';

import { useEffect, useState } from 'react';
import { openStatus, type OpenStatus } from '@/lib/showcase';

const chipClass = (status: OpenStatus) =>
  `ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${status === 'open' ? 'bg-black/55 text-lime-200 ring-1 ring-lime-300/50' : 'bg-black/55 text-white/75 ring-1 ring-white/15'}`;
const chipDot = (status: OpenStatus) => `h-1.5 w-1.5 rounded-full ${status === 'open' ? 'sc-pulse-dot bg-lime-400' : 'bg-white/50'}`;
const inlineClass = (status: OpenStatus) => `inline-flex items-center gap-1.5 ${status === 'open' ? 'text-lime-200' : 'text-white/70'}`;
const inlineDot = (status: OpenStatus) => `h-1.5 w-1.5 rounded-full ${status === 'open' ? 'bg-lime-400' : 'bg-white/50'}`;

/** The status by the visitor's clock: the HTML's own first (so hydration matches), then worked out again every minute. */
export function useOpenStatus(hours: string | null, initial: OpenStatus): OpenStatus {
  const [status, setStatus] = useState<OpenStatus>(initial);
  useEffect(() => {
    const update = () => setStatus(openStatus(hours, new Date()) ?? initial);
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, [hours, initial]);
  return status;
}

/**
 * "Open now" / "Closed now" for a club's opening hours, worked out again in
 * the visitor's browser once the page is shown. The page's HTML can then be a
 * stored copy (src/lib/crawlerCopy.ts) that people get too, instead of a
 * fresh server render on every visit, and the badge still tells the time of
 * the visit. The server's answer is shown until then, so nothing jumps.
 */
export function OpenStatusBadge({ hours, initial, openLabel, closedLabel, variant }: {
  hours: string | null;
  /** The status when the HTML was rendered. */
  initial: OpenStatus;
  openLabel: string;
  closedLabel: string;
  variant: 'chip' | 'inline';
}) {
  const status = useOpenStatus(hours, initial);
  const label = status === 'open' ? openLabel : closedLabel;
  return variant === 'chip' ? (
    <span className={chipClass(status)}><span className={chipDot(status)} aria-hidden="true" />{label}</span>
  ) : (
    <span className={inlineClass(status)}><span className={inlineDot(status)} aria-hidden="true" />{label}</span>
  );
}
