'use client';

import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface RevealProps {
  children: ReactNode;
  /** Seconds to wait after the element scrolls into view, for staggered grids (40ms a step); held to 200ms at most. */
  delay?: number;
  as?: ElementType;
  className?: string;
}

/** The latest a staggered item may start, so a long grid never keeps a visitor waiting. */
export const MAX_REVEAL_DELAY_S = 0.2;

/**
 * Fades its content in and lifts it 12px the first time it scrolls into view,
 * on the shared motion tokens (`.sc-reveal` in showcase.css); with reduced
 * motion it only fades, within 150ms.
 */
export function Reveal({ children, delay = 0, as: Tag = 'div', className }: RevealProps) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Tag ref={ref} data-visible={visible} className={cn('sc-reveal', className)} style={{ '--delay': `${Math.min(Math.max(delay, 0), MAX_REVEAL_DELAY_S)}s` } as CSSProperties}>
      {children}
    </Tag>
  );
}
