import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canStoreProductImages,
  canonicalR2Request,
  customProductImageFile,
  readBarProductImage,
  readImagesBucketConfig,
  readProductImageOverrides,
  saveProductImage,
  signR2Request,
} from './barProductImageStore';
import { PICTURE_UPLOAD_TIMEOUT_MS } from './productImageOverrides';
import { isCustomProductImageFile } from './productImages';

const EMPTY_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const HOST = 'acct.r2.cloudflarestorage.com';
const PATH = '/images-bucket/library/cola.webp';

describe('canonicalR2Request', () => {
  it('has the SigV4 shape: method, path, empty query, sorted headers, signed names, body hash', () => {
    expect(canonicalR2Request({ method: 'GET', host: HOST, path: PATH }, '20261223T101112Z')).toBe([
      'GET',
      PATH,
      '',
      `host:${HOST}`,
      `x-amz-content-sha256:${EMPTY_HASH}`,
      'x-amz-date:20261223T101112Z',
      '',
      'host;x-amz-content-sha256;x-amz-date',
      EMPTY_HASH,
    ].join('\n'));
  });
});

describe('signR2Request', () => {
  const get = { method: 'GET', host: HOST, path: PATH } as const;
  const key = { accessKeyId: 'test-key', secretAccessKey: 'test-secret', now: new Date('2026-12-23T10:11:12.345Z') };

  // Both signatures were computed separately, with Python's hmac and hashlib.
  it('signs a fixed GET the same way every time', () => {
    expect(signR2Request(get, key)).toEqual({
      Authorization: 'AWS4-HMAC-SHA256 Credential=test-key/20261223/auto/s3/aws4_request, '
        + 'SignedHeaders=host;x-amz-content-sha256;x-amz-date, '
        + 'Signature=21af6b40e2186b22d3deb6cd98f42afe431336ebd53c19903f608f747e5cca8d',
      'x-amz-content-sha256': EMPTY_HASH,
      'x-amz-date': '20261223T101112Z',
    });
  });

  it('signs a PUT with its body hash and its own headers', () => {
    const bodyHash = createHash('sha256').update('{"version":1,"items":{}}').digest('hex');
    expect(signR2Request({
      method: 'PUT',
      host: HOST,
      path: '/images-bucket/custom/index.json',
      headers: { 'if-match': '"etag-1"', 'content-type': 'application/json' },
      bodyHash,
    }, key)).toEqual({
      Authorization: 'AWS4-HMAC-SHA256 Credential=test-key/20261223/auto/s3/aws4_request, '
        + 'SignedHeaders=content-type;host;if-match;x-amz-content-sha256;x-amz-date, '
        + 'Signature=141751f8d2e501b30dafcc0ee52623839a57c87c92e9cad7f4c080abe30baf4b',
      'x-amz-content-sha256': bodyHash,
      'x-amz-date': '20261223T101112Z',
    });
  });

  it('signs another path, key or moment differently', () => {
    const signature = signR2Request(get, key).Authorization;
    expect(signR2Request({ ...get, path: `${PATH}x` }, key).Authorization).not.toBe(signature);
    expect(signR2Request(get, { ...key, secretAccessKey: 'other' }).Authorization).not.toBe(signature);
    expect(signR2Request(get, { ...key, now: new Date('2026-12-23T10:11:13Z') }).Authorization).not.toBe(signature);
  });
});

