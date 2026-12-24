import { describe, expect, it, vi } from 'vitest';
import { encodePicture, fitWithin, pictureExtensionOf } from './productImageUpload';

describe('fitWithin', () => {
  it('shrinks the longest side to the limit and keeps the shape', () => {
    expect(fitWithin(4032, 3024, 512)).toEqual({ width: 512, height: 384 });
    expect(fitWithin(3024, 4032, 512)).toEqual({ width: 384, height: 512 });
    expect(fitWithin(1000, 1000, 512)).toEqual({ width: 512, height: 512 });
  });

  it('never enlarges, and keeps at least one pixel each way', () => {
    expect(fitWithin(300, 200, 512)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(512, 512, 512)).toEqual({ width: 512, height: 512 });
    expect(fitWithin(10_000, 3, 512)).toEqual({ width: 512, height: 1 });
  });
});

describe('pictureExtensionOf', () => {
  const text = (value: string) => new TextEncoder().encode(value);

  it('knows png, jpeg and webp by their first bytes', () => {
    expect(pictureExtensionOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    expect(pictureExtensionOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(pictureExtensionOf(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
  });

  it('is null for anything else, and for a file cut short', () => {
    for (const value of ['', 'GIF89a', '<svg/>', '<html>', 'RIFF\0\0\0\0WAVE', 'RIFF', 'x\x89PNG']) {
      expect(pictureExtensionOf(text(value)), JSON.stringify(value)).toBeNull();
    }
    expect(pictureExtensionOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe('encodePicture', () => {
  const canvasThatWrites = (answers: Record<string, Blob | null>) => ({
    width: 512,
    height: 384,
    toBlob: vi.fn((done: (blob: Blob | null) => void, type: string) => done(answers[type] ?? null)),
  }) as unknown as HTMLCanvasElement;
  const newContext = () => ({ fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D;

  it('is WebP where the browser can write it', async () => {
    const webp = new Blob(['w'], { type: 'image/webp' });
    const context = newContext();
    expect(await encodePicture(canvasThatWrites({ 'image/webp': webp }), context)).toBe(webp);
    expect(context.fillRect).not.toHaveBeenCalled();
  });

  it('is JPEG on a white ground where the browser answers WebP with a PNG', async () => {
    const jpeg = new Blob(['j'], { type: 'image/jpeg' });
    const context = newContext();
    const canvas = canvasThatWrites({ 'image/webp': new Blob(['p'], { type: 'image/png' }), 'image/jpeg': jpeg });
    expect(await encodePicture(canvas, context)).toBe(jpeg);
    expect(context.globalCompositeOperation).toBe('destination-over');
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 512, 384);
  });

  it('throws when the browser can write neither', async () => {
    await expect(encodePicture(canvasThatWrites({}), newContext())).rejects.toThrow();
  });
});
