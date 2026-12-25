'use client';

import { useTranslations } from 'next-intl';
import { SearchInput } from '@/components/PresentationFoundation';
import { formatNumber } from '@/lib/formatters';
import { cn } from '@/lib/utils';

export interface ProductSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  clearLabel?: string;
  /** Products on screen, out of all the page has. */
  count: number;
  total: number;
  /** Off where the page already announces its result count to a screen reader. */
  announce?: boolean;
  className?: string;
  /** Width of the box itself; it takes the free width by default. */
  inputClassName?: string;
}

/** The search over a list of bar products, with how many of them it found beside it while there is a query. */
export function ProductSearchBox({ value, onChange, placeholder, clearLabel, count, total, announce = true, className, inputClassName }: ProductSearchBoxProps) {
  const tc = useTranslations('common');
  const searching = value.trim() !== '';
  return (
    <div className={cn('flex min-w-0 items-center', className)}>
      <SearchInput
        className={cn('min-w-0 flex-1', inputClassName)}
        controlSize="sm"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        clearLabel={clearLabel}
      />
      {/* Kept in place while empty, so a screen reader hears the count when it appears. */}
      <span role={announce ? 'status' : undefined} className={cn('shrink-0 whitespace-nowrap text-sm tabular-nums text-gray-500', searching && 'ml-3')}>
        {searching ? tc('searchCount', { count: formatNumber(count), total: formatNumber(total) }) : null}
      </span>
    </div>
  );
}