describe('readBarProductImage', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('R2_ACCOUNT_ID', 'acct');
    vi.stubEnv('R2_BUCKET', 'club-bucket');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'backup-key');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'backup-secret');
    vi.stubEnv('R2_IMAGES_BUCKET', 'images-bucket');
    vi.stubEnv('R2_IMAGES_ACCESS_KEY_ID', 'img-key');
    vi.stubEnv('R2_IMAGES_SECRET_ACCESS_KEY', 'img-secret');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads the file from the library folder of the pictures bucket and types it by its name', async () => {
    fetchMock.mockResolvedValue(new Response('pixels', { headers: { 'content-type': 'text/html' } }));
    const image = await readBarProductImage('cola.webp');
    expect(image?.contentType).toBe('image/webp');
    expect(new TextDecoder().decode(image?.bytes)).toBe('pixels');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://${HOST}${PATH}`);
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.headers.Authorization).toContain('Credential=img-key/');
  });

  it('never asks R2 for a path or a file that is not a picture', async () => {
    for (const name of ['../db-backups/db-1.dump.age', 'a/b.png', '..%2Fa.png', '/a.png', '.png', '..', '', 'db-1.dump.age', 'a.png\n', 'a.png?x=1']) {
      expect(await readBarProductImage(name), JSON.stringify(name)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is null when there is no such file', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));
    expect(await readBarProductImage('cola.webp')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is null, and never turns to the backup bucket or key, when a pictures setting is missing or refused', async () => {
    for (const [name, value] of [
      ['R2_ACCOUNT_ID', ''], ['R2_IMAGES_BUCKET', ''], ['R2_IMAGES_ACCESS_KEY_ID', ''], ['R2_IMAGES_SECRET_ACCESS_KEY', ''],
      ['R2_IMAGES_BUCKET', 'club-bucket'], ['R2_IMAGES_BUCKET', 'db-backups'], ['R2_IMAGES_ACCESS_KEY_ID', 'backup-key'],
    ]) {
      const before = process.env[name];
      vi.stubEnv(name, value);
      expect(await readBarProductImage('cola.webp'), `${name}=${value}`).toBeNull();
      vi.stubEnv(name, before);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws with the status alone when R2 refuses', async () => {
    fetchMock.mockResolvedValue(new Response('<Error>detail</Error>', { status: 403 }));
    await expect(readBarProductImage('cola.webp')).rejects.toThrow(/^R2 answered 403$/);
  });

  it('throws the error name alone when the request cannot be made: fetch repeats the signed header in its message', async () => {
    vi.stubEnv('R2_IMAGES_ACCESS_KEY_ID', 'img\nkey');
    let raw = '';
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      try {
        return new Response(null, { headers: new Headers(init.headers) });
      } catch (error) {
        raw = String(error);
        throw error;
      }
    });
    const failure = await readBarProductImage('cola.webp').catch((error: unknown) => error) as Error;
    expect(raw).toContain('Signature=');
    expect(failure.message).toBe('R2 request failed (TypeError)');
    expect(failure.cause).toBeUndefined();

    fetchMock.mockRejectedValue(new DOMException('signal detail', 'TimeoutError'));
    await expect(readBarProductImage('cola.webp')).rejects.toThrow(/^R2 request failed \(TimeoutError\)$/);
  });
});

describe('readImagesBucketConfig', () => {
  const env = {
    R2_ACCOUNT_ID: 'acct', R2_IMAGES_BUCKET: 'images-bucket', R2_IMAGES_ACCESS_KEY_ID: 'img-key', R2_IMAGES_SECRET_ACCESS_KEY: 'img-secret',
  };
  const backup = { R2_BUCKET: 'club-bucket', R2_ACCESS_KEY_ID: 'backup-key', R2_SECRET_ACCESS_KEY: 'backup-secret' };

  it('is the pictures bucket with its own key', () => {
    expect(readImagesBucketConfig({ ...env, ...backup }))
      .toEqual({ accountId: 'acct', bucket: 'images-bucket', accessKeyId: 'img-key', secretAccessKey: 'img-secret' });
  });

  it('is null when any setting is missing, whatever the backup settings hold', () => {
    for (const name of Object.keys(env)) expect(readImagesBucketConfig({ ...env, ...backup, [name]: '' }), name).toBeNull();
  });

  it('refuses the backup bucket and the backup key under the pictures names', () => {
    expect(readImagesBucketConfig({ ...env, ...backup, R2_IMAGES_BUCKET: 'club-bucket' })).toBeNull();
    expect(readImagesBucketConfig({ ...env, ...backup, R2_IMAGES_ACCESS_KEY_ID: 'backup-key' })).toBeNull();
    expect(readImagesBucketConfig({ ...env, ...backup, R2_IMAGES_BUCKET: 'club-bucket\n' })).toBeNull();
  });

  it('refuses a bucket named for backups with no backup settings to compare with, as on Vercel', () => {
    expect(readImagesBucketConfig(env)).not.toBeNull();
    for (const bucket of ['db-backups', 'game-club-backup', 'Club-BACKUPS', ' backup ']) {
      expect(readImagesBucketConfig({ ...env, R2_IMAGES_BUCKET: bucket }), bucket).toBeNull();
    }
  });

  it('drops the spaces and line breaks around a pasted setting, and takes nothing else for one', () => {
    const pasted = Object.fromEntries(Object.entries(env).map(([name, value]) => [name, ` ${value}\n`]));
    expect(readImagesBucketConfig(pasted)).toEqual(readImagesBucketConfig(env));
    expect(readImagesBucketConfig({ ...env, R2_IMAGES_ACCESS_KEY_ID: ' \n' })).toBeNull();
  });
});

