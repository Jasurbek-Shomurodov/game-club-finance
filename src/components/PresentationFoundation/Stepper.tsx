'use client';

import type { KeyboardEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { MAX_QUANTITY, cleanQuantityInput } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { IconButton } from './IconButton';
import { textEntryProps } from './textEntry';

export interface StepperProps {
  value: string;
  onChange: (value: string) => void;
  onStep: (delta: 1 | -1) => void;
  label: string;
  /** Lets a surrounding `<Field htmlFor>` label the input. */
  id?: string;
  decreaseLabel: string;
  increaseLabel: string;
  min?: number;
  max?: number | null;
  disabled?: boolean;
  invalid?: boolean;
  size?: 'sm' | 'md';
  /** Takes the width of its parent: the buttons keep their size and the field between them grows or narrows (a product card). */
  fullWidth?: boolean;
  className?: string;
}

function preventNonIntegerKeys(event: KeyboardEvent<HTMLInputElement>) {
  if (['.', ',', 'e', 'E', '+', '-'].includes(event.key)) event.preventDefault();
}

/** Whole-number quantity control: minus / text input / plus. */
export function Stepper({
  value,
  onChange,
  onStep,
  label,
  id,
  decreaseLabel,
  increaseLabel,
  min = 0,
  max: maxProp = null,
  disabled = false,
  invalid = false,
  size = 'md',
  fullWidth = false,
  className,
}: StepperProps) {
  const max = maxProp === null ? MAX_QUANTITY : Math.min(maxProp, MAX_QUANTITY);
  const numeric = Number(value || 0) || 0;
  return (
    <div className={cn('items-center gap-1.5', fullWidth ? 'flex w-full' : 'inline-flex', className)}>
      <IconButton
        size={size}
        label={decreaseLabel}
        icon={<Minus size={size === 'sm' ? 15 : 18} strokeWidth={2.5} />}
        disabled={disabled || numeric <= min}
        onClick={() => onStep(-1)}
      />
      <input
        {...textEntryProps}
        id={id}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={value}
        disabled={disabled}
        onKeyDown={preventNonIntegerKeys}
        onWheel={(event) => event.currentTarget.blur()}
        onChange={(event) => onChange(cleanQuantityInput(event.target.value))}
        className={cn(
          'rounded-xl border bg-surface text-center font-bold tabular-nums text-gray-900 outline-none transition focus:ring-2 disabled:bg-gray-50 disabled:text-gray-400',
          size === 'sm' ? 'h-8 text-base sm:text-sm' : 'h-10 text-base sm:text-sm',
          fullWidth ? 'min-w-0 flex-1' : size === 'sm' ? 'w-14' : 'w-20',
          invalid
            ? 'border-danger-400 text-danger-600 focus:ring-danger-500/15'
            : 'border-gray-300 focus:border-accent-500 focus:ring-accent-500/15',
        )}
      />
      <IconButton
        size={size}
        label={increaseLabel}
        icon={<Plus size={size === 'sm' ? 15 : 18} strokeWidth={2.5} />}
        disabled={disabled || numeric >= max}
        onClick={() => onStep(1)}
      />
    </div>
  );
}
