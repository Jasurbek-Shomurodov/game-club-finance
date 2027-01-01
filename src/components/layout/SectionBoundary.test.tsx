import { Component, act, useEffect, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';

/** SHELL-R65. The repo has no DOM test environment: what is on screen is what was drawn last. */
const mocks = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: mocks.report }));
import { SectionBoundary } from './SectionBoundary';

const failure = new RangeError('Maximum call stack size exceeded');
let broken: boolean;
let drawn: string[];
let set: (key: number) => void;
const onError = vi.fn();
const Draw = ({ name }: { name: string }) => { drawn.push(name); return null; };

/** Two of them in the section: both fail in one go. */
function Part() {
  if (broken) throw failure;
  return <Draw name="section" />;
}

function Host() {
  const [key, setKey] = useState(0);
  useEffect(() => { set = (next) => act(() => setKey(next)); }, []);
  return (
    <>
      <SectionBoundary section="glance" resetKey={key} fallback={<Draw name="note" />} onError={onError}>
        {() => <><Part /><Part /></>}
      </SectionBoundary>
      <Draw name="rest" />
    </>
  );
}

beforeEach(() => {
  stubFakeDom();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.report.mockReset();
  onError.mockReset();
  broken = false;
  drawn = [];
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('SectionBoundary', () => {
  it('draws the section, and the rest with a note and one record when it fails', async () => {
    await mountFake(<Host />);
    expect(new Set(drawn)).toEqual(new Set(['section', 'rest']));
    expect(mocks.report).not.toHaveBeenCalled();

    broken = true;
    drawn = [];
    await mountFake(<Host />);
    expect(new Set(drawn)).toEqual(new Set(['note', 'rest']));
    expect(mocks.report.mock.calls).toEqual([['page', failure, 'glance']]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('tries again when resetKey changes, and only then', async () => {
    broken = true;
    await mountFake(<Host />);
    broken = false;
    drawn = [];
    set(0);
    expect(drawn).not.toContain('section');
    set(1);
    expect(drawn.at(-1)).toBe('section');
    expect(mocks.report).toHaveBeenCalledTimes(1);
  });

  it('fails once, not for ever, when the new resetKey is what breaks it', async () => {
    await mountFake(<Host />);
    broken = true;
    set(1);
    expect(mocks.report).toHaveBeenCalledTimes(1);
    drawn = [];
    set(2);
    expect(drawn).toContain('note');
    expect(mocks.report).toHaveBeenCalledTimes(2);
  });

  it('records a part that has no name in the record, and keeps the rest when the note fails as well', async () => {
    broken = true;
    await mountFake(<><SectionBoundary section={null} fallback={<Part />}>{() => <Part />}</SectionBoundary><Draw name="rest" /></>);
    expect(drawn).toContain('rest');
    expect(mocks.report.mock.calls).toEqual([['page', failure, null]]);
  });

  it('has the placeholder in a page drawn by the server, and nothing where there is no section', () => {
    const html = (children: (() => ReactNode) | null) => renderToStaticMarkup(
      <SectionBoundary section={null} className="sm:w-56" placeholder={<i />}>{children}</SectionBoundary>,
    );
    expect(html(() => <b />)).toBe('<div class="section-box empty:hidden sm:w-56"><i></i></div>');
    expect(html(null)).toBe('<div class="section-box empty:hidden sm:w-56"></div>');
  });
});

/** The route's error card: an error it gets has taken the page down. */
class Route extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Draw name="route error card" /> : this.props.children; }
}

describe('SectionBoundary, when the page itself refuses the nodes', () => {
  /** Tags whose nodes cannot be put into, or taken out of, the page. */
  let refused: { put: string[]; take: string[] };
  type Box = { tagName: string; className?: string; textContent: string };
  /** The box each tag was last put into, and how often it was tried. */
  let holder: Record<string, Box>;
  let tries: Record<string, number>;

  beforeEach(() => {
    refused = { put: [], take: [] };
    holder = {};
    tries = {};
    const create = document.createElement.bind(document);
    (document as { createElement: unknown }).createElement = (tag: string) => {
      const node = create(tag);
      const put = (child: Box) => {
        tries[child.tagName] = (tries[child.tagName] ?? 0) + 1;
        if (refused.put.includes(child.tagName)) throw failure;
        holder[child.tagName] = node as unknown as Box;
        return child;
      };
      // Who refuses a node refuses the box that holds it too.
      const take = (child: Box) => { if (refused.take.some((name) => name === child.tagName || holder[name] === child)) throw failure; return child; };
      return Object.assign(node, { appendChild: put, insertBefore: put, removeChild: take });
    };
  });

  let show: (shown: 'loading' | 'cards' | 'table') => void;
  /** As Closing Stock has them: the table takes the cards' place when they fail. */
  function Page({ start }: { start: 'loading' | 'cards' }) {
    const [asked, setShown] = useState<'loading' | 'cards' | 'table'>(start);
    const [cardsFailed, setCardsFailed] = useState(false);
    useEffect(() => { show = (next) => act(() => setShown(next)); }, []);
    const shown = asked === 'cards' && cardsFailed ? 'table' : asked;
    return (
      <Route>
        <SectionBoundary section="cards" loading={shown === 'loading' && <i />} onError={() => setCardsFailed(true)}>
          {shown === 'cards' ? () => <ul><Draw name="cards" /></ul> : null}
        </SectionBoundary>
        <SectionBoundary section="table" fallback={<Draw name="note" />}>
          {shown === 'table' ? () => <table><Draw name="table" /></table> : null}
        </SectionBoundary>
        <Draw name="rest" />
      </Route>
    );
  }
  const sections = () => mocks.report.mock.calls.map(([, , section]) => section);

  it.each(['loading', 'cards'] as const)('catches what cannot be put into the page, opened on %s', async (start) => {
    refused.put = ['UL'];
    await mountFake(<Page start={start} />);
    if (start === 'loading') show('cards');
    expect(drawn).toContain('table');
    expect(drawn).not.toContain('note');
    expect(drawn).not.toContain('route error card');
    expect(mocks.report.mock.calls).toEqual([['page', failure, 'cards']]);
  });

  it('catches the same of what takes its place', async () => {
    refused.put = ['UL', 'TABLE'];
    await mountFake(<Page start="loading" />);
    show('cards');
    expect(drawn).toContain('note');
    expect(drawn).not.toContain('route error card');
    expect(sections()).toEqual(['cards', 'table']);
  });

  it('puts a note the page refuses in once, and leaves nothing in its place', async () => {
    refused.put = ['TABLE', 'B'];
    await mountFake(
      <Route>
        <SectionBoundary section="table" fallback={<b />}>{() => <table />}</SectionBoundary>
        <Draw name="rest" />
      </Route>,
    );
    expect(tries.B).toBe(1);
    expect(drawn).not.toContain('route error card');
    expect(sections()).toEqual(['table']);
  });

  it('catches a skeleton that cannot be taken out, and empties its box', async () => {
    await mountFake(<Page start="loading" />);
    const failed = holder.I;
    failed.textContent = 'left behind';
    refused.take = ['I'];
    show('cards');
    expect(drawn).toContain('table');
    expect(drawn).not.toContain('route error card');
    expect(sections()).toEqual(['cards']);
    expect(failed.textContent).toBe('');
  });

  it('catches a section that cannot be taken out, and tries it when it is shown again', async () => {
    await mountFake(<Page start="cards" />);
    refused.take = ['UL'];
    show('table');
    expect(sections()).toEqual(['cards']);
    expect(drawn).toContain('table');
    expect(drawn).not.toContain('route error card');
  });
});
