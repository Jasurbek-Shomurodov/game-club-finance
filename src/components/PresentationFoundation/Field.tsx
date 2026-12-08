'use client';

import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ForwardedRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { ChevronDown, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  MAX_MONEY_INPUT_DIGITS,
  exceedsCurrencyInputLimit,
  exceedsDecimalInputLimit,
  formatCurrencyInput,
  formatDecimalInput,
} from '@/lib/formatters';
import { textEntryProps } from './textEntry';

/**
 * Shared text-control styling; exported so bespoke controls can match it.
 * 10px rounded, the input-role border (`gray-300`), 16px text on phones (no
 * zoom), and on focus an accent border with a soft accent halo.
 */
export const controlClassName =
  'w-full rounded-xl border border-gray-300 bg-surface px-3.5 text-base text-gray-950 sm:text-sm outline-none transition duration-fast ease-out ' +
  'placeholder:text-gray-400 hover:border-gray-400 focus:border-accent-500 focus:ring-4 focus:ring-accent-500/15 ' +
  'disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400 aria-[invalid=true]:border-danger-500 aria-[invalid=true]:focus:ring-danger-500/15';

export const labelClassName = 'mb-1.5 block text-[13px] font-medium text-gray-700';

export interface FieldProps {
  label?: ReactNode;
  htmlFor?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  /** Trailing element on the label row (e.g. a lock icon). */
  labelAddon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Label + control + hint/error wrapper. Use with Input/Select/Textarea/DatePicker. */
export function Field({ label, htmlFor, required, hint, error, labelAddon, children, className }: FieldProps) {
  return (
    <div className={cn('min-w-0', className)}>
      {label && (
        <label data-field-label htmlFor={htmlFor} className={cn(labelClassName, 'flex items-center gap-1.5')}>
          <span>{label}</span>
          {required && <span className="text-danger-600" aria-hidden="true">*</span>}
          {labelAddon}
        </label>
      )}
      {children}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs font-medium text-danger-600">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs leading-5 text-gray-500">{hint}</p>
      ) : null}
    </div>
  );
}

type ControlSize = 'sm' | 'md' | 'lg';
const controlHeight: Record<ControlSize, string> = { sm: 'h-10', md: 'h-11', lg: 'h-14 text-xl font-bold' };

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  controlSize?: ControlSize;
  invalid?: boolean;
  leadingIcon?: ReactNode;
  /** Text or element pinned to the right inside the control (currency, unit). */
  trailingAddon?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { controlSize = 'md', invalid, leadingIcon, trailingAddon, className, ...rest },
  ref,
) {
  const control = (
    <input
      {...textEntryProps}
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(controlClassName, controlHeight[controlSize], leadingIcon && 'pl-10', trailingAddon && 'pr-16', className)}
      {...rest}
    />
  );

  if (!leadingIcon && !trailingAddon) return control;

  return (
    <div className="relative min-w-0">
      {leadingIcon && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      {control}
      {trailingAddon && (
        <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs font-medium text-gray-500">
          {trailingAddon}
        </span>
      )}
    </div>
  );
});

export interface CurrencyInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> {
  value: string;
  /** Receives the already thousands-formatted string. Parse with `parseCurrencyInput` when saving. */
  onValueChange: (formatted: string) => void;
}

/** Index in `formatted` just after the `digitCount`-th digit. */
function caretAfterDigits(formatted: string, digitCount: number) {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/\d/.test(formatted[index])) {
      seen += 1;
      if (seen === digitCount) return index + 1;
    }
  }
  return formatted.length;
}

/** Index in `formatted` just after the `count`-th character that is not a space. */
function caretAfterCharacters(formatted: string, count: number) {
  if (count <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (formatted[index] !== ' ') {
      seen += 1;
      if (seen === count) return index + 1;
    }
  }
  return formatted.length;
}

function isAtCurrencyLimit(value: string) {
  return value.replace(/\D/g, '').length >= MAX_MONEY_INPUT_DIGITS;
}

function isAtDecimalLimit(value: string) {
  return (value.split(',')[0] ?? '').replace(/\D/g, '').length >= MAX_MONEY_INPUT_DIGITS;
}

/**
 * Leaves a controlled input on its current value and puts the caret back where
 * it was before the rejected keystroke; React restores the text itself.
 */
function ignoreChange(input: HTMLInputElement) {
  const caret = Math.max(0, (input.selectionStart ?? input.value.length) - 1);
  requestAnimationFrame(() => {
    if (document.activeElement === input) input.setSelectionRange(caret, caret);
  });
}

/** Restores the caret once a reformatted `value` lands; `pendingCaretRef` holds its logical place. */
function useKeptCaret(
  value: string,
  forwardedRef: ForwardedRef<HTMLInputElement>,
  caretAt: (formatted: string, count: number) => number,
) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);

  useImperativeHandle(forwardedRef, () => inputRef.current as HTMLInputElement, []);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const count = pendingCaretRef.current;
    if (!input || count === null || document.activeElement !== input) return;
    pendingCaretRef.current = null;
    const position = caretAt(value, count);
    input.setSelectionRange(position, position);
  }, [caretAt, value]);

  return { inputRef, pendingCaretRef };
}

/**
 * Whole-UZS input that keeps thousands separators while typing. The caret
 * stays next to the digit being edited even when separators shift.
 */
