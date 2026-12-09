'use client';

import { useTranslations } from 'next-intl';
import { Avatar, Badge, focusRingInsetClassName } from '@/components/PresentationFoundation';
import { formatCurrency } from '@/lib/formatters';
import type { DebtorSuggestion } from '@/lib/calculations/debt';
import { cn } from '@/lib/utils';

/**
 * People who already have a debt and match the name being typed in the add-debt
 * form. Tapping one puts their name in the field, so the new debt joins them
 * (one person, one spelling) instead of starting a new debtor. When nobody
 * matches and the name is not in the ledger, it says the debt starts a new
 * person, so a typo is noticed before it splits someone's debts.
 */
export function DebtorSuggestions({ id, suggestions, newPerson, onPick }: {
  id: string;
  suggestions: ReadonlyArray<DebtorSuggestion>;
  /** The typed name has no debt yet. */
  newPerson: boolean;
  onPick: (name: string) => void;
}) {
  const t = useTranslations('debts');
  const tc = useTranslations('common');
  if (suggestions.length === 0) {
    if (!newPerson) return null;
    return (
      <p id={id} role="status" className="mt-2 flex items-center gap-2 text-xs text-gray-500">
        <Badge variant="info">{t('newDebtorBadge')}</Badge>
        <span>{t('newDebtorHint')}</span>
      </p>
    );
  }
  return (
    <div id={id} className="mt-2">
      <p className="mb-1 text-xs text-gray-500">{t('suggestionsLabel')}</p>
      <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-surface">
        {suggestions.map((person) => (
          <li key={person.name}>
            <button
              type="button"
              onClick={() => onPick(person.name)}
              className={cn('tappable flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50', focusRingInsetClassName)}
            >
              <Avatar name={person.name} size="sm" tint />
              <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{person.name}</span>
              <span className={cn('shrink-0 text-xs', person.remaining > 0 ? 'text-danger-600' : 'text-gray-500')}>
                {person.remaining > 0
                  ? t('suggestionOwes', { amount: `${formatCurrency(person.remaining)} ${tc('currency')}`, count: person.openCount })
                  : t('suggestionPaidOff')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
