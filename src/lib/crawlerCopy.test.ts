import { describe, expect, it } from 'vitest';
import { hasPageCopy, isCrawler, PAGE_COPY_PATH, pageCopyPath, parsePageCopyPath } from './crawlerCopy';

describe('stored page copies for crawlers', () => {
  it('knows crawlers and link previewers from people', () => {
    for (const agent of ['Mozilla/5.0 (compatible; GPTBot/1.4)', 'meta-externalagent/1.1', 'facebookexternalhit/1.1', 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'TelegramBot (like TwitterBot)', 'CCBot/2.0', 'Mozilla/5.0 (compatible; Bytespider)']) {
      expect(isCrawler(agent), agent).toBe(true);
    }
    for (const agent of [null, '', 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0 Safari/537.36', 'Mozilla/5.0 (Linux; Android 9; CUBOT X19) Chrome/143.0 Mobile Safari/537.36']) {
      expect(isCrawler(agent), String(agent)).toBe(false);
    }
  });

  it('covers the public pages only', () => {
    for (const path of ['/', '/prices', '/privacy', '/club/square', '/brand/pixel-gaming']) expect(hasPageCopy(path), path).toBe(true);
    for (const path of ['/dashboard', '/robots.txt', '/sitemap.xml', '/club/a/b', '/club/', '/api/mcp', '//evil.example']) expect(hasPageCopy(path), path).toBe(false);
  });

  it('keeps the address language apart from the preferred one and drops every other parameter', () => {
    const read = (path: string, search: string, accept: string | null) => parsePageCopyPath(pageCopyPath(path, new URLSearchParams(search), accept).slice(PAGE_COPY_PATH.length + 1).split('/'));
    expect(read('/club/x', 'lang=uz&utm=1', 'en')).toEqual({ path: '/club/x', addressLocale: 'uz', locale: 'uz' });
    expect(read('/club/x', 'q=1', 'en-US')).toEqual({ path: '/club/x', addressLocale: null, locale: 'en' });
    expect(read('/', '', null)).toEqual({ path: '/', addressLocale: null, locale: 'ru' });
    expect(parsePageCopyPath(['ru', 'dashboard'])).toBeNull();
    expect(parsePageCopyPath(['auto-xx'])).toBeNull();
  });
});
