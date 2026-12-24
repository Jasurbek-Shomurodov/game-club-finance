// Route: GET /api/bar-product-images/<file>, for members of any club.
// One bar product picture (src/lib/productImages.ts) out of the private
// pictures bucket. The name must be exactly one the picture library lists or
// one an upload was given: anything else is a 404 and never reaches R2.

import { readBarProductImage } from '@/lib/barProductImageStore';
import { PRODUCT_IMAGE_FILES, isCustomProductImageFile } from '@/lib/productImages';
import { fail, pictureAccess } from '../access';

const ALLOWED_FILES: ReadonlySet<string> = new Set(Object.values(PRODUCT_IMAGE_FILES));

const notFound = () => fail('notFound', 404);

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { refusal } = await pictureAccess();
  if (refusal) return refusal;

  const { file } = await params;
  const uploaded = isCustomProductImageFile(file);
  if (!uploaded && !ALLOWED_FILES.has(file)) return notFound();

  try {
    const image = await readBarProductImage(file);
    if (!image) return notFound();
    return new Response(image.bytes, {
      headers: {
        'Content-Type': image.contentType,
        // An upload's name is never used again; a library file may be replaced under its name.
        'Cache-Control': uploaded ? 'private, max-age=31536000, immutable' : 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // The page shows the drawn tile instead.
    console.error('[bar-product-images] read failed', { file, error: error instanceof Error ? error.message : 'unknown' });
    return fail('failed', 502);
  }
}
