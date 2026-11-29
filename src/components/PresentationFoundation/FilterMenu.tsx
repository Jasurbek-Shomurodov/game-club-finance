'use client';

import { createPortal } from 'react-dom';
import type { ReactNode, Ref } from 'react';
import { Check, ChevronDown, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAnchoredMenu } from './ActionMenu';
import { Badge } from './Badge';
import { controlClassName } from './Field';
import { selectedClassName } from './Tappable';
import { toneClasses } from './tone';

export interface FilterMenuOption {
  value: string;
  label: string;
  icon?: ReactNode;
  /** The `key` of the group it is listed under; a group's options sit together. */
  group?: string;
}

export interface FilterMenuGroup {
  key: string;
  label: string;
}

export type FilterCheckState = 'checked' | 'mixed' | 'unchecked';

/** `value` in the order the options are listed, without repeats or unknown values. */
function inOptionOrder(options: readonly FilterMenuOption[], chosen: ReadonlySet<string>): string[] {
  return options.filter((option) => chosen.has(option.value)).map((option) => option.value);
}

/**
 * The value after one option is ticked or unticked. Every option ticked is
 * the same as none (all), so it comes back empty.
 */
export function toggleFilterOption(options: readonly FilterMenuOption[], value: readonly string[], option: string): string[] {
  const chosen = new Set(value);
  if (chosen.has(option)) chosen.delete(option);
  else chosen.add(option);
  const next = inOptionOrder(options, chosen);
  return next.length === options.length ? [] : next;
}

/** A group's tick: all its options chosen, some, or none. */
export function filterGroupState(options: readonly FilterMenuOption[], value: readonly string[], group: string): FilterCheckState {
  const members = options.filter((option) => option.group === group);
  const chosen = members.filter((option) => value.includes(option.value)).length;
  if (members.length === 0 || chosen === 0) return 'unchecked';
  return chosen === members.length ? 'checked' : 'mixed';
}

/** The value after a group's header is tapped: a fully chosen group is cleared, otherwise all of it is chosen. */
export function toggleFilterGroup(options: readonly FilterMenuOption[], value: readonly string[], group: string): string[] {
  const chosen = new Set(value);
  const members = options.filter((option) => option.group === group).map((option) => option.value);
  const clear = filterGroupState(options, value, group) === 'checked';
  members.forEach((member) => (clear ? chosen.delete(member) : chosen.add(member)));
  const next = inOptionOrder(options, chosen);
  return next.length === options.length ? [] : next;
}

/**
 * What is chosen, as the button names it, in list order: a group chosen in
 * full is its own label, any other chosen option its label.
 */
export function filterMenuChosenLabels(
  options: readonly FilterMenuOption[],
  groups: readonly FilterMenuGroup[],
  value: readonly string[],
): string[] {
  const labels: string[] = [];
  const named = new Set<string>();
  for (const option of options) {
    if (option.group && filterGroupState(options, value, option.group) === 'checked') {
      if (named.has(option.group)) continue;
      named.add(option.group);
      labels.push(groups.find((group) => group.key === option.group)?.label ?? option.label);
    } else if (value.includes(option.value)) {
      labels.push(option.label);
    }
  }
  return labels;
}

/** The button's text: the "all" label, the one choice, or the first with how many more. */
export function filterMenuText(
  labels: readonly string[],
  allLabel: string,
  summary: (first: string, more: number) => string = (first, more) => `${first} +${more}`,
): string {
  if (labels.length === 0) return allLabel;
  if (labels.length === 1) return labels[0];
  return summary(labels[0], labels.length - 1);
}

/** One checkable row: the tick box, an optional icon and the label. */
function FilterMenuRow({ state, label, icon, header = false, onToggle }: {
  state: FilterCheckState;
  label: string;
  icon?: ReactNode;
  /** A group's header row: set in bold, it ticks the whole group. */
  header?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={state === 'mixed' ? 'mixed' : state === 'checked'}
      tabIndex={-1}
      onClick={onToggle}
      className={cn(
        'flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors motion-reduce:transition-none',
        'text-gray-700 hover:bg-gray-100 hover:text-gray-950 focus:bg-gray-100 focus:text-gray-950',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500',
        header ? 'font-semibold text-gray-900' : 'font-medium',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
          state === 'unchecked' ? 'border-gray-300 bg-surface' : cn('border-transparent text-on-accent', toneClasses.primary.solid),
        )}
      >
        {state === 'checked' && <Check size={12} strokeWidth={3} />}
        {state === 'mixed' && <Minus size={12} strokeWidth={3} />}
      </span>
      {icon && <span aria-hidden="true" className="flex shrink-0 items-center text-gray-500">{icon}</span>}
      <span className="min-w-0 break-words">{label}</span>
    </button>
  );
}

