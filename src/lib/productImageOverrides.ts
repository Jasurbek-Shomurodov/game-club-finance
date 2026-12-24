'use client';

import { useSyncExternalStore } from 'react';
import { PRODUCT_IMAGE_BASE_PATH, type ProductImageOverrides } from './productImages';
import { shrinkProductPicture } from './productImageUpload';

/**
 * The uploaded product pictures, shared by every `ProductImage` on the page:
 * one request when the first of them appears (a page view), kept while the app
 * is open and asked again after an upload. Until it answers, and if it fails,
 * the library's pictures show.
 */
export interface ProductImageOverridesState {
  /** Product name key → uploaded file. */
  items: ProductImageOverrides;
  /** Whether this user can upload; null until the server has said, and when it could not check. */
  canUpload: boolean | null;
}

export type ProductPictureUploadResult = 'saved' | 'unreadable' | 'tooLarge' | 'notConfigured' | 'failed';

/**
 * After this long an upload counts as failed, so the form around it is never
 * locked for good. Longer than the server can take (five storage requests of
 * 10 s at most, `saveProductImage`), so a picture that was stored is not
 * reported as failed.
 */
export const PICTURE_UPLOAD_TIMEOUT_MS = 60_000;

const INITIAL: ProductImageOverridesState = { items: {}, canUpload: null };

let state = INITIAL;
let latestLoad = 0;
let loadsInFlight = 0;
const listeners = new Set<() => void>();

function publish(next: ProductImageOverridesState) {
  state = next;
  for (const listener of listeners) listener();
}

async function loadOverrides(): Promise<void> {
  latestLoad += 1;
  const load = latestLoad;
  loadsInFlight += 1;
  try {
    const response = await fetch(PRODUCT_IMAGE_BASE_PATH);
    if (!response.ok) return;
    const { items, canUpload } = await response.json() as ProductImageOverridesState;
    // An answer older than a newer request (or than an upload) would bring the old picture back.
    if (load === latestLoad) publish({ items, canUpload });
  } catch {
    // Pictures only decorate a page: it keeps the ones it has.
  } finally {
    loadsInFlight -= 1;
  }
}

export function subscribeToProductImageOverrides(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && loadsInFlight === 0) void loadOverrides();
  return () => { listeners.delete(listener); };
}

export const productImageOverridesSnapshot = () => state;

export function useProductImageOverrides(): ProductImageOverridesState {
  return useSyncExternalStore(subscribeToProductImageOverrides, productImageOverridesSnapshot, () => INITIAL);
}

/** Shrinks the chosen photo, stores it as the picture of `name` and shows it on every `ProductImage` of the page. */
export async function uploadProductPicture(name: string, photo: Blob): Promise<ProductPictureUploadResult> {
  let picture: Blob;
  try {
    picture = await shrinkProductPicture(photo);
  } catch {
    return 'unreadable';
  }
  try {
    const body = new FormData();
    body.set('name', name);
    body.set('file', picture);
    const response = await fetch(PRODUCT_IMAGE_BASE_PATH, { method: 'POST', body, signal: AbortSignal.timeout(PICTURE_UPLOAD_TIMEOUT_MS) });
    if (response.status === 503) return 'notConfigured';
    if (response.status === 413) return 'tooLarge';
    if (!response.ok) return 'failed';
    const { key, file } = await response.json() as { key: string; file: string };
    publish({ ...state, items: { ...state.items, [key]: file } });
    void loadOverrides();
    return 'saved';
  } catch {
    return 'failed';
  }
}
