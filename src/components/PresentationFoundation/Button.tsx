'use client';

import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributeAnchorTarget, type ReactNode } from 'react';
import type { LinkProps } from 'next/link';
import { IntentLink as Link } from './IntentLink';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Spinner } from './Spinner';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger'
  | 'dangerOutline'
  | 'success';

export type ButtonSize = 'sm' | 'md' | 'lg';

// Controls are 10px rounded (`rounded-xl`), give by --press when pressed and
// change colour on the fast token; the focus ring is ink.
const baseClasses =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-[background-color,border-color,color,box-shadow,transform] duration-fast ease-out ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 ' +
  'motion-safe:active:enabled:scale-[var(--press)] disabled:cursor-not-allowed';

// Disabled state is a distinct grey, not a faded copy of the enabled style,
// so a form's "nothing to save yet" is readable at a glance. Primary is the
// ink fill (black in light, near-white in dark) with the on-accent label.
const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-primary-600 text-on-accent shadow-sm hover:bg-primary-600/85 disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none',
  secondary:
    'border border-gray-200 bg-surface text-gray-900 shadow-sm hover:border-gray-300 hover:bg-gray-100 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400 disabled:shadow-none',
  outline:
    'border border-gray-200 bg-surface text-gray-900 shadow-sm hover:border-gray-300 hover:bg-gray-50 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400 disabled:shadow-none',
  ghost:
    'text-gray-600 hover:bg-gray-100 hover:text-gray-950 disabled:text-gray-400 disabled:hover:bg-transparent',
  danger:
    'bg-danger-600 text-on-accent shadow-sm hover:bg-danger-700 focus-visible:ring-danger-500 disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none',
  dangerOutline:
    'border border-danger-100 bg-surface text-danger-600 hover:border-danger-400 hover:bg-danger-50 focus-visible:ring-danger-500 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400',
  success:
    'bg-success-600 text-on-accent shadow-sm hover:bg-success-700 focus-visible:ring-success-500 disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-3 text-[13px]',
  md: 'min-h-11 px-4 text-sm',
  lg: 'min-h-12 px-5 text-base',
};

export function buttonClassName({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
}) {
  return cn(baseClasses, variantClasses[variant], sizeClasses[size], fullWidth && 'w-full', className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the control and swaps the label for `loadingLabel` when provided. */
  loading?: boolean;
  loadingLabel?: ReactNode;
  icon?: ReactNode;
  iconRight?: ReactNode;
  fullWidth?: boolean;
  /**
   * Appends an arrow that nudges ahead on hover and focus (`.cta-arrow`). For
   * the one primary call to action of a screen, not for every button.
   */
  arrow?: boolean;
}

/** The arrow of a call to action; mirrored right to left by `.cta-arrow`. */
function CtaArrow({ size }: { size: ButtonSize }) {
  return <ArrowRight size={size === 'sm' ? 14 : 16} aria-hidden="true" className="cta-arrow" />;
}

/**
 * Standard action button. Defaults to `type="button"` so it never submits a
 * form by accident; pass `type="submit"` explicitly for submit controls.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingLabel,
    icon,
    iconRight,
    fullWidth = false,
    arrow = false,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName({ variant, size, fullWidth, className })}
      {...rest}
    >
      {loading ? <Spinner size={size === 'sm' ? 14 : 16} /> : icon}
      {loading && loadingLabel !== undefined ? loadingLabel : children}
      {!loading && iconRight}
      {!loading && arrow && <CtaArrow size={size} />}
    </button>
  );
});

export interface ButtonLinkProps extends Omit<LinkProps, 'className'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  iconRight?: ReactNode;
  fullWidth?: boolean;
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
  /** The tooltip shown on hover, as on `Button`. */
  title?: string;
  /** `_blank` (or any target but `_self`) opens outside the app, as a plain link with a safe `rel`. */
  target?: HTMLAttributeAnchorTarget;
  rel?: string;
  /** Saves the file instead of navigating; pass a string to name it. */
  download?: boolean | string;
  /** Appends the call-to-action arrow, as on `Button`. */
  arrow?: boolean;
}

/**
 * A Next.js link styled exactly like `Button`. A download or a link that
 * opens outside the app is a plain `<a>`, so the router does not handle it.
 */
export function ButtonLink({
  variant = 'outline',
  size = 'md',
  icon,
  iconRight,
  fullWidth = false,
  className,
  children,
  target,
  rel,
  download,
  arrow = false,
  ...rest
}: ButtonLinkProps) {
  const leavesApp = (download !== undefined && download !== false) || (target !== undefined && target !== '_self');
  if (leavesApp && typeof rest.href === 'string') {
    return (
      <a
        href={rest.href}
        target={target}
        rel={rel ?? (target === '_blank' ? 'noopener noreferrer' : undefined)}
        download={download}
        aria-label={rest['aria-label']}
        title={rest.title}
        onClick={rest.onClick}
        className={buttonClassName({ variant, size, fullWidth, className })}
      >
        {icon}
        {children}
        {iconRight}
        {arrow && <CtaArrow size={size} />}
      </a>
    );
  }
  return (
    <Link className={buttonClassName({ variant, size, fullWidth, className })} target={target} rel={rel} {...rest}>
      {icon}
      {children}
      {iconRight}
      {arrow && <CtaArrow size={size} />}
    </Link>
  );
}
