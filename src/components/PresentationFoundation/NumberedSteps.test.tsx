import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NumberedSteps, stepNumber, stepState } from './NumberedSteps';

const steps = [{ label: 'Amount' }, { label: 'Method' }, { label: 'Check' }];

describe('NumberedSteps', () => {
  it('numbers steps with two digits and places each against the current one', () => {
    expect(stepNumber(0)).toBe('01');
    expect(stepNumber(11)).toBe('12');
    expect([0, 1, 2].map((index) => stepState(index, 1))).toEqual(['done', 'current', 'next']);
  });

  it('is an ordered list that marks the current step', () => {
    const html = renderToStaticMarkup(<NumberedSteps steps={steps} current={1} label="Entry" />);
    expect(html).toMatch(/^<ol aria-label="Entry"/);
    expect(html.match(/<li/g)).toHaveLength(3);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toMatch(/<li aria-current="step"[^>]*>.*02.*Method/);
    expect(html).toContain('01');
    expect(html).toContain('03');
    // Only the current line grows in; the passed one is already drawn.
    expect(html.match(/grow-x/g)).toHaveLength(1);
    expect(html.match(/bg-gray-950/g)).toHaveLength(2);
    expect(html).not.toContain('<button');
  });

  it('lets a person go back to a passed step, never forward', () => {
    const html = renderToStaticMarkup(<NumberedSteps steps={steps} current={1} onSelect={() => undefined} />);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toMatch(/<button type="button"[^>]*>.*01.*Amount/);
  });
});
