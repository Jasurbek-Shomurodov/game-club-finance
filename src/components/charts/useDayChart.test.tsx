import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useDayChart } from './useDayChart';

const rows = [
  { iso: '2026-11-01', value: 1 },
  { iso: '2026-11-02', value: 2 },
  { iso: '2026-11-03', value: 3 },
];

/**
 * Renders a chart's hook as the server does (a desktop: no touch, no narrow
 * window), clicks the day at `index` once, and reports what the hook then holds.
 */
function clickDay(index: number | undefined, onSelectDay?: (iso: string) => void, options?: { detailsOnClick?: boolean }) {
  let clicked = false;
  function Chart() {
    const chart = useDayChart(rows, onSelectDay, options);
    if (!clicked) {
      clicked = true;
      chart.dayClick(chart.points)(index === undefined ? null : { activeTooltipIndex: index });
    }
    return <output>{JSON.stringify({ openDay: chart.openDay, openRow: chart.openRow, clickable: chart.clickable, canOpenReport: !!chart.openDayReport })}</output>;
  }
  const html = renderToStaticMarkup(<Chart />);
  return JSON.parse(html.replace(/<\/?output>/g, '').replace(/&quot;/g, '"')) as {
    openDay: string | null;
    openRow: (typeof rows)[number] | null;
    clickable: boolean;
    canOpenReport: boolean;
  };
}

describe('useDayChart', () => {
  it('hands a clicked day to the host on a desktop and opens no details', () => {
    const onSelectDay = vi.fn();
    const chart = clickDay(1, onSelectDay);
    expect(onSelectDay).toHaveBeenCalledTimes(1);
    expect(onSelectDay).toHaveBeenCalledWith('2026-11-02');
    expect(chart.openDay).toBeNull();
    expect(chart.clickable).toBe(true);
  });

  it('with detailsOnClick opens the clicked day\'s details on a desktop and leaves the host for the details\' button', () => {
    const onSelectDay = vi.fn();
    const chart = clickDay(1, onSelectDay, { detailsOnClick: true });
    expect(onSelectDay).not.toHaveBeenCalled();
    expect(chart.openDay).toBe('2026-11-02');
    expect(chart.openRow).toEqual(rows[1]);
    expect(chart.clickable).toBe(true);
    // "Open day report" in the details still reaches the host.
    expect(chart.canOpenReport).toBe(true);
  });

  it('with detailsOnClick is clickable and opens details even when the day itself cannot be opened', () => {
    const chart = clickDay(2, undefined, { detailsOnClick: true });
    expect(chart.openDay).toBe('2026-11-03');
    expect(chart.clickable).toBe(true);
    expect(chart.canOpenReport).toBe(false);
  });

  it('does nothing on a desktop chart that can open neither', () => {
    const chart = clickDay(0);
    expect(chart.openDay).toBeNull();
    expect(chart.clickable).toBe(false);
  });

  it('opens nothing for a click outside the plot', () => {
    const onSelectDay = vi.fn();
    expect(clickDay(undefined, onSelectDay, { detailsOnClick: true }).openDay).toBeNull();
    expect(clickDay(9, onSelectDay).openDay).toBeNull();
    expect(onSelectDay).not.toHaveBeenCalled();
  });
});
