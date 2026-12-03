import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { CurrencyInput, DecimalInput, Input, Textarea } from './Field';
import { SearchInput } from './SearchInput';
import { Stepper } from './Stepper';

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ common: { clearSearch: 'Clear search' } }}>{node}</NextIntlClientProvider>,
  );

const control = (html: string) => html.match(/<(input|textarea)[^>]*>/)?.[0] ?? '';

const OFF = ['autoComplete="off"', 'autoCorrect="off"', 'autoCapitalize="off"', 'spellcheck="false"'];

describe('typed fields', () => {
  it.each([
    ['Input', <Input key="i" value="" readOnly />],
    ['Textarea', <Textarea key="t" value="" readOnly />],
    ['CurrencyInput', <CurrencyInput key="c" value="" onValueChange={() => undefined} />],
    ['DecimalInput', <DecimalInput key="d" value="" onValueChange={() => undefined} />],
    ['SearchInput', <SearchInput key="s" value="" onChange={() => undefined} label="Search" />],
    ['Stepper', <Stepper key="st" value="1" onChange={() => undefined} onStep={() => undefined} label="Qty" decreaseLabel="-" increaseLabel="+" />],
  ])('%s has no autocorrect, capitalisation, spellcheck or suggestions', (_name, node) => {
    const html = control(render(node));
    for (const attribute of OFF) expect(html).toContain(attribute);
  });

  it('lets a sign-in field ask the browser for its saved entry', () => {
    const html = control(render(<Input type="email" autoComplete="email" value="" readOnly />));
    expect(html).toContain('autoComplete="email"');
    expect(html).not.toContain('autoComplete="off"');
    expect(html).toContain('autoCorrect="off"');
  });
});
