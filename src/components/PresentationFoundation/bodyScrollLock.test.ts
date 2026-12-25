import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lockBodyScroll } from './bodyScrollLock';

describe('lockBodyScroll', () => {
  const style = { overflow: '' };

  beforeEach(() => {
    style.overflow = '';
    vi.stubGlobal('document', { body: { style } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('holds the page while one overlay is open and gives its own overflow back', () => {
    style.overflow = 'clip';
    const release = lockBodyScroll();
    expect(style.overflow).toBe('hidden');
    release();
    expect(style.overflow).toBe('clip');
  });

  it('holds the page until the outer overlay goes, when the inner one closes first', () => {
    const outer = lockBodyScroll();
    const inner = lockBodyScroll();
    inner();
    expect(style.overflow).toBe('hidden');
    outer();
    expect(style.overflow).toBe('');
  });

  it('lets the page scroll again when the outer overlay goes first (the page is left)', () => {
    const outer = lockBodyScroll();
    const inner = lockBodyScroll();
    outer();
    expect(style.overflow).toBe('hidden');
    inner();
    expect(style.overflow).toBe('');
  });

  it('counts a release once, so a second call never frees the page under another overlay', () => {
    const outer = lockBodyScroll();
    const inner = lockBodyScroll();
    inner();
    inner();
    expect(style.overflow).toBe('hidden');
    outer();
    outer();
    expect(style.overflow).toBe('');
    // The count is back at none: the next overlay locks and frees the page as the first did.
    const next = lockBodyScroll();
    expect(style.overflow).toBe('hidden');
    next();
    expect(style.overflow).toBe('');
  });
});
