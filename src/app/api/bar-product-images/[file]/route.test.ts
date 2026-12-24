import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), readBarProductImage: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/barProductImageStore', () => ({ readBarProductImage: mocks.readBarProductImage }));

import { PRODUCT_IMAGE_FILES, productImageSrc } from '@/lib/productImages';
import { GET } from './route';

const UPLOAD = `c-${'0123456789abcdef'.repeat(2)}-mj2k9x1a.webp`;

/** Signs in with these roles, one per club; null when the membership read fails. */
function signIn(user: object | null, roles: string[] | null = ['viewer']) {
  const eq = vi.fn(() => Promise.resolve(roles
    ? { data: roles.map((role) => ({ role })), error: null }
    : { data: null, error: { message: 'Bearer user-token', code: '' } }));
  mocks.createClient.mockResolvedValue({
    auth: { getUser: () => Promise.resolve({ data: { user } }) },
    from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })),
  });
  return eq;
}

const call = (file: string) => GET(
  new Request('https://example.test/api/bar-product-images/x'),
  { params: Promise.resolve({ file }) },
);

describe('/api/bar-product-images/[file]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signIn({ id: 'u1' });
    mocks.readBarProductImage.mockResolvedValue({ bytes: new TextEncoder().encode('pixels').buffer, contentType: 'image/png' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('refuses a signed-out caller without reading R2', async () => {
    signIn(null);
    expect((await call('coca-cola.png')).status).toBe(401);
    expect(mocks.readBarProductImage).not.toHaveBeenCalled();
  });

  it('refuses a user with no club, for a library picture and an upload, without reading R2', async () => {
    const eq = signIn({ id: 'u1' }, []);
    for (const file of ['coca-cola.png', UPLOAD]) {
      const response = await call(file);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ failure: 'forbidden' });
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(eq).toHaveBeenCalledWith('user_id', 'u1');
    expect(mocks.readBarProductImage).not.toHaveBeenCalled();
  });

  it('still serves when the membership check itself fails, as the list does, and keeps its message out of the log', async () => {
    signIn({ id: 'u1' }, null);
    expect((await call('coca-cola.png')).status).toBe(200);
    expect(console.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('user-token');
  });

  it('serves a picture to a member of any club, cached in their browser only', async () => {
    const response = await call('coca-cola.png');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=86400');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.text()).toBe('pixels');
    expect(mocks.readBarProductImage).toHaveBeenCalledExactlyOnceWith('coca-cola.png');
  });

  it('serves an upload, kept by the browser for good since its name is never used again', async () => {
    const response = await call(UPLOAD);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(mocks.readBarProductImage).toHaveBeenCalledExactlyOnceWith(UPLOAD);
  });

  it('serves every file the picture library lists, at the address the app asks for', async () => {
    for (const [key, file] of Object.entries(PRODUCT_IMAGE_FILES)) {
      expect(productImageSrc(key)).toBe(`/api/bar-product-images/${file}`);
      expect((await call(file)).status, file).toBe(200);
    }
  });

  it('answers 404 for any other name and never asks R2', async () => {
    const names = [
      '../db-backups/db-2026-12-23.dump.age',
      '..%2Fdb-backups%2Fdb-2026-12-23.dump.age',
      '%2e%2e%2fdb-backups%2fdb.dump.age',
      '..%252Fdb-backups',
      'game-club-finance/db-backups/db.dump.age',
      'db-2026-12-23.dump.age',
      './coca-cola.png',
      '/coca-cola.png',
      'x/../coca-cola.png',
      'coca-cola.png/../../db-backups/db.dump.age',
      'coca-cola%2Epng',
      'coca-cola.png%00',
      'coca-cola.png\0',
      'coca-cola.png ',
      'COCA-COLA.PNG',
      'SOURCES.md',
      'not-in-the-library.png',
      'constructor',
      'index.json',
      'custom/index.json',
      `custom/${UPLOAD}`,
      `../${UPLOAD}`,
      `${UPLOAD}/../index.json`,
      UPLOAD.replace('.webp', '.svg'),
      '__proto__',
      '..',
      '',
    ];
    for (const name of names) {
      expect((await call(name)).status, JSON.stringify(name)).toBe(404);
    }
    expect(mocks.readBarProductImage).not.toHaveBeenCalled();
  });

  it('answers 404, not cached, when the picture is missing or the pictures bucket is not set up', async () => {
    mocks.readBarProductImage.mockResolvedValue(null);
    const response = await call('coca-cola.png');
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers 502, not cached, when R2 fails', async () => {
    mocks.readBarProductImage.mockRejectedValue(new Error('R2 answered 403'));
    const response = await call('coca-cola.png');
    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
