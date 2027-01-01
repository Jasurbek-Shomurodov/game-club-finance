import { Component, act, useEffect, useState, type ReactNode } from 'react';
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
  let boxes: Box[];

  beforeEach(() => {
    refused = { put: [], take: [] };
    boxes = [];
    const create = document.createElement.bind(document);
    (document as { createElement: unknown }).createElement = (tag: string) => {
      const put = (child: Box) => { if (refused.put.includes(child.tagName)) throw failure; return child; };
      const take = (child: Box) => { if (refused.take.includes(child.tagName)) throw failure; return child; };
      const node = Object.assign(create(tag), { appendChild: put, insertBefore: put, removeChild: take });
      if (tag === 'div') boxes.push(node as unknown as Box);
      return node;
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

  it('catches a skeleton that cannot be taken out, and empties its box', async () => {
    await mountFake(<Page start="loading" />);
    for (const box of boxes) box.textContent = 'left behind';
    refused.take = ['I'];
    show('cards');
    expect(drawn).toContain('table');
    expect(drawn).not.toContain('route error card');
    expect(sections()).toEqual(['cards']);
    expect(boxes.filter((box) => box.textContent === '')).toHaveLength(1);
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
