import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// The deny rule in vercel.json runs at Vercel's firewall, before the app. Crawlers may read the public pages (the owner
// wants AI models to know the business); only the private side refuses the named AI-training and SEO crawlers.
const { routes } = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
  routes: Array<{ src: string; has: Array<{ type: string; key?: string; value: string }>; mitigate: { action: string } }>;
};
const refused = (host: string, path: string, userAgent: string) => routes.some(({ src, has, mitigate }) =>
  mitigate.action === 'deny' && new RegExp(src).test(path)
  && has.every(({ type, value }) => (type === 'host' ? value === host : new RegExp(`^${value}$`).test(userAgent))));

const AI = [
  'Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)',
  'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
  'CCBot/2.0 (https://commoncrawl.org/faq/)',
];
const SCRAPERS = [
  'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
  'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
];
// People, search engines, AI search that sends visitors, link previews and the callers of our own APIs.
const ALLOWED = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
  'Mozilla/5.0 (compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot)',
  'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)',
  'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
  'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'TelegramBot (like TwitterBot)',
  'vercel-cron/1.0',
];

const PUBLIC = [['www.pixelgaming.uz', '/'], ['www.pixelgaming.uz', '/club/square'], ['www.pixelgaming.uz', '/prices'], ['www.pixelgaming.uz', '/og/club/square/ru.png']];
const PRIVATE = [['admin.pixelgaming.uz', '/'], ['admin.pixelgaming.uz', '/dashboard'], ['admin.pixelgaming.uz', '/login']];
const MACHINE = [['admin.pixelgaming.uz', '/api/mcp'], ['admin.pixelgaming.uz', '/api/cron/daily-finance-report'], ['admin.pixelgaming.uz', '/.well-known/oauth-protected-resource'], ['www.pixelgaming.uz', '/robots.txt']];

it('crawlers read the public pages and are refused on the private side', () => {
  for (const agent of [...AI, ...SCRAPERS]) {
    for (const [host, path] of PUBLIC) expect(refused(host, path, agent), `${agent} ${host}${path}`).toBe(false);
    for (const [host, path] of PRIVATE) expect(refused(host, path, agent), `${agent} ${host}${path}`).toBe(true);
  }
});

it('people, search engines, AI search and link previews are never refused', () => {
  for (const agent of ALLOWED) for (const [host, path] of [...PUBLIC, ...PRIVATE]) expect(refused(host, path, agent), `${agent} ${host}${path}`).toBe(false);
});

it('APIs, sign-in discovery and robots.txt are open to every caller', () => {
  for (const agent of [...AI, ...SCRAPERS, ...ALLOWED]) for (const [host, path] of MACHINE) expect(refused(host, path, agent), `${agent} ${host}${path}`).toBe(false);
});
