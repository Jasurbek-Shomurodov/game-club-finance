/**
 * Which of Reports' closeout days take part in collection (REP-R38, REP-R93).
 * A money day is one with at least one entry (cash, expense, debt payment or
 * exchange). A day whose only record is a debt written (D8) is a day of the
 * report, but no money moved: it is never counted in the All/Open/Closed
 * chips, never listed under Open or Closed (only under All), and has no
 * collection tick, since ticking it would close and lock a day with nothing to
 * collect (and migration 097 would then refuse that day's later cash entry).
 */

export type CloseoutCollectionFilter = 'all' | 'pending' | 'collected';

/** A day with at least one entry; a debt-only day (D8) is not one. */
export function isMoneyDay(day: { activities: readonly unknown[] }): boolean {
  return day.activities.length > 0;
}

/** The All/Open/Closed chip counts: money days only, Closed being those ticked collected. */
export function closeoutDayCounts(
  days: readonly { date: string; activities: readonly unknown[] }[],
  isCollected: (date: string) => boolean,
): Record<CloseoutCollectionFilter, number> {
  const moneyDays = days.filter(isMoneyDay);
  const collected = moneyDays.filter((day) => isCollected(day.date)).length;
  return { all: moneyDays.length, pending: moneyDays.length - collected, collected };
}

/** Whether a day is listed under the chosen chip: every day under All, money days only under Open or Closed. */
export function closeoutDayShown(
  day: { date: string; activities: readonly unknown[] },
  filter: CloseoutCollectionFilter,
  isCollected: (date: string) => boolean,
): boolean {
  if (filter === 'all') return true;
  return isMoneyDay(day) && isCollected(day.date) === (filter === 'collected');
}
