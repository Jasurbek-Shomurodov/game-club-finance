import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface NumberedStep {
  label: ReactNode;
}

export interface NumberedStepsProps {
  steps: ReadonlyArray<NumberedStep>;
  /** Zero-based index of the step the person is on. */
  current: number;
  /** Go back to a step already passed; those steps become buttons. Steps ahead are never buttons. */
  onSelect?: (index: number) => void;
  /** Accessible name of the list (what the steps are for). */
  label?: string;
  /** Placement only. */
  className?: string;
}

/** Two-digit step numbers ("01", "02"), in Latin digits like every figure in the app. */
export function stepNumber(index: number) {
  return String(index + 1).padStart(2, '0');
}

/** Where a step stands relative to the current one. */
export function stepState(index: number, current: number): 'done' | 'current' | 'next' {
  return index < current ? 'done' : index === current ? 'current' : 'next';
}

/**
 * Thin numbered progress tabs for a flow with real steps: "01 02 03" in
 * micro-label type, each over a 2px hairline. Steps already passed are drawn
 * in ink and the current step's line grows in (`grow-x`, 400ms). An ordered
 * list, with `aria-current="step"` on the current step. Do not invent steps for
 * a single form.
 */
export function NumberedSteps({ steps, current, onSelect, label, className }: NumberedStepsProps) {
  return (
    <ol aria-label={label} className={cn('grid auto-cols-fr grid-flow-col gap-3', className)}>
      {steps.map((step, index) => {
        const state = stepState(index, current);
        const reached = state !== 'next';
        const content = (
          <>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className={cn('micro-label tabular-nums', reached && 'text-gray-950')}>{stepNumber(index)}</span>
              <span className={cn('min-w-0 truncate text-xs font-medium', reached ? 'text-gray-950' : 'text-gray-500')}>{step.label}</span>
            </span>
            <span aria-hidden="true" className="relative block h-0.5 overflow-hidden rounded-full bg-gray-200">
              {reached && <span className={cn('absolute inset-0 rounded-full bg-gray-950', state === 'current' && 'grow-x')} />}
            </span>
          </>
        );
        return (
          <li key={index} aria-current={state === 'current' ? 'step' : undefined} className="min-w-0">
            {onSelect && state === 'done' ? (
              <button
                type="button"
                onClick={() => onSelect(index)}
                className="grid w-full min-w-0 gap-2 rounded-lg py-1 text-left transition-opacity duration-fast hover:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
              >
                {content}
              </button>
            ) : (
              <span className="grid min-w-0 gap-2 py-1">{content}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
