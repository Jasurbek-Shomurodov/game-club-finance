import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shrink = vi.hoisted(() => vi.fn());
vi.mock('./productImageUpload', () => ({ shrinkProductPicture: shrink }));

const fetchMock = vi.fn();
const listing = (items: object, canUpload: boolean | null = true) => Response.json({ items, canUpload });
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** The module keeps its state for the life of the page, so each test opens a new page. */
async function openPage() {
  vi.resetModules();
  return import('./productImageOverrides');
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  shrink.mockReset().mockResolvedValue(new Blob(['small'], { type: 'image/webp' }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the shared loader', () => {
  it('asks once however many pictures the page shows, and tells them all', async () => {
    fetchMock.mockResolvedValue(listing({ fanta: 'c-1.webp' }));
    const page = await openPage();
    expect(page.productImageOverridesSnapshot()).toEqual({ items: {}, canUpload: null });
    const pictures = [vi.fn(), vi.fn(), vi.fn()];
    pictures.forEach((picture) => page.subscribeToProductImageOverrides(picture));
    await settle();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/bar-product-images');
    expect(page.productImageOverridesSnapshot()).toEqual({ items: { fanta: 'c-1.webp' }, canUpload: true });
    for (const picture of pictures) expect(picture).toHaveBeenCalledTimes(1);
  });

  it('does not ask twice when the pictures are taken down and put back while it waits', async () => {
    fetchMock.mockResolvedValue(listing({ fanta: 'c-1.webp' }));
    const page = await openPage();
    page.subscribeToProductImageOverrides(vi.fn())();
    page.subscribeToProductImageOverrides(vi.fn());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('takes an answer that could not say whether this user can upload', async () => {
    fetchMock.mockResolvedValue(listing({ fanta: 'c-1.webp' }, null));
    const page = await openPage();
    page.subscribeToProductImageOverrides(vi.fn());
    await settle();
    expect(page.productImageOverridesSnapshot()).toEqual({ items: { fanta: 'c-1.webp' }, canUpload: null });
  });

  it('asks again on the next page view and keeps what it has when that fails', async () => {
    fetchMock.mockResolvedValueOnce(listing({ fanta: 'c-1.webp' }));
    const page = await openPage();
    page.subscribeToProductImageOverrides(vi.fn())();
    await settle();
    for (const failure of [() => Promise.reject(new Error('offline')), () => Promise.resolve(new Response('', { status: 502 }))]) {
      fetchMock.mockImplementationOnce(failure);
      page.subscribeToProductImageOverrides(vi.fn())();
      await settle();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(page.productImageOverridesSnapshot()).toEqual({ items: { fanta: 'c-1.webp' }, canUpload: true });
  });
});

describe('uploadProductPicture', () => {
  const photo = new Blob(['photo']);

  it('sends the shrunk photo with the name, shows it at once and refreshes the list', async () => {
    const page = await openPage();
    let answerOld: (response: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { answerOld = resolve; }));
    page.subscribeToProductImageOverrides(vi.fn());

    fetchMock.mockResolvedValueOnce(Response.json({ key: 'fanta', file: 'c-2.webp' }));
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => undefined));
    expect(await page.uploadProductPicture('Fanta', photo)).toBe('saved');
    expect(shrink).toHaveBeenCalledWith(photo);
    const [url, init] = fetchMock.mock.calls[1];
    expect([url, init.method, init.body.get('name')]).toEqual(['/api/bar-product-images', 'POST', 'Fanta']);
    expect(await init.body.get('file').text()).toBe('small');
    expect(page.productImageOverridesSnapshot().items).toEqual({ fanta: 'c-2.webp' });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // The list asked for before the upload arrives late: it must not bring the old picture back.
    answerOld(listing({ fanta: 'c-1.webp' }));
    await settle();
    expect(page.productImageOverridesSnapshot().items).toEqual({ fanta: 'c-2.webp' });
  });

  it('gives up as failed when no answer comes in 60 seconds', async () => {
    const page = await openPage();
    const giveUp = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(giveUp.signal);
    fetchMock.mockImplementationOnce((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const result = page.uploadProductPicture('Fanta', photo);
    await settle();
    expect(timeout).toHaveBeenCalledExactlyOnceWith(60_000);
    giveUp.abort(new DOMException('timed out', 'TimeoutError'));
    expect(await result).toBe('failed');
    timeout.mockRestore();
  });

  it('says what went wrong and changes nothing', async () => {
    const page = await openPage();
    for (const [status, result] of [[503, 'notConfigured'], [413, 'tooLarge'], [400, 'failed'], [403, 'failed'], [502, 'failed']] as const) {
      fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
      expect(await page.uploadProductPicture('Fanta', photo), String(status)).toBe(result);
    }
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await page.uploadProductPicture('Fanta', photo)).toBe('failed');
    fetchMock.mockClear();
    shrink.mockRejectedValueOnce(new Error('not a picture'));
    expect(await page.uploadProductPicture('Fanta', photo)).toBe('unreadable');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(page.productImageOverridesSnapshot().items).toEqual({});
  });
});
