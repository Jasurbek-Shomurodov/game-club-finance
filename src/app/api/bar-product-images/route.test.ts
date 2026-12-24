import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  canStoreProductImages: vi.fn(),
  readProductImageOverrides: vi.fn(),
  saveProductImage: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/barProductImageStore', () => ({
  canStoreProductImages: mocks.canStoreProductImages,
  readProductImageOverrides: mocks.readProductImageOverrides,
  saveProductImage: mocks.saveProductImage,
}));

import { GET, POST } from './route';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];

/** Signs in with these roles, one per club; null when the membership read fails. */
function signIn(user: object | null, roles: string[] | null = ['admin', 'owner']) {
  const eq = vi.fn(() => Promise.resolve(roles
    ? { data: roles.map((role) => ({ role })), error: null }
    : { data: null, error: { message: 'Bearer user-token', code: '' } }));
  mocks.createClient.mockResolvedValue({
    auth: { getUser: () => Promise.resolve({ data: { user } }) },
    from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })),
  });
  return eq;
}

function post({ name = 'Fanta 0.5', bytes = PNG, headers }: { name?: string | null; bytes?: number[] | Uint8Array<ArrayBuffer> | null; headers?: HeadersInit } = {}) {
  const body = new FormData();
  if (name !== null) body.set('name', name);
  // The client's own type and file name say something else on purpose.
  if (bytes) body.set('file', new File([new Uint8Array(bytes)], 'x.html', { type: 'text/html' }));
  return POST(new Request('https://example.test/api/bar-product-images', { method: 'POST', body, headers }));
}

async function expectFailure(response: Response, status: number, failure: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ failure });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
}

beforeEach(() => {
  vi.clearAllMocks();
  signIn({ id: 'u1' });
  mocks.canStoreProductImages.mockReturnValue(true);
  mocks.readProductImageOverrides.mockResolvedValue({ 'fanta 0.5': 'c-fanta.webp' });
  mocks.saveProductImage.mockResolvedValue({ key: 'fanta 0.5', file: 'c-new.png' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/bar-product-images', () => {
  it('refuses a signed-out caller', async () => {
    signIn(null);
    await expectFailure(await GET(), 401, 'unauthorized');
    expect(mocks.readProductImageOverrides).not.toHaveBeenCalled();
  });

  it('gives every club member the uploads, and only an owner the right to upload', async () => {
    const response = await GET();
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(await response.json()).toEqual({ items: { 'fanta 0.5': 'c-fanta.webp' }, canUpload: true });
    signIn({ id: 'u1' }, ['admin', 'viewer']);
    expect(await (await GET()).json()).toEqual({ items: { 'fanta 0.5': 'c-fanta.webp' }, canUpload: false });
  });

  it('refuses a user with no club, configured or not', async () => {
    signIn({ id: 'u1' }, []);
    await expectFailure(await GET(), 403, 'forbidden');
    mocks.canStoreProductImages.mockReturnValue(false);
    await expectFailure(await GET(), 403, 'forbidden');
    expect(mocks.readProductImageOverrides).not.toHaveBeenCalled();
  });

  it('does not say no to uploads when the membership check fails, and keeps its message out of the log', async () => {
    signIn({ id: 'u1' }, null);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: { 'fanta 0.5': 'c-fanta.webp' }, canUpload: null });
    expect(console.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('user-token');
  });

  it('is empty when uploads are not configured', async () => {
    mocks.canStoreProductImages.mockReturnValue(false);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: {}, canUpload: false });
  });

  it('answers 502 when the index cannot be read', async () => {
    mocks.readProductImageOverrides.mockRejectedValue(new Error('R2 answered 403'));
    await expectFailure(await GET(), 502, 'failed');
  });
});

describe('POST /api/bar-product-images', () => {
  it('stores an owner\'s picture under the type its bytes say', async () => {
    const eq = signIn({ id: 'u1' });
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ key: 'fanta 0.5', file: 'c-new.png' });
    expect(mocks.saveProductImage).toHaveBeenCalledExactlyOnceWith({ name: 'Fanta 0.5', bytes: new Uint8Array(PNG), extension: 'png' });
    expect(eq).toHaveBeenCalledWith('user_id', 'u1');
  });

  it('refuses anyone but an owner', async () => {
    signIn(null);
    await expectFailure(await post(), 401, 'unauthorized');
    for (const roles of [['admin', 'viewer'], []]) {
      signIn({ id: 'u1' }, roles);
      await expectFailure(await post(), 403, 'forbidden');
    }
    signIn({ id: 'u1' }, null);
    await expectFailure(await post(), 500, 'failed');
    expect(mocks.saveProductImage).not.toHaveBeenCalled();
  });

  it('answers 503 while the pictures bucket is not set up', async () => {
    mocks.canStoreProductImages.mockReturnValue(false);
    await expectFailure(await post(), 503, 'notConfigured');
    expect(mocks.saveProductImage).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a picture by its bytes, or no file', async () => {
    const text = (value: string) => new TextEncoder().encode(value);
    for (const bytes of [text('<svg xmlns="http://www.w3.org/2000/svg"/>'), text('GIF89a'), text('RIFF1234WAVE'), [], null]) {
      await expectFailure(await post({ bytes }), 400, 'badFile');
    }
    expect(mocks.saveProductImage).not.toHaveBeenCalled();
  });

  it('refuses a missing, blank or endless name, and a body that is not a form', async () => {
    for (const name of [null, '', '   ', 'x'.repeat(201)]) await expectFailure(await post({ name }), 400, 'badName');
    const request = new Request('https://example.test/api/bar-product-images', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    await expectFailure(await POST(request), 400, 'badName');
  });

  it('refuses more than 1 MB, by the announced length or by the file itself', async () => {
    const large = new Uint8Array(1024 * 1024 + 1);
    large.set(PNG);
    await expectFailure(await post({ bytes: large }), 413, 'tooLarge');
    await expectFailure(await post({ headers: { 'Content-Length': '5000000' } }), 413, 'tooLarge');
    expect((await post({ bytes: large.slice(0, 1024 * 1024) })).status).toBe(200);
  });

  it('answers 502 when R2 fails', async () => {
    mocks.saveProductImage.mockRejectedValue(new Error('R2 answered 500'));
    await expectFailure(await post(), 502, 'failed');
  });
});