describe('the pictures bucket', () => {
  const IMAGES = `https://${HOST}/images-bucket`;
  const INDEX = `${IMAGES}/custom/index.json`;
  const NOW = new Date('2026-12-24T09:00:00.000Z');
  const COLA_FILE = customProductImageFile('coca-cola 0.5', 'webp', NOW);
  const FANTA_FILE = customProductImageFile('fanta 0.5', 'jpg', NOW);
  const picture = { name: ' COCA-COLA  0,5', bytes: new TextEncoder().encode('pixels'), extension: 'webp' } as const;
  const fetchMock = vi.fn();

  const indexAnswer = (items: object, etag: string) => new Response(JSON.stringify({ version: 1, items }), { headers: { etag } });
  const answer = (status: number) => new Response('', { status });
  const sent = (call: number) => {
    const [url, init] = fetchMock.mock.calls[call];
    return { url, method: init.method, headers: init.headers as Record<string, string>, body: init.body && new TextDecoder().decode(init.body) };
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('R2_ACCOUNT_ID', 'acct');
    vi.stubEnv('R2_BUCKET', 'club-bucket');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'backup-key');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'backup-secret');
    vi.stubEnv('R2_IMAGES_BUCKET', 'images-bucket');
    vi.stubEnv('R2_IMAGES_ACCESS_KEY_ID', 'img-key');
    vi.stubEnv('R2_IMAGES_SECRET_ACCESS_KEY', 'img-secret');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('serves library pictures and uploads once it is set up', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('pixels')));
    await readBarProductImage('cola.webp');
    expect((await readBarProductImage(COLA_FILE))?.contentType).toBe('image/webp');
    expect(sent(0).url).toBe(`${IMAGES}/library/cola.webp`);
    expect(sent(1).url).toBe(`${IMAGES}/custom/${COLA_FILE}`);
    expect(sent(1).headers.Authorization).toContain('Credential=img-key/');
  });

  it('has no uploads while it is not set up, and asks nobody', async () => {
    vi.stubEnv('R2_IMAGES_BUCKET', '');
    expect(await readBarProductImage(COLA_FILE)).toBeNull();
    expect(await readProductImageOverrides()).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('names an upload by its product and moment, in the form the picture route allows', () => {
    expect(isCustomProductImageFile(COLA_FILE)).toBe(true);
    expect(COLA_FILE).toBe(`c-${createHash('sha256').update('coca-cola 0.5').digest('hex').slice(0, 32)}-${NOW.getTime().toString(36)}.webp`);
    expect(customProductImageFile('coca-cola 0.5', 'webp', new Date(NOW.getTime() + 1))).not.toBe(COLA_FILE);
    expect(FANTA_FILE.slice(0, 34)).not.toBe(COLA_FILE.slice(0, 34));
  });

  it('reads which names have an upload, leaving out entries that name anything else', async () => {
    fetchMock.mockResolvedValue(indexAnswer({
      'fanta 0.5': { file: FANTA_FILE, updatedAt: '2026-12-01T00:00:00.000Z' }, bad: { file: '../db.dump.age' }, worse: null,
    }, '"e1"'));
    expect(await readProductImageOverrides()).toEqual({ 'fanta 0.5': FANTA_FILE });
    expect(sent(0).url).toBe(INDEX);
  });

  it('has no uploads before the first index, and throws when the index cannot be trusted', async () => {
    fetchMock.mockResolvedValueOnce(answer(404));
    expect(await readProductImageOverrides()).toEqual({});
    fetchMock.mockResolvedValueOnce(answer(500));
    await expect(readProductImageOverrides()).rejects.toThrow(/^R2 answered 500$/);
    fetchMock.mockResolvedValueOnce(new Response('{"version":2}', { headers: { etag: '"e"' } }));
    await expect(readProductImageOverrides()).rejects.toThrow('unreadable picture index');
  });

  it('stores the picture, then adds it to the index it read, keeping the others', async () => {
    const fanta = { file: FANTA_FILE, updatedAt: '2026-12-01T00:00:00.000Z' };
    fetchMock.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(indexAnswer({ 'fanta 0.5': fanta }, 'W/"e1"')).mockResolvedValueOnce(answer(200));
    expect(await saveProductImage(picture)).toEqual({ key: 'coca-cola 0.5', file: COLA_FILE });

    expect(sent(0)).toMatchObject({ url: `${IMAGES}/custom/${COLA_FILE}`, method: 'PUT', body: 'pixels' });
    expect(sent(0).headers['content-type']).toBe('image/webp');
    expect(sent(0).headers['x-amz-content-sha256']).toBe(createHash('sha256').update('pixels').digest('hex'));
    expect(sent(2)).toMatchObject({ url: INDEX, method: 'PUT' });
    expect(sent(2).headers['if-match']).toBe('"e1"');
    expect(sent(2).headers).not.toHaveProperty('if-none-match');
    expect(JSON.parse(sent(2).body)).toEqual({
      version: 1, items: { 'fanta 0.5': fanta, 'coca-cola 0.5': { file: COLA_FILE, updatedAt: NOW.toISOString() } },
    });
  });

  it('creates the first index only if there is still none', async () => {
    fetchMock.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(404)).mockResolvedValueOnce(answer(200));
    await saveProductImage(picture);
    expect(sent(2).headers['if-none-match']).toBe('*');
    expect(sent(2).headers).not.toHaveProperty('if-match');
  });

  it('reads the index again, once, when somebody else rewrote it meanwhile', async () => {
    const fanta = { file: FANTA_FILE, updatedAt: '' };
    fetchMock.mockResolvedValueOnce(answer(200))
      .mockResolvedValueOnce(answer(404)).mockResolvedValueOnce(answer(412))
      .mockResolvedValueOnce(indexAnswer({ 'fanta 0.5': fanta }, '"e2"')).mockResolvedValueOnce(answer(200));
    expect(await saveProductImage(picture)).not.toBeNull();
    expect(sent(4).headers['if-match']).toBe('"e2"');
    expect(Object.keys(JSON.parse(sent(4).body).items)).toEqual(['fanta 0.5', 'coca-cola 0.5']);

    fetchMock.mockReset();
    fetchMock.mockImplementation((url: string, init: RequestInit) => Promise.resolve(
      init.method === 'GET' ? answer(404) : answer(url === INDEX ? 412 : 200),
    ));
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await expect(saveProductImage(picture)).rejects.toThrow(/^R2 answered 412$/);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    // The longest an upload can take: the browser must still be waiting then, or it calls a stored picture failed.
    const longest = timeout.mock.calls.reduce((sum, [ms]) => sum + ms, 0);
    timeout.mockRestore();
    expect(longest).toBe(50_000);
    expect(longest).toBeLessThan(PICTURE_UPLOAD_TIMEOUT_MS);
  });

  it('leaves the index alone when the picture was not stored or the index cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(answer(403));
    await expect(saveProductImage(picture)).rejects.toThrow(/^R2 answered 403$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(new Response('{}', { headers: { etag: '"e"' } }));
    await expect(saveProductImage(picture)).rejects.toThrow('unreadable picture index');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never writes to the backup bucket or with the backup key', async () => {
    fetchMock.mockImplementation((_url: string, init: RequestInit) => Promise.resolve(answer(init.method === 'GET' ? 404 : 200)));
    await saveProductImage(picture);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (let call = 0; call < 3; call += 1) {
      expect(sent(call).url.startsWith(`${IMAGES}/custom/`)).toBe(true);
      expect(sent(call).headers.Authorization).toContain('Credential=img-key/');
    }
    // Without its own bucket and key, or with the backup's under the pictures names, nothing is sent at all.
    fetchMock.mockClear();
    for (const [name, value] of [
      ['R2_IMAGES_BUCKET', ''], ['R2_IMAGES_ACCESS_KEY_ID', ''], ['R2_IMAGES_SECRET_ACCESS_KEY', ''],
      ['R2_IMAGES_BUCKET', 'club-bucket'], ['R2_IMAGES_ACCESS_KEY_ID', 'backup-key'],
    ]) {
      const before = process.env[name];
      vi.stubEnv(name, value);
      expect(canStoreProductImages(), `${name}=${value}`).toBe(false);
      expect(await saveProductImage(picture), `${name}=${value}`).toBeNull();
      vi.stubEnv(name, before);
    }
    expect(canStoreProductImages()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
