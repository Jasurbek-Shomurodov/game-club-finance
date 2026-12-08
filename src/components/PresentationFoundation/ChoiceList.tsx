'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface ChoiceListOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Shown at the row's end, for example the amount this choice holds. */
  detail?: ReactNode;
  disabled?: boolean;
}

export interface ChoiceListProps<T extends string> {
  options: ReadonlyArray<ChoiceListOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Accessible group name. */
  label: string;
  disabled?: boolean;
  className?: string;
}

/**
 * A one-of-many choice laid out as full-width rows, each with room for a
 * figure at its end (what a payment method holds, for example). Use it where
 * a SegmentedControl would have to squeeze a label and an amount into a
 * narrow cell. A radio group: one Tab stop, arrow keys move and select. The
 * chosen row is the selected thing: an ink label on the accent tint and an
 * accent radio dot.
 */
export function ChoiceList<T extends string>({ options, value, onChange, label, disabled = false, className }: ChoiceListProps<T>) {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledIndexes = options.flatMap((option, index) => (disabled || option.disabled ? [] : [index]));
  const selectedIndex = options.findIndex((option) => option.value === value);
  const tabStopIndex = enabledIndexes.includes(selectedIndex) ? selectedIndex : enabledIndexes[0];

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key) || enabledIndexes.length === 0) return;
    event.preventDefault();
    const position = enabledIndexes.indexOf(index);
    let next: number;
    if (event.key === 'Home') next = enabledIndexes[0];
    else if (event.key === 'End') next = enabledIndexes[enabledIndexes.length - 1];
    else {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      next = enabledIndexes[(position + step + enabledIndexes.length) % enabledIndexes.length];
    }
    buttonsRef.current[next]?.focus();
    onChange(options[next].value);
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn('divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-surface', className)}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(element) => {
              buttonsRef.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={index === tabStopIndex ? 0 : -1}
            onKeyDown={(event) => handleKeyDown(event, index)}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm transition duration-fast ease-out',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500',
              'disabled:cursor-not-allowed disabled:opacity-50',
              selected ? 'bg-accent-50 font-semibold text-gray-950' : 'text-gray-700 hover:enabled:bg-gray-50',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-fast',
                selected ? 'border-accent-600' : 'border-gray-300',
              )}
            >
              {selected ? <span className="size-2 rounded-full bg-accent-600" /> : null}
            </span>
            {option.icon ? <span className="shrink-0 text-gray-500">{option.icon}</span> : null}
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.detail != null ? <span className="shrink-0 tabular-nums">{option.detail}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
