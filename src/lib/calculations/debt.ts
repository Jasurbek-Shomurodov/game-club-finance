export function calculateRemainingDebt(amount: number, paidAmount: number): number {
  return Math.max(0, amount - paidAmount);
}

export function getDebtStatus(
  amount: number,
  paidAmount: number,
): 'unpaid' | 'partial' | 'paid' {
  if (paidAmount <= 0) return 'unpaid';
  if (paidAmount >= amount) return 'paid';
  return 'partial';
}

export function canManageDebts(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export type DebtPaymentInsertIssue = 'exceeds_remaining' | 'before_debt_date' | 'future_date' | 'other';

/**
 * Classifies a rejected debt_payments insert. The database re-checks payments
 * under a row lock (023/036), so a payment that passed the form can still be
 * refused when another payment landed first.
 */
export function classifyDebtPaymentInsertError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): DebtPaymentInsertIssue {
  const message = (error?.message ?? '').toLowerCase();
  if (error?.code === '22007') return 'future_date';
  if (error?.code !== '23514') return 'other';
  if (message.includes('earlier than the debt date')) return 'before_debt_date';
  if (message.includes('exceeds remaining debt') || message.includes('new_debts_paid_amount_valid')) {
    return 'exceeds_remaining';
  }
  return 'other';
}

/**
 * The date each debt was settled: its latest payment's business date. Dates
 * are ISO `YYYY-MM-DD`, so the string comparison is chronological.
 */
export function latestPaymentDateByDebt(
  payments: ReadonlyArray<{ debt_id: string; date: string }>,
): Record<string, string> {
  const latest: Record<string, string> = {};
  for (const { debt_id, date } of payments) {
    if (!latest[debt_id] || date > latest[debt_id]) latest[debt_id] = date;
  }
  return latest;
}

/** An open debt older than this many days is flagged as overdue ("over 30 days"). */
export const OVERDUE_DEBT_DAYS = 30;

/** An open debt is overdue once it is over `OVERDUE_DEBT_DAYS` old: one exactly 30 days old is not yet. */
export function isOverdueDebtAge(ageDays: number): boolean {
  return ageDays > OVERDUE_DEBT_DAYS;
}

/** Whole days from the debt's business date to `today` (both ISO `YYYY-MM-DD`); never negative. */
export function debtAgeDays(date: string, today: string): number {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !/^\d{4}-\d{2}-\d{2}/.test(today)) return 0;
  const from = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  const to = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
  const days = Math.round((to - from) / 86_400_000);
  return Number.isFinite(days) && days > 0 ? days : 0;
}

export type OpenDebtSort = 'newest' | 'largest' | 'oldest';

interface SortableDebt {
  id: string | number;
  date: string;
  amount: number | string;
  paid_amount: number | string;
}

const remainingOf = (debt: SortableDebt) => calculateRemainingDebt(Number(debt.amount) || 0, Number(debt.paid_amount) || 0);

/**
 * Open debts in the order asked for, as a new array. `newest` keeps the order
 * they were read in (latest date first); ties keep that order too.
 */
export function sortOpenDebts<T extends SortableDebt>(debts: readonly T[], sort: OpenDebtSort): T[] {
  if (sort === 'newest') return [...debts];
  return debts
    .map((debt, index) => ({ debt, index }))
    .sort((a, b) => (
      (sort === 'largest' ? remainingOf(b.debt) - remainingOf(a.debt) : a.debt.date.localeCompare(b.debt.date))
      || a.index - b.index
    ))
    .map(({ debt }) => debt);
}

/** One person under every spelling of their name: case and spacing are ignored. */
export const debtPersonKey = (name: string | null | undefined) => (name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

export interface PersonOpenDebts {
  remaining: number;
  count: number;
}

/** What each person still owes across all their open debts, by `debtPersonKey`. */
export function openDebtsByPerson(
  debts: ReadonlyArray<SortableDebt & { person_name: string | null }>,
): Map<string, PersonOpenDebts> {
  const byPerson = new Map<string, PersonOpenDebts>();
  for (const debt of debts) {
    const remaining = remainingOf(debt);
    if (remaining <= 0) continue;
    const key = debtPersonKey(debt.person_name);
    const person = byPerson.get(key) ?? { remaining: 0, count: 0 };
    person.remaining += remaining;
    person.count += 1;
    byPerson.set(key, person);
  }
  return byPerson;
}

/** Cyrillic letters (Russian and Uzbek) spelled in Uzbek Latin, so "Аброр" and "abror" find each other. */
const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh',
  щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h', ә: 'o',
};

