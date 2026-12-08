import { describe, expect, it } from 'vitest';
import { chartColors } from '@/components/dashboard/ChartCard';
import { SOURCE_COLORS, drillNodeColor, formatCompactAmount, type CompactUnits } from './analysisFormat';

const units: Record<'en' | 'ru' | 'uz', CompactUnits> = {
  en: { thousand: (value) => `${value}K`, million: (value) => `${value}M` },
  ru: { thousand: (value) => `${value} тыс`, million: (value) => `${value} млн` },
  uz: { thousand: (value) => `${value} ming`, million: (value) => `${value} mln` },
};

describe('formatCompactAmount', () => {
  it('shows millions with up to one decimal in the language', () => {
    expect(formatCompactAmount(24_000_000, 'en', units.en)).toBe('24M');
    expect(formatCompactAmount(2_450_000, 'en', units.en)).toBe('2.5M');
    expect(formatCompactAmount(2_450_000, 'ru', units.ru)).toBe('2,5 млн');
    expect(formatCompactAmount(24_000_000, 'uz', units.uz)).toBe('24 mln');
    expect(formatCompactAmount(1_000_000, 'uz', units.uz)).toBe('1 mln');
  });

  it('shows thousands whole', () => {
    expect(formatCompactAmount(610_000, 'en', units.en)).toBe('610K');
    expect(formatCompactAmount(610_400, 'ru', units.ru)).toBe('610 тыс');
    expect(formatCompactAmount(1_500, 'uz', units.uz)).toBe('2 ming');
  });

  it('moves up to millions when the thousands round to a thousand', () => {
    expect(formatCompactAmount(999_400, 'en', units.en)).toBe('999K');
    expect(formatCompactAmount(999_600, 'en', units.en)).toBe('1M');
  });

  it('keeps amounts under a thousand as they are', () => {
    expect(formatCompactAmount(500, 'en', units.en)).toBe('500');
    expect(formatCompactAmount(0, 'en', units.en)).toBe('0');
  });

  it('marks a negative amount with a minus sign', () => {
    expect(formatCompactAmount(-2_000_000, 'en', units.en)).toBe('−2M');
    expect(formatCompactAmount(Number.NaN, 'en', units.en)).toBe('0');
  });
});

describe('SOURCE_COLORS', () => {
  it('draws each business in its own colour', () => {
    expect(SOURCE_COLORS.computers).toBe(chartColors.club);
    expect(SOURCE_COLORS.playstation).toBe(chartColors.playstation);
    expect(SOURCE_COLORS.bar).toBe(chartColors.bar);
  });

  it('never puts the bar orange beside warning yellow, and keeps debts apart from the red shortfall', () => {
    const colors = Object.values(SOURCE_COLORS);
    expect(colors).not.toContain(chartColors.warning);
    expect(SOURCE_COLORS.debts).not.toBe(SOURCE_COLORS.shortfall);
    expect(SOURCE_COLORS.debts).toBe('rgb(var(--c-viz-7))');
    expect(new Set(colors).size).toBe(colors.length);
  });
});

describe('drillNodeColor', () => {
  const colors = { rent: 'rgb(var(--c-viz-1))', seventh: 'rgb(var(--c-viz-7))' };

  it('keeps debts wine and greys a category that would share it in the same Sankey', () => {
    expect(drillNodeColor('debts', 0, colors, true)).toBe(SOURCE_COLORS.debts);
    expect(drillNodeColor('seventh', 6, colors, true)).toBe(chartColors.gray);
    // A position-only node in the seventh slot is grey too.
    expect(drillNodeColor('unnamed', 6, {}, true)).toBe(chartColors.gray);
    expect(drillNodeColor('rent', 0, colors, true)).toBe('rgb(var(--c-viz-1))');
  });

  it('leaves the seventh category its wine when debts are not drawn', () => {
    expect(drillNodeColor('seventh', 6, colors)).toBe('rgb(var(--c-viz-7))');
    expect(drillNodeColor('unnamed', 6, {})).toBe('rgb(var(--c-viz-7))');
  });
});
