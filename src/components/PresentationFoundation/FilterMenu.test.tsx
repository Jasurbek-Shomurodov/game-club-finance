import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  FilterMenu,
  FilterMenuList,
  filterGroupState,
  filterMenuChosenLabels,
  filterMenuText,
  toggleFilterGroup,
  toggleFilterOption,
  type FilterMenuGroup,
  type FilterMenuOption,
} from './FilterMenu';

const groups: FilterMenuGroup[] = [{ key: 'in', label: 'Income' }, { key: 'out', label: 'Expenses' }];
const options: FilterMenuOption[] = [
  { value: 'income', label: 'Daily income', group: 'in' },
  { value: 'debt', label: 'Debt payment', group: 'in' },
  { value: 'exchange', label: 'Exchanges' },
  { value: 'rent', label: 'Rent', group: 'out' },
  { value: 'salary', label: 'Salary', group: 'out' },
  { value: 'internet', label: 'Internet', group: 'out' },
];

describe('FilterMenu choices', () => {
  it('ticks and unticks one option, kept in list order', () => {
    expect(toggleFilterOption(options, [], 'salary')).toEqual(['salary']);
    expect(toggleFilterOption(options, ['salary'], 'rent')).toEqual(['rent', 'salary']);
    expect(toggleFilterOption(options, ['rent', 'salary'], 'rent')).toEqual(['salary']);
  });

  it('treats every option ticked as all', () => {
    expect(toggleFilterOption(options, ['income', 'debt', 'exchange', 'rent', 'salary'], 'internet')).toEqual([]);
    expect(toggleFilterGroup(options, ['income', 'debt', 'exchange'], 'out')).toEqual([]);
  });

  it('reads a group as checked, mixed or unchecked, and its header fills or clears it', () => {
    expect(filterGroupState(options, [], 'out')).toBe('unchecked');
    expect(filterGroupState(options, ['rent'], 'out')).toBe('mixed');
    expect(filterGroupState(options, ['rent', 'salary', 'internet'], 'out')).toBe('checked');
    expect(toggleFilterGroup(options, ['rent'], 'out')).toEqual(['rent', 'salary', 'internet']);
    expect(toggleFilterGroup(options, ['exchange', 'rent', 'salary', 'internet'], 'out')).toEqual(['exchange']);
    expect(toggleFilterGroup(options, [], 'in')).toEqual(['income', 'debt']);
  });

  it('names a whole group by its label and counts the rest', () => {
    expect(filterMenuChosenLabels(options, groups, [])).toEqual([]);
    expect(filterMenuChosenLabels(options, groups, ['rent', 'salary', 'internet'])).toEqual(['Expenses']);
    expect(filterMenuChosenLabels(options, groups, ['debt', 'rent', 'salary', 'internet'])).toEqual(['Debt payment', 'Expenses']);
    expect(filterMenuText([], 'All categories')).toBe('All categories');
    expect(filterMenuText(['Rent'], 'All categories')).toBe('Rent');
    expect(filterMenuText(['Rent', 'Salary', 'Internet'], 'All categories')).toBe('Rent +2');
    expect(filterMenuText(['Rent', 'Salary'], 'All', (first, more) => `${first} and ${more} more`)).toBe('Rent and 1 more');
  });
});

describe('FilterMenu', () => {
  it('is a closed menu button named by what it filters and what is chosen', () => {
    const all = renderToStaticMarkup(<FilterMenu label="Filter by category" allLabel="All categories" options={options} groups={groups} value={[]} onChange={() => undefined} />);
    expect(all).toContain('aria-haspopup="menu"');
    expect(all).toContain('aria-expanded="false"');
    expect(all).toContain('Filter by category: </span>');
    expect(all).toContain('All categories');
    expect(all).not.toContain('ring-primary-400');
    expect(all).not.toContain('role="menu"');

    const some = renderToStaticMarkup(<FilterMenu label="Filter by category" allLabel="All categories" options={options} groups={groups} value={['exchange', 'rent']} onChange={() => undefined} />);
    expect(some).toContain('Exchanges +1');
    expect(some).toContain('ring-primary-400');
    // The count badge from two choices.
    expect(some).toMatch(/rounded-full[^>]*>2<\/span>/);

    // A whole group is one name: no badge for it alone, and it counts once beside another choice.
    const group = renderToStaticMarkup(<FilterMenu label="Filter" allLabel="All" options={options} groups={groups} value={['rent', 'salary', 'internet']} onChange={() => undefined} />);
    expect(group).toContain('>Expenses</span>');
    expect(group).not.toMatch(/rounded-full/);
    const groupAndOne = renderToStaticMarkup(<FilterMenu label="Filter" allLabel="All" options={options} groups={groups} value={['exchange', 'rent', 'salary', 'internet']} onChange={() => undefined} />);
    expect(groupAndOne).toMatch(/rounded-full[^>]*>2<\/span>/);
  });

  it('lists checkable rows with an All row, group headers in a mixed state, and 40px targets', () => {
    const html = renderToStaticMarkup(
      <FilterMenuList label="Filter by category" allLabel="All categories" options={options} groups={groups} value={['rent', 'income', 'debt']} onChange={() => undefined} />,
    );
    const rows = html.match(/<button[^>]*role="menuitemcheckbox"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    // All, Income header, 2 income, Exchanges, Expenses header, 3 expenses.
    expect(rows).toHaveLength(9);
    for (const row of rows) expect(row).toContain('min-h-10');
    const state = (label: string) => rows.find((row) => row.includes(`>${label}</span>`))?.match(/aria-checked="([^"]+)"/)?.[1];
    expect(state('All categories')).toBe('false');
    expect(state('Income')).toBe('true');
    expect(state('Expenses')).toBe('mixed');
    expect(state('Rent')).toBe('true');
    expect(state('Salary')).toBe('false');
    expect(html).toContain('role="menu"');
    expect(html).toContain('aria-label="Filter by category"');

    const none = renderToStaticMarkup(
      <FilterMenuList label="Filter" allLabel="All categories" options={options} groups={groups} value={[]} onChange={() => undefined} />,
    );
    expect(none).toMatch(/aria-checked="true"[^>]*>[\s\S]*?All categories/);
  });
});
