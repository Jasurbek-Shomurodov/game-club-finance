import { PRODUCT_PICTURE_TYPES, type ProductPictureExtension } from './productImages';

/**
 * The rules of a product picture upload, shared by the browser, which shrinks
 * the photo first, and the route, which checks what arrives.
 */

/** The largest picture the route accepts. A shrunk photo is far under it. */
export const MAX_PRODUCT_PICTURE_BYTES = 1024 * 1024;

/** The longest side of an uploaded picture, in pixels: enough for a product card on a sharp screen. */
export const PRODUCT_PICTURE_SIDE = 512;

export const MAX_PRODUCT_PICTURE_NAME_LENGTH = 200;

const ENCODE_QUALITY = 0.85;

/** The size of a picture whose longest side is at most `side`: same shape, never enlarged, at least one pixel each way. */
export function fitWithin(width: number, height: number, side: number): { width: number; height: number } {
  const scale = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const holds = (bytes: Uint8Array, at: number, expected: readonly number[]) => expected.every((value, index) => bytes[at + index] === value);
const letters = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

/** What a file really is, by its first bytes; null when it is not a picture an upload may be. */
export function pictureExtensionOf(bytes: Uint8Array): ProductPictureExtension | null {
  if (holds(bytes, 0, PNG_SIGNATURE)) return 'png';
  if (holds(bytes, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (holds(bytes, 0, letters('RIFF')) && holds(bytes, 8, letters('WEBP'))) return 'webp';
  return null;
}

/** The canvas as WebP, or as JPEG on a white ground in a browser that cannot write WebP (it answers with a PNG). */
export async function encodePicture(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): Promise<Blob> {
  const encode = (type: string) => new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, type, ENCODE_QUALITY); });
  const webp = await encode(PRODUCT_PICTURE_TYPES.webp);
  if (webp?.type === PRODUCT_PICTURE_TYPES.webp) return webp;
  // JPEG has no transparency: without a ground behind it, clear pixels turn black.
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const jpeg = await encode(PRODUCT_PICTURE_TYPES.jpg);
  if (!jpeg) throw new Error('the picture could not be encoded');
  return jpeg;
}

/** The chosen photo, shrunk for upload. Browser only. Throws when the browser cannot read the file as a picture. */
export async function shrinkProductPicture(file: Blob): Promise<Blob> {
  const address = URL.createObjectURL(file);
  try {
    // An <img> turns a phone photo the right way up and opens every format the browser can show.
    const image = new Image();
    image.src = address;
    await image.decode();
    const canvas = document.createElement('canvas');
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, PRODUCT_PICTURE_SIDE);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context || !image.naturalWidth) throw new Error('the picture could not be drawn');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    return await encodePicture(canvas, context);
  } finally {
    URL.revokeObjectURL(address);
  }
}
