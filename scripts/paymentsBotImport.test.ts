import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { CLICK_ID, exportFile, PRIVATE, sampleMessages } from '../src/lib/telegram/paymentsBot/__tests__/exportFile';

/** The script itself, run in an empty folder (so no .env.local is read) against a pretend database on this machine. */

const ROOT = resolve(__dirname, '..');
const CLUB = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
let folder: string;
let server: Server;
let requests: Array<{ method: string; path: string; body: string }> = [];
let groups: unknown[] = [];

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'payments-export-'));
  writeFileSync(join(folder, 'result.json'), exportFile(sampleMessages()));
  writeFileSync(join(folder, 'closings.json'), JSON.stringify({ startHour: 6, counts: [], saves: [{ date: '2026-12-02', created_at: '2026-12-02T19:00:00Z' }] }));
  mkdirSync(join(folder, 'repo', '.git'), { recursive: true });
  writeFileSync(join(folder, 'repo', 'result.json'), exportFile(sampleMessages()));
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => { body += part; });
    request.on('end', () => {
      const path = new URL(request.url!, 'http://localhost').pathname.replace('/rest/v1/', '');
      requests.push({ method: request.method!, path, body });
      const answers: Record<string, unknown> = {
        payment_groups: groups, clubs: { business_day_start_hour: 6 }, 'rpc/payments_bot_import': [{ status: 'imported', saved: 3, already_saved: 1, conflicting: 0 }],
      };
      response.setHeader('content-type', 'application/json');
      const rows = answers[path] ?? [];
      const single = request.headers.accept?.includes('pgrst.object');
      response.end(JSON.stringify(single && Array.isArray(rows) ? rows[0] : rows));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
});
afterAll(() => { server.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { requests = []; groups = [{ club_id: CLUB, source: 'Click', service_id: CLICK_ID }]; });

function run(...args: string[]) {
  const env = {
    PATH: process.env.PATH, HOME: folder,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SUPABASE_SERVICE_ROLE_KEY: 'pretend-key',
  } as unknown as NodeJS.ProcessEnv;
  const script = [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), '--tsconfig', join(ROOT, 'scripts/tsconfig.server-script.json'), join(ROOT, 'scripts/payments-bot-import.ts')];
  return new Promise<{ code: number; text: string }>((done) => {
    execFile(process.execPath, [...script, ...args], { cwd: folder, env }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, text: stdout + stderr }));
  });
}
function expectNothingPrivate(text: string) {
  for (const secret of PRIVATE) expect(text.replaceAll(String(CLICK_ID), '')).not.toContain(secret);
}

it('reads the files and nothing else without --apply', async () => {
  const { code, text } = await run('result.json', '--closings', 'closings.json');
  expect([code, requests], text).toEqual([0, []]);
  expect(text).toContain('Dry run: nothing is saved.');
  expect(text).toContain('  Click (sender 700001): 4 payments, 857 000 UZS');
  expect(text).toContain('    2026-12-02  2 payments, 450 000 UZS  (until 2026-12-03 00:00, closed)');
  expectNothingPrivate(text);
}, 30_000);

it('refuses a file inside a git checkout, a missing one and a wrong command', async () => {
  for (const [args, reason] of [[['repo/result.json'], 'inside the git checkout'], [['none.json'], 'No such file'], [['result.json', '--save'], 'Usage']] as const) {
    const { code, text } = await run(...args);
    expect([code, text]).toEqual([1, expect.stringContaining(reason)]);
    expectNothingPrivate(text);
  }
  expect(requests).toEqual([]);
}, 30_000);

it('with --apply saves the linked service\'s payments by one function, and only reads beside it', async () => {
  const { code, text } = await run('result.json', '--apply');
  expect(code, text).toBe(0);
  expect(text).toContain('Saved 3 new payments; 1 were there already.');
  expectNothingPrivate(text);
  const writes = requests.filter(({ method }) => method !== 'GET');
  expect(writes.map(({ path }) => path)).toEqual(['rpc/payments_bot_import']);
  const sent = JSON.parse(writes[0].body);
  expect([sent.p_chat_id, sent.p_service_id, sent.p_payments.length]).toEqual([-1001234567890, CLICK_ID, 4]);
  expect(Object.keys(sent.p_payments[0]).sort()).toEqual(['amount', 'message_id', 'paid_at', 'payment_id', 'service_number']);
}, 30_000);

it('with --apply saves nothing for a group without a link or a known service', async () => {
  for (const rows of [[], [{ club_id: null, source: null, service_id: null }], [{ club_id: CLUB, source: 'Click', service_id: null }]]) {
    groups = rows;
    const { code, text } = await run('result.json', '--apply');
    expect([code, text]).toEqual([1, expect.stringContaining('Nothing saved')]);
  }
  expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
}, 30_000);
