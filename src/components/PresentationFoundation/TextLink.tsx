import { IntentLink as Link } from './IntentLink';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface TextLinkProps {
  href: string;
  children: ReactNode;
  /** `inline`: inside a sentence, always underlined. `standalone` (default): on its own, underlined on hover. */
  variant?: 'inline' | 'standalone';
  prefetch?: boolean;
  /** Placement only (margins, alignment, a taller tap target). */
  className?: string;
}

const base =
  'rounded font-medium text-accent-600 underline-offset-2 transition-colors duration-fast hover:text-accent-700 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 motion-reduce:transition-none';

const variants: Record<NonNullable<TextLinkProps['variant']>, string> = {
  inline: 'underline decoration-accent-600/40 hover:decoration-accent-700',
  standalone: 'hover:underline',
};

/**
 * A link written as text (in running text, or a short "Open the record" line).
 * Links take the accent, the blue for the current and the tappable thing;
 * buttons and body text stay ink. A link that looks like a button is `ButtonLink`.
 */
export function TextLink({ href, children, variant = 'standalone', prefetch, className }: TextLinkProps) {
  return (
    <Link href={href} prefetch={prefetch} className={cn(base, variants[variant], className)}>
      {children}
    </Link>
  );
}