/** A name reduced for matching: `debtPersonKey`, Cyrillic spelled in Latin, apostrophes and o'/g' marks dropped. */
export function debtorSearchKey(name: string | null | undefined): string {
  return Array.from(debtPersonKey(name))
    .map((letter) => CYRILLIC_TO_LATIN[letter] ?? letter)
    .join('')
    .replace(/[\u02BB\u02BC\u2018\u2019'`]/g, '');
}

export interface DebtorSuggestion {
  /** The spelling used on the person's most recent debt. */
  name: string;
  /** What the person still owes across open debts (0 when everything is paid). */
  remaining: number;
  /** Open debts of the person. */
  openCount: number;
}

/**
 * People who already have a debt and whose name matches what is being typed,
 * so a new debt joins the same person instead of a new spelling. One entry per
 * `debtPersonKey`; a word of the name starting with the text ranks before a
 * match inside a word, then people who still owe, then the larger balance.
 * Nothing is suggested for an empty text or when the text already is that
 * person's name.
 */
export function suggestDebtors(
  debts: ReadonlyArray<SortableDebt & { person_name: string | null; status?: string | null }>,
  query: string,
  limit = 5,
): DebtorSuggestion[] {
  const typed = debtorSearchKey(query);
  if (!typed) return [];
  const typedKey = debtPersonKey(query);
  const people = new Map<string, DebtorSuggestion & { latest: string; prefix: boolean }>();
  for (const debt of debts) {
    const key = debtPersonKey(debt.person_name);
    if (!key || key === typedKey) continue;
    const searchKey = debtorSearchKey(debt.person_name);
    if (!searchKey.includes(typed)) continue;
    const remaining = debt.status === 'paid' ? 0 : remainingOf(debt);
    const person = people.get(key);
    if (!person) {
      people.set(key, {
        name: (debt.person_name ?? '').trim().replace(/\s+/g, ' '),
        latest: debt.date,
        remaining,
        openCount: remaining > 0 ? 1 : 0,
        prefix: searchKey.split(' ').some((word) => word.startsWith(typed)) || searchKey.startsWith(typed),
      });
      continue;
    }
    person.remaining += remaining;
    if (remaining > 0) person.openCount += 1;
    if (debt.date > person.latest) {
      person.latest = debt.date;
      person.name = (debt.person_name ?? '').trim().replace(/\s+/g, ' ');
    }
  }
  return [...people.values()]
    .sort((a, b) => (
      Number(b.prefix) - Number(a.prefix)
      || Number(b.remaining > 0) - Number(a.remaining > 0)
      || b.remaining - a.remaining
      || b.latest.localeCompare(a.latest)
    ))
    .slice(0, limit)
    .map(({ name, remaining, openCount }) => ({ name, remaining, openCount }));
}

/** A name typed in Add Debt that no debt in the ledger has yet (by `debtPersonKey`): a new debtor. False for empty text. */
export function isNewDebtor(debts: ReadonlyArray<{ person_name: string | null }>, name: string): boolean {
  const key = debtPersonKey(name);
  return key !== '' && !debts.some((debt) => debtPersonKey(debt.person_name) === key);
}

export interface DebtsSummary {
  /** What is still owed across every debt that is not paid off. */
  outstandingTotal: number;
  /** Distinct people (by `debtPersonKey`, as the list groups them) with a debt that is not paid off. */
  debtorCount: number;
  /** Everything paid back so far, across open and paid debts. */
  paidTotal: number;
}

/** The Debts page's headline totals. A debt is open until its status is `paid`. */
export function summarizeDebts(
  debts: ReadonlyArray<{ amount: number | string; paid_amount: number | string; person_name: string; status?: string | null }>,
): DebtsSummary {
  const debtors = new Set<string>();
  let outstandingTotal = 0;
  let paidTotal = 0;
  for (const debt of debts) {
    paidTotal += Number(debt.paid_amount) || 0;
    if (debt.status === 'paid') continue;
    outstandingTotal += calculateRemainingDebt(Number(debt.amount) || 0, Number(debt.paid_amount) || 0);
    debtors.add(debtPersonKey(debt.person_name));
  }
  return { outstandingTotal, debtorCount: debtors.size, paidTotal };
}

/**
 * Debts whose stored balance does not add up: paid more than was lent, or a
 * stored remaining amount other than amount − paid. Read every debt of the
 * club, paid ones included: an overpaid debt is marked paid. Amounts may come
 * back from Postgres as numeric strings; a difference within 1 UZS is rounding.
 */
export function debtsWithInvalidBalance<T extends { amount: number | string; paid_amount: number | string | null; remaining_amount: number | string | null }>(
  debts: readonly T[],
): T[] {
  return debts.filter((debt) => {
    const amount = Number(debt.amount) || 0;
    const paid = Number(debt.paid_amount ?? 0) || 0;
    const remaining = Number(debt.remaining_amount ?? Number.NaN);
    return paid - amount > 1 || !Number.isFinite(remaining) || Math.abs(remaining - (amount - paid)) > 1;
  });
}
