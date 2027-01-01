/** Categories a person can choose when registering an expense by hand. */
export const MANUAL_EXPENSE_CATEGORIES = [
  'rent', 'electricity', 'internet', 'repair', 'cleaning',
  'food_drinks', 'hotdog', 'marketing', 'equipment', 'tax',
  'correction', 'discount', 'supplies', 'investments',
] as const;

/**
 * Every category an expense row may have. `salary` is written only by the
 * payroll flow (record_salary_entry) and `shortage` only with a cash shortage
 * (record_cash_shortage), never chosen by hand. Migrations 068, 069, 088,
 * 135 and 229 enforce this list in the database.
 */
export const EXPENSE_CATEGORIES = [
  'salary', ...MANUAL_EXPENSE_CATEGORIES, 'shortage',
] as const;

export type KnownExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export function isKnownExpenseCategory(category: string): category is KnownExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(category);
}

export function isManualExpenseCategory(category: string): boolean {
  return (MANUAL_EXPENSE_CATEGORIES as readonly string[]).includes(category);
}

/**
 * Bar money pays only for cleaning, food/drinks (bar consumables such as
 * water or bread) and hot dog ingredients; stock for sale is recorded as a bar
 * purchase instead.
 */
const BAR_EXPENSE_CATEGORIES: readonly string[] = ['cleaning', 'food_drinks', 'hotdog'];

/** Hot dog ingredients are bar items, so Game Club money never pays for them (owner, 2 Jan 2027; migration 276). */
const BAR_ONLY_CATEGORIES: readonly string[] = ['hotdog'];

/** Whether a manual expense of this category may be paid from this source. */
export function isExpenseCategoryAllowedForSource(
  category: string,
  source: 'game_club' | 'bar' | 'reserve',
): boolean {
  if (source === 'bar') return BAR_EXPENSE_CATEGORIES.includes(category);
  return source === 'reserve' || !BAR_ONLY_CATEGORIES.includes(category);
}

/** The manual categories offered when paying from this source. */
export function manualExpenseCategoriesFor(source: 'game_club' | 'bar' | 'reserve'): string[] {
  return MANUAL_EXPENSE_CATEGORIES.filter((category) => isExpenseCategoryAllowedForSource(category, source));
}
