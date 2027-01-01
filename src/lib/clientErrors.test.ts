import { describe, expect, it } from 'vitest';
import { buildClientErrorRecord } from './clientErrors';

const HASH = '0123456789abcdef';
const HOST = 'https://admin.pixelgaming.uz/_next/static/chunks';
const AGENTS = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.3650.66',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
  yandex: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 YaBrowser/25.12.1.100.00 Mobile Safari/537.36',
};
const at = (path: string, userAgent = AGENTS.chrome) => ({ path, userAgent });
const thrown = (fields: Record<string, unknown>) => Object.assign(new Error(String(fields.message ?? '')), fields);

describe('buildClientErrorRecord', () => {
  it('names the file of a chart that did not load', () => {
    const url = `${HOST}/2925.${HASH}.js?dpl=dpl_Ab12`;
    const error = thrown({
      name: 'ChunkLoadError', message: `Loading chunk 2925 failed.\n(error: ${url})`, request: url,
      stack: `ChunkLoadError: Loading chunk 2925 failed.\n(error: ${url})\n    at r.f.j (${HOST}/webpack-${HASH}.js?dpl=dpl_Ab12:1:3345)\n    at Array.reduce (<anonymous>)`,
    });
    const record = {
      source: 'chart', page: '/closing-stock', name: 'ChunkLoadError', digest: null, chunk: `2925.${HASH}.js`,
      frames: [`webpack-${HASH}.js:1:3345`], browser: 'Chrome 143, Windows',
    };
    expect(buildClientErrorRecord('chart', error, at('/closing-stock'))).toEqual(record);
    // Without `request` the name is taken from webpack's own message, and only from there.
    expect(buildClientErrorRecord('chart', Object.assign(error, { request: undefined }), at('/closing-stock'))).toEqual(record);
    expect(buildClientErrorRecord('chart', Object.assign(error, { name: 'TypeError' }), at('/closing-stock')).chunk).toBeNull();
  });

  const chromeStack = `TypeError: x is not a function\n    at ef (${HOST}/app/(dashboard)/salaries/employees/%5BemployeeId%5D/page-${HASH}.js:1:204)\n    at async ${HOST}/4bd1b696-${HASH}.js:12:99`;
  const geckoStack = `ef@${HOST}/app/(dashboard)/salaries/employees/%5BemployeeId%5D/page-${HASH}.js:1:204\n@${HOST}/4bd1b696-${HASH}.js:12:99`;
  it.each([
    ['Chrome', AGENTS.chrome, chromeStack, 'Chrome 143, Windows'],
    ['Edge', AGENTS.edge, chromeStack, 'Edge 143, Windows'],
    ['Yandex', AGENTS.yandex, chromeStack, 'Yandex 25, Android'],
    ['Safari', AGENTS.safari, `${geckoStack}\n[native code]`, 'Safari 26, macOS'],
    ['Safari on iPhone', AGENTS.iphone, geckoStack, 'Safari 26, iOS'],
    ['Firefox', AGENTS.firefox, `${geckoStack}\n`, 'Firefox 146, Linux'],
  ])('reads a stack of %s', (_name, userAgent, stack, browser) => {
    const record = buildClientErrorRecord('page', thrown({ name: 'TypeError', message: 'x is not a function', stack }), at('/reports', userAgent));
    expect(record).toMatchObject({ name: 'TypeError', chunk: null, browser, frames: [`page-${HASH}.js:1:204`, `4bd1b696-${HASH}.js:12:99`] });
  });

  it('lets no message, query string, id, e-mail address, amount or foreign address through', () => {
    const secrets = ['Alisher', 'ali@example.com', '998901234567', '1500000', '1 500 000', '5f0c7a52-1c1e-4d5e-9b0a-0a1b2c3d4e5f', 'token', 'pixel-club'];
    const message = `${secrets.join(' ')}\n    at Alisher (https://x.test/${secrets[5]}?token=1500000:1:1)\n    at f (${HOST}/Alisher-${HASH}.js:1500000:1)`;
    const record = buildClientErrorRecord('page', thrown({
      name: 'Alisher 1500000', message, digest: 'ali@example.com', request: `https://x.test/?token=${secrets[2]}`,
      stack: `Error: ${message}\n    at pay (https://x.test/app.js?user=ali@example.com:1:1)\n    at chrome-extension://token/1500000.js:1:1\n    at Alisher (${HOST}/page-${HASH}.js?token=1500000:1:7)`,
      user: 'Alisher', club: 'pixel-club',
    }), at(`/salaries/employees/${secrets[5]}/ali@example.com/1500000/Alisher?club=pixel-club#token`, 'Alisher 1500000 ali@example.com'));
    expect(record).toEqual({
      source: 'page', page: '/salaries/employees/:id/:id/:id/:id', name: 'Error', digest: null, chunk: null,
      frames: [`page-${HASH}.js:1:7`], browser: 'Other, Other',
    });
    const sent = JSON.stringify(record);
    for (const secret of secrets) expect(sent).not.toContain(secret);
  });

  it('keeps the number Next.js gives a server error, and cuts long stacks and paths', () => {
    const stack = Array.from({ length: 30 }, (_, line) => `f@${HOST}/page-${HASH}.js:${line + 1}:1`).join('\n');
    const record = buildClientErrorRecord('page', thrown({ digest: '2338472991', stack }), at('/a'.repeat(20)));
    expect(record.digest).toBe('2338472991');
    expect(record.frames).toHaveLength(10);
    expect(record.frames[0]).toBe(`page-${HASH}.js:1:1`);
    expect(record.page).toBe('/a'.repeat(8));
  });

  it.each([[undefined], [null], ['Alisher owes 1500000'], [42], [{}]])('makes a record of %j thrown', (value) => {
    expect(buildClientErrorRecord('page', value, at('/'))).toEqual({
      source: 'page', page: '/', name: 'Error', digest: null, chunk: null, frames: [], browser: 'Chrome 143, Windows',
    });
  });
});