/** The open list itself; `FilterMenu` positions it and owns the keyboard. */
export function FilterMenuList({ label, allLabel, options, groups = [], value, onChange, id, listRef, className }: {
  label: string;
  allLabel: string;
  options: readonly FilterMenuOption[];
  groups?: readonly FilterMenuGroup[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  id?: string;
  listRef?: Ref<HTMLDivElement>;
  className?: string;
}) {
  const rows: ReactNode[] = [];
  let currentGroup: string | undefined;
  for (const option of options) {
    if (option.group && option.group !== currentGroup) {
      const group = option.group;
      rows.push(
        <FilterMenuRow
          key={`group:${group}`}
          header
          state={filterGroupState(options, value, group)}
          label={groups.find((entry) => entry.key === group)?.label ?? group}
          onToggle={() => onChange(toggleFilterGroup(options, value, group))}
        />,
      );
    }
    currentGroup = option.group;
    rows.push(
      <div key={option.value} className={option.group ? 'pl-4' : undefined}>
        <FilterMenuRow
          state={value.includes(option.value) ? 'checked' : 'unchecked'}
          label={option.label}
          icon={option.icon}
          onToggle={() => onChange(toggleFilterOption(options, value, option.value))}
        />
      </div>,
    );
  }
  return (
    <div
      ref={listRef}
      id={id}
      role="menu"
      aria-label={label}
      aria-orientation="vertical"
      className={cn(
        'w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-gray-200 bg-surface p-1 shadow-pop outline-none sm:w-auto sm:min-w-60 sm:max-w-80',
        className,
      )}
    >
      <FilterMenuRow state={value.length === 0 ? 'checked' : 'unchecked'} label={allLabel} header onToggle={() => onChange([])} />
      <div role="separator" className="my-1 h-px bg-gray-100" />
      {rows}
    </div>
  );
}

export interface FilterMenuProps {
  /** What it filters by, e.g. "Filter by category": the menu's name and the start of the button's. */
  label: string;
  /** The button's text with nothing chosen, and the first row that clears the choice, e.g. "All categories". */
  allLabel: string;
  options: readonly FilterMenuOption[];
  /** Labels for the `group` keys the options use. */
  groups?: readonly FilterMenuGroup[];
  /** The chosen option values; empty means all. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** The button's text for several choices, e.g. `(first, more) => t('filterSummary', { label: first, count: more })`. */
  summary?: (first: string, more: number) => string;
  controlSize?: 'sm' | 'md';
  /** Which edge of the button the menu lines up with from `sm` up; on phones it spans the screen. */
  align?: 'start' | 'end';
  className?: string;
}

/**
 * A select-like button that opens a list of checkable options, for filters
 * that take several values at once. Empty means all; the first row ("All")
 * clears the choice, a group's header ticks or clears the whole group, and
 * ticking a row keeps the menu open. The button names what is chosen ("Rent",
 * "Rent +2", a whole group by its name), counts those names from two, and wears the selected ring
 * while anything is chosen. It shares `ActionMenu`'s popover (`useAnchoredMenu`).
 */
export function FilterMenu({
  label,
  allLabel,
  options,
  groups = [],
  value,
  onChange,
  summary,
  controlSize = 'md',
  align = 'start',
  className,
}: FilterMenuProps) {
  const menu = useAnchoredMenu(align);
  const chosenLabels = filterMenuChosenLabels(options, groups, value);
  const text = filterMenuText(chosenLabels, allLabel, summary);
  const active = value.length > 0;

  return (
    <>
      <button
        {...menu.buttonProps}
        type="button"
        title={text}
        className={cn(
          controlClassName,
          controlSize === 'sm' ? 'h-10' : 'h-11',
          'relative flex items-center gap-2 pr-9 text-left',
          active && cn(selectedClassName, 'hover:border-primary-400', toneClasses.primary.text),
          className,
        )}
      >
        <span className="sr-only">{label}: </span>
        <span className="min-w-0 flex-1 truncate">{text}</span>
        {chosenLabels.length > 1 && <Badge variant="primary" size="sm" aria-hidden="true">{chosenLabels.length}</Badge>}
        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
      </button>
      {menu.mounted && createPortal(
        <FilterMenuList
          listRef={menu.listRef}
          id={menu.menuId}
          label={label}
          allLabel={allLabel}
          options={options}
          groups={groups}
          value={value}
          onChange={onChange}
          className={cn(menu.listClassName, 'max-h-[min(26rem,calc(100dvh-1rem))]')}
        />,
        document.body,
      )}
    </>
  );
}
