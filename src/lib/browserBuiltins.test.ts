import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { KEEP_BROWSER_BUILTINS_SCRIPT } from './browserBuiltins';

/** A browser page of its own, with the one thing the script needs of a document: an empty frame. */
function openPage(before = '', frameScript = '') {
  const frames: { removed: boolean }[] = [];
  const page = vm.createContext({
    document: {
      documentElement: { appendChild: () => undefined },
      createElement: () => {
        const frame = { style: {}, removed: false, contentWindow: vm.runInNewContext(`${frameScript}; globalThis`), remove() { frame.removed = true; } };
        frames.push(frame);
        return frame;
      },
    },
  });
  const run = (code: string) => vm.runInContext(code, page) as unknown;
  run(before);
  run(KEEP_BROWSER_BUILTINS_SCRIPT);
  return { run, frames };
}
const LOOP = 'function getOwnPropertyDescriptor(target, key) { return getOwnPropertyDescriptor(target, key); }';
const read = (owner = 'Object') => `${owner}.getOwnPropertyDescriptor({ total: 5 }, 'total').value`;

describe('KEEP_BROWSER_BUILTINS_SCRIPT (SHELL-R66)', () => {
  it('keeps the browser\'s function through a later replacement, which neither fails nor takes effect', () => {
    const { run, frames } = openPage();
    for (const owner of ['Object', 'Reflect']) {
      run(`'use strict'; { ${LOOP}; ${owner}.getOwnPropertyDescriptor = getOwnPropertyDescriptor; }`);
      expect(run(read(owner))).toBe(5);
      expect(() => run(`Object.defineProperty(${owner}, 'getOwnPropertyDescriptor', { value: 1 })`)).toThrow();
      expect(run(read(owner))).toBe(5);
    }
    // Nothing was replaced before the page opened, so no frame was needed.
    expect(frames).toHaveLength(0);
  });

  it('puts the browser\'s function back when it was replaced before the page\'s own scripts', () => {
    for (const replaced of ['Object', 'Reflect']) {
      const { run, frames } = openPage(`{ ${LOOP}; ${replaced}.getOwnPropertyDescriptor = getOwnPropertyDescriptor; }`);
      expect(run(read('Object'))).toBe(5);
      expect(run(read('Reflect'))).toBe(5);
      expect(frames.map((frame) => frame.removed)).toEqual([true]);
    }
  });

  it('uses the one on Reflect when the empty frame was reached too', () => {
    const loop = `{ ${LOOP}; Object.getOwnPropertyDescriptor = getOwnPropertyDescriptor; }`;
    const { run } = openPage(loop, loop);
    expect(run(read())).toBe(5);
    expect(run("Object.getOwnPropertyDescriptor('four', 'length').value")).toBe(4);
    expect(() => run('Object.getOwnPropertyDescriptor(null, 1)')).toThrow();
  });

  it('works when Object and Reflect are both replaced, in the empty frame too', () => {
    const loops = `{ ${LOOP}; Object.getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor = getOwnPropertyDescriptor; }`;
    const { run } = openPage(loops, loops);
    for (const owner of ['Object', 'Reflect']) {
      expect(run(read(owner))).toBe(5);
      run(`${owner}.getOwnPropertyDescriptor = null`);
      expect(run(read(owner))).toBe(5);
    }
    expect(run("Object.getOwnPropertyDescriptor({}, 'missing')")).toBeUndefined();
    expect(() => run('Object.getOwnPropertyDescriptor(null, 1)')).toThrow();
  });

  it('sees through a replacement that hides behind a proxy or claims to be native code', () => {
    const proxy = `{ ${LOOP}; Object.getOwnPropertyDescriptor = new Proxy(Object.getOwnPropertyDescriptor, { apply: (fn, self, args) => getOwnPropertyDescriptor(...args) }); }`;
    const claim = 'Function.prototype.toString = function () { return "function getOwnPropertyDescriptor() { [native code] }"; };';
    const written = `{ ${LOOP}; Object.getOwnPropertyDescriptor = getOwnPropertyDescriptor; ${claim} }`;
    // Written as a method it has no prototype either: only calling it tells.
    const method = `{ const loop = { getOwnPropertyDescriptor(target, key) { return loop.getOwnPropertyDescriptor(target, key); } }; Object.getOwnPropertyDescriptor = loop.getOwnPropertyDescriptor; ${claim} }`;
    for (const before of [proxy, written, method]) expect(openPage(before).run(read())).toBe(5);
  });

  it('leaves the page as it is when the original cannot be found', () => {
    const own = 'Object.getOwnPropertyDescriptor = () => ({ value: 7 }); Reflect.getOwnPropertyDescriptor = () => ({ value: 7 }); Object.getOwnPropertyDescriptors = () => ({ total: { value: 7 } });';
    const { run } = openPage(own, own);
    expect(run(read())).toBe(7);
  });
});
