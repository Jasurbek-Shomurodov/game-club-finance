// Route: /api/bar-product-images
// GET: which product names show an uploaded picture, for members of any club,
//   and whether this user can upload one (null when that could not be checked).
// POST (multipart `name` + `file`): an owner's new picture for a product name.
//   Pictures go by name and are shared by the clubs, so an owner of any club
//   may set one. The bytes, never the client's type or file name, say what the
//   file is, and it is stored only in the pictures bucket.

import { canStoreProductImages, readProductImageOverrides, saveProductImage } from '@/lib/barProductImageStore';
import { productImageKey } from '@/lib/productImages';
import { MAX_PRODUCT_PICTURE_BYTES, MAX_PRODUCT_PICTURE_NAME_LENGTH, pictureExtensionOf } from '@/lib/productImageUpload';
import { NO_STORE, fail, pictureAccess } from './access';

/** An upload waits for five storage requests of 10 s at most (`saveProductImage`). */
export const maxDuration = 60;

/** Room for the multipart boundaries and the name around the picture itself. */
const FORM_OVERHEAD_BYTES = 16 * 1024;

/** For the picture store's errors only: their messages never repeat a request. */
function logFailure(what: string, error: unknown) {
  console.error(`[bar-product-images] ${what}`, { error: error instanceof Error ? error.message : 'unknown' });
}

export async function GET() {
  const { refusal, roles } = await pictureAccess();
  if (refusal) return refusal;

  const headers = { 'Cache-Control': 'private, no-cache' };
  if (!canStoreProductImages()) return Response.json({ items: {}, canUpload: false }, { headers });
  try {
    const items = await readProductImageOverrides();
    return Response.json({ items, canUpload: roles && roles.includes('owner') }, { headers });
  } catch (error) {
    logFailure('index read failed', error);
    return fail('failed', 502);
  }
}

export async function POST(request: Request) {
  const { refusal, roles } = await pictureAccess();
  if (refusal) return refusal;
  if (!roles) return fail('failed', 500);
  if (!roles.includes('owner')) return fail('forbidden', 403);
  if (!canStoreProductImages()) return fail('notConfigured', 503);

  // A body that says it is too large is refused before it is read.
  if (Number(request.headers.get('content-length')) > MAX_PRODUCT_PICTURE_BYTES + FORM_OVERHEAD_BYTES) return fail('tooLarge', 413);
  const form = await request.formData().catch(() => null);
  const name = form?.get('name');
  const file = form?.get('file');
  if (typeof name !== 'string' || !productImageKey(name) || name.length > MAX_PRODUCT_PICTURE_NAME_LENGTH) return fail('badName', 400);
  if (!(file instanceof Blob)) return fail('badFile', 400);
  if (file.size > MAX_PRODUCT_PICTURE_BYTES) return fail('tooLarge', 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = pictureExtensionOf(bytes);
  if (!extension) return fail('badFile', 400);

  try {
    const saved = await saveProductImage({ name, bytes, extension });
    return saved ? Response.json(saved, { headers: NO_STORE }) : fail('notConfigured', 503);
  } catch (error) {
    logFailure('upload failed', error);
    return fail('failed', 502);
  }
}
