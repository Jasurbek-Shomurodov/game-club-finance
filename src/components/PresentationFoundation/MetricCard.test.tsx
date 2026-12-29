import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { PackageMinus } from 'lucide-react';
import messages from '@/messages/en.json';
import { AmountCard, MetricCard, StatTile, StatTileRow } from './MetricCard';

const render = (element: ReactElement) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>,
);

describe('tappable cards', () => {
  it('renders a figure with a link as a link to its details', () => {
    const html = render(<MetricCard label="Total loss" value="726 046" href="/reports?view=writeOffs" />);
    expect(html).toMatch(/^<a [^>]*href="\/reports\?view=writeOffs"/);
    expect(html).toContain('Total loss');
  });

  it('renders a figure with an action as a button', () => {
    const html = render(<StatTile label="Shortage" value="0" onClick={() => undefined} />);
    expect(html).toMatch(/^<button type="button"/);
  });

  it('starts a metric card at the top when its row stretches it, link or button', () => {
    for (const target of [{ href: '/reports' }, { onClick: () => undefined }]) {
      const html = render(<MetricCard label="Collected" value="1" {...target} />);
      const classes = html.match(/^<(?:a|button) [^>]*class="([^"]*)"/)?.[1].split(' ');
      expect(classes).toEqual(expect.arrayContaining(['flex', 'flex-col', 'justify-start']));
      expect(classes).not.toContain('block');
    }
  });

  it('draws muted detail lines under a tile\'s value', () => {
    const html = render(<StatTile label="With the admin" value="328 000" detail={<span>Game Club 280 000</span>} onClick={() => undefined} />);
    expect(html).toContain('Game Club 280 000');
    expect(html.indexOf('328 000')).toBeLessThan(html.indexOf('Game Club 280 000'));
  });

  it('moves a tile\'s own tap to its head when its rows open things of their own', () => {
    const html = render(
      <StatTile
        label="With the admin"
        value="328 000"
        onClick={() => undefined}
        rows={(
          <>
            <StatTileRow label="Game Club" value="280 000" />
            <StatTileRow label="Cash" value="200 000" ariaLabel="Cash · With the admin" onClick={() => undefined} />
            <StatTileRow label="Card" value="80 000" href="/collected" nested />
          </>
        )}
      />,
    );
    // A plain box holding the head button and the rows side by side: no button inside a button.
    expect(html).toMatch(/^<div /);
    expect(html).toMatch(/<button type="button"[^>]*>.*With the admin.*328 000.*<\/button><div/);
    expect(html).toContain('<button type="button" aria-label="Cash · With the admin"');
    expect(html).toMatch(/<a [^>]*href="\/collected"/);
    expect(html.match(/<button\b/g)).toHaveLength(2);
    expect(html.indexOf('Game Club')).toBeLessThan(html.indexOf('<button type="button" aria-label="Cash'));
    expect(html).toContain('pl-3');
  });

  it('moves a metric card\'s own link to its head when its rows open things of their own', () => {
    const html = render(
      <MetricCard label="Cost of goods" value="75 000" href="/financial-analysis" rows={<StatTileRow label="Charged to staff" value="−25 000" href="/write-offs" />} />,
    );
    // A box, not a link: the head links to the figure's records and the row to its own, side by side.
    expect(html).toMatch(/^<div /);
    expect(html).toContain('href="/financial-analysis"');
    expect(html).toContain('href="/write-offs"');
    expect(html).not.toMatch(/<a[^>]*href="\/financial-analysis"(?:(?!<\/a>)[\s\S])*<a /);
    // Without rows the card stays one link.
    expect(render(<MetricCard label="Cost of goods" value="75 000" href="/financial-analysis" />)).toMatch(/^<a /);
  });

  it('colours a tile\'s or a line\'s icon with its accent and leaves the figure in its own tone', () => {
    const tile = render(<StatTile label="Collected" value="2 867 000" icon={PackageMinus} accent="success" />);
    expect(tile).toMatch(/<svg[^>]*class="[^"]*text-success-600/);
    expect(tile).toContain('text-gray-950');
    const line = render(<StatTileRow label="Bar till" value="842 001" icon={PackageMinus} accent="bar" />);
    expect(line).toMatch(/<svg[^>]*class="[^"]*text-orange-600/);
    expect(render(<StatTileRow label="Cash" value="1" icon={PackageMinus} />)).toMatch(/<svg[^>]*class="[^"]*text-gray-400/);
  });

  it('keeps a figure without a target a plain box', () => {
    const html = render(<MetricCard label="Expired" value="0" />);
    expect(html).toMatch(/^<div /);
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('<button');
  });

  it('holds the place of every helper line while a metric card loads', () => {
    const lines = (html: string) => html.match(/\bh-3\b/g)?.length;
    expect(lines(render(<MetricCard label="Expired" value="0" loading />))).toBe(1);
    expect(lines(render(<MetricCard label="Bar money now" value="0" loading helperLines={2} />))).toBe(2);
  });

  it('links an amount card', () => {
    const html = render(<AmountCard label="Bar sales" amount={1_000_000} icon={PackageMinus} href="/bar-money-details?from=2026-11-01" />);
    expect(html).toMatch(/^<a [^>]*href="\/bar-money-details/);
    expect(html).toContain('1');
  });

  it('tints the icon tile with a business accent while the figure stays ink', () => {
    const club = render(<AmountCard label="Game Club income" amount={1_000_000} icon={PackageMinus} accent="club" />);
    expect(club).toContain('bg-accent-50 text-accent-600');
    expect(club).not.toContain('text-success-600');
    expect(render(<MetricCard label="PlayStation" value="0" icon={PackageMinus} accent="playstation" />)).toContain('bg-pink-50 text-pink-600');
  });

  it('draws the sparkline in the business colour, not in the figure tone', () => {
    const bar = render(<AmountCard label="Bar sales" amount={1_000_000} icon={PackageMinus} accent="bar" tone="success" sparkline={[1, 2, 3]} />);
    expect(bar).toMatch(/<svg[^>]*class="[^"]*text-orange-600/);
    expect(bar).not.toMatch(/<svg[^>]*class="[^"]*text-success-600/);
    const plain = render(<AmountCard label="Income" amount={1_000_000} icon={PackageMinus} tone="success" sparkline={[1, 2, 3]} />);
    expect(plain).toMatch(/<svg[^>]*class="[^"]*text-success-600/);
  });

  it('shows an unknown amount as a muted dash, never as 0', () => {
    const html = render(<AmountCard label="In the reserve" amount={null} icon={PackageMinus} sparkline={[1, 2, 3]} />);
    expect(html).toContain('—');
    expect(html).toContain('text-gray-500');
    expect(html).not.toContain('opacity="0.12"');
    expect(html).not.toMatch(/>0</);
  });
});