export const CurrencyInput = forwardRef<HTMLInputElement, CurrencyInputProps>(function CurrencyInput(
  { value, onValueChange, className, placeholder = '0', ...rest },
  forwardedRef,
) {
  const { inputRef, pendingCaretRef } = useKeptCaret(value, forwardedRef, caretAfterDigits);

  return (
    <Input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        const raw = event.target.value;
        // A full field ignores further digits instead of dropping its last one.
        if (exceedsCurrencyInputLimit(raw) && isAtCurrencyLimit(value)) {
          ignoreChange(event.target);
          return;
        }
        const caret = event.target.selectionStart ?? raw.length;
        const formatted = formatCurrencyInput(raw);
        // Digits before the caret, capped by what survived formatting (decimals, length cap).
        const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
        pendingCaretRef.current = Math.min(digitsBefore, formatted.replace(/\D/g, '').length);
        onValueChange(formatted);
      }}
      className={cn('tabular-nums', className)}
      {...rest}
    />
  );
});

export type DecimalInputProps = CurrencyInputProps;

/**
 * Number with up to two decimals, for values that are not whole UZS: dollars
 * and exchange rates. Takes `.` or `,` and keeps thousands separators. Parse
 * with `parseDecimalInput` when saving.
 */
export const DecimalInput = forwardRef<HTMLInputElement, DecimalInputProps>(function DecimalInput(
  { value, onValueChange, className, placeholder = '0', ...rest },
  forwardedRef,
) {
  const { inputRef, pendingCaretRef } = useKeptCaret(value, forwardedRef, caretAfterCharacters);

  return (
    <Input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        const raw = event.target.value;
        // A full field ignores further digits instead of dropping its last one.
        if (exceedsDecimalInputLimit(raw) && isAtDecimalLimit(value)) {
          ignoreChange(event.target);
          return;
        }
        const caret = event.target.selectionStart ?? raw.length;
        const formatted = formatDecimalInput(raw);
        // The decimal separator counts too, or the next digit would land before it.
        pendingCaretRef.current = raw.slice(0, caret).replace(/ /g, '').length;
        onValueChange(formatted);
      }}
      className={cn('tabular-nums', className)}
      {...rest}
    />
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  /** Shows `current/max` under the control when `maxLength` is set. */
  showCount?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, showCount = false, className, maxLength, value, ...rest },
  ref,
) {
  return (
    <>
      <textarea
        {...textEntryProps}
        ref={ref}
        aria-invalid={invalid || undefined}
        maxLength={maxLength}
        value={value}
        className={cn(controlClassName, 'max-h-72 min-h-24 resize-y py-2.5 [field-sizing:content]', className)}
        {...rest}
      />
      {showCount && maxLength ? (
        <p className="mt-1 text-right text-xs text-gray-500">{String(value ?? '').length}/{maxLength}</p>
      ) : null}
    </>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  controlSize?: ControlSize;
  invalid?: boolean;
  leadingIcon?: ReactNode;
}

/** Native select with a consistent chevron. Native is deliberate for mobile. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { controlSize = 'md', invalid, leadingIcon, className, children, ...rest },
  ref,
) {
  return (
    <div className="relative min-w-0">
      {leadingIcon && (
        <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-gray-400" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(controlClassName, controlHeight[controlSize], 'appearance-none pr-9', leadingIcon && 'pl-10', className)}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
    </div>
  );
});

export interface NativeSelectOverlayProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  /** What the person sees: any content (a logo, two lines of text). The select itself is invisible on top of it. */
  display: ReactNode;
  /** Placement of the whole control (`flex-1`, a width). */
  className?: string;
}

/**
 * A picker that looks like a custom row but is a native select: `display` is
 * what shows, and an invisible `<select>` covers it, so a tap opens the
 * platform's own list (deliberate on phones) and the keyboard works as on any
 * select. The frame carries the shared focus ring. `children` are the
 * `<option>`s; always pass `aria-label`, since `display` is not the name.
 */
export const NativeSelectOverlay = forwardRef<HTMLSelectElement, NativeSelectOverlayProps>(function NativeSelectOverlay(
  { display, className, children, ...rest },
  ref,
) {
  return (
    <label
      className={cn(
        'relative flex min-h-12 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-gray-300 bg-surface px-2.5 transition duration-fast hover:border-gray-400 focus-within:ring-2 focus-within:ring-accent-500 motion-reduce:transition-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
        className,
      )}
    >
      {display}
      {/* 16px text: iOS does not zoom the page when the list opens. */}
      <select ref={ref} className="absolute inset-0 h-full w-full cursor-pointer appearance-none text-base opacity-0 disabled:cursor-not-allowed" {...rest}>
        {children}
      </select>
      <ChevronsUpDown size={15} className="pointer-events-none shrink-0 text-gray-400" aria-hidden="true" />
    </label>
  );
});

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  description?: ReactNode;
  /** `card`: bordered, full-width tile for multi-select option lists (payment methods, page access). */
  variant?: 'plain' | 'card';
}

export function Checkbox({ label, description, variant = 'plain', className, id, ...rest }: CheckboxProps) {
  const card = variant === 'card';
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2.5 text-sm text-gray-700 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70',
        card &&
          'min-h-11 rounded-xl border border-gray-300 bg-surface px-3.5 py-3 transition duration-fast hover:border-gray-400 has-[:checked]:border-accent-600 has-[:checked]:bg-gray-100/60 has-[:checked]:ring-1 has-[:checked]:ring-accent-600 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface',
        className,
      )}
    >
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-accent-600" {...rest} />
      <span className="min-w-0">
        <span className="block font-medium text-gray-800">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-5 text-gray-500">{description}</span>}
      </span>
    </label>
  );
}
