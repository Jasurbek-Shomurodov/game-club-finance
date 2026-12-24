import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import {
  PRODUCT_PICTURE_TYPES,
  isCustomProductImageFile,
  productImageKey,
  type ProductImageOverrides,
  type ProductPictureExtension,
} from './productImages';

/**
 * Bar product pictures in Cloudflare R2: reads, and the owner's uploads.
 *
 * One private bucket with its own key (`readImagesBucketConfig`:
 * R2_IMAGES_BUCKET) holds `library/<file>`, `custom/<file>` (uploads) and
 * `custom/index.json` (which product name shows which upload). It is the only
 * bucket this module reads or writes, never the one of the database backups:
 * while it is not set up there are no pictures, and the drawn tiles show.
 * The routes in front (/api/bar-product-images) allow only the library's names
 * and the names uploads are given.
 */

const LIBRARY_PREFIX = 'library/';
const CUSTOM_PREFIX = 'custom/';
const INDEX_OBJECT = `${CUSTOM_PREFIX}index.json`;

const REGION = 'auto';
const SERVICE = 's3';
/** Per request. An upload makes five at most, and the browser waits longer than all of them (`PICTURE_UPLOAD_TIMEOUT_MS`). */
const FETCH_TIMEOUT_MS = 10_000;

/** A bare file name with a picture extension: no slash, no percent sign, no leading dot. */
const PICTURE_FILE = /^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|avif)$/;

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
};

export interface BarProductImage {
  bytes: ArrayBuffer;
  contentType: string;
}

export interface R2ImageConfig {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** A setting without the spaces or line break a paste can leave around it; empty when it is not set. */
const setting = (env: Env, name: string) => env[name]?.trim() ?? '';

/**
 * The pictures bucket and its own read-write key, or null unless all of it is
 * set. A bucket whose name says it holds backups counts as not set, and so does
 * a pictures setting that repeats the backup bucket or the backup key, so no
 * request here can reach the backups. The name is checked by itself
 * because the backup settings are not there to compare with on Vercel.
 */
export function readImagesBucketConfig(env: Env): R2ImageConfig | null {
  const accountId = setting(env, 'R2_ACCOUNT_ID');
  const bucket = setting(env, 'R2_IMAGES_BUCKET');
  const accessKeyId = setting(env, 'R2_IMAGES_ACCESS_KEY_ID');
  const secretAccessKey = setting(env, 'R2_IMAGES_SECRET_ACCESS_KEY');
  if (!accountId || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (/backup/i.test(bucket)) return null;
  if (bucket === setting(env, 'R2_BUCKET') || accessKeyId === setting(env, 'R2_ACCESS_KEY_ID')) return null;
  return { accountId, bucket, accessKeyId, secretAccessKey };
}

/** Whether pictures can be read and uploaded: the pictures bucket is set up. */
export function canStoreProductImages(): boolean {
  return readImagesBucketConfig(process.env) !== null;
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text, 'utf8').digest();

/** The SHA-256 of an empty body: a GET sends none. */
const EMPTY_BODY_HASH = sha256('');

interface R2RequestShape {
  method: 'GET' | 'PUT';
  host: string;
  /** Already URI-encoded; these requests carry no query. */
  path: string;
  /** Headers beside the SigV4 ones, by lower-case name. All of them are signed. */
  headers?: Readonly<Record<string, string>>;
  bodyHash?: string;
}

/** The headers of a request that are signed, sorted by name as SigV4 asks. */
function signedHeaders({ host, headers = {}, bodyHash = EMPTY_BODY_HASH }: R2RequestShape, amzDate: string): [string, string][] {
  return Object.entries({ ...headers, host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate })
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

/** The SigV4 canonical request, for a request with no query. */
export function canonicalR2Request(request: R2RequestShape, amzDate: string): string {
  const headers = signedHeaders(request, amzDate);
  return [
    request.method,
    request.path,
    '',
    ...headers.map(([name, value]) => `${name}:${value}`),
    '',
    headers.map(([name]) => name).join(';'),
    request.bodyHash ?? EMPTY_BODY_HASH,
  ].join('\n');
}

/** The headers that sign `request` at `now`, to send with its own. `host` is signed too; fetch sends it from the address. */
export function signR2Request(
  request: R2RequestShape,
  { accessKeyId, secretAccessKey, now }: { accessKeyId: string; secretAccessKey: string; now: Date },
): Record<'Authorization' | 'x-amz-content-sha256' | 'x-amz-date', string> {
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${REGION}/${SERVICE}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalR2Request(request, amzDate))].join('\n');
  const signingKey = [day, REGION, SERVICE, 'aws4_request'].reduce<string | Buffer>(hmac, `AWS4${secretAccessKey}`);
  const signature = hmac(signingKey, stringToSign).toString('hex');
  const names = signedHeaders(request, amzDate).map(([name]) => name).join(';');
  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
    'x-amz-content-sha256': request.bodyHash ?? EMPTY_BODY_HASH,
    'x-amz-date': amzDate,
  };
}

/**
 * One signed request for the object `key` of the config's bucket; with a body
 * it is a PUT. A request that cannot be made throws the error's name alone:
 * fetch repeats a header it refuses, signature and key id included, in its
 * message, and the routes log messages.
 */
async function sendToR2(
  config: R2ImageConfig,
  key: string,
  put?: { body: Uint8Array<ArrayBuffer>; headers: Record<string, string> },
): Promise<Response> {
  const request: R2RequestShape = {
    method: put ? 'PUT' : 'GET',
    host: `${config.accountId}.r2.cloudflarestorage.com`,
    path: `/${encodeURIComponent(config.bucket)}/${key}`,
    headers: put?.headers,
    bodyHash: put && sha256(put.body),
  };
  try {
    return await fetch(`https://${request.host}${request.path}`, {
      method: request.method,
      headers: { ...put?.headers, ...signR2Request(request, { ...config, now: new Date() }) },
      body: put?.body,
      // The routes set the browser's cache; a signed request is never stored here.
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`R2 request failed (${error instanceof Error ? error.name : 'unknown'})`);
  }
}

/**
 * One picture's bytes, or null when the name is not a plain picture file name,
 * the pictures bucket is not set up or there is no such file. Throws when R2 cannot be
 * reached or refuses; the message carries only the status or the error's name.
 */
export async function readBarProductImage(file: string): Promise<BarProductImage | null> {
  const extension = PICTURE_FILE.exec(file)?.[1];
  if (!extension) return null;
  const config = readImagesBucketConfig(process.env);
  if (!config) return null;

  const response = await sendToR2(config, `${isCustomProductImageFile(file) ? CUSTOM_PREFIX : LIBRARY_PREFIX}${file}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 answered ${response.status}`);
  // The type comes from the name, so whatever R2 stored the file as, only a picture type is served.
  return { bytes: await response.arrayBuffer(), contentType: CONTENT_TYPES[extension] };
}

interface IndexItem {
  file: string;
  updatedAt: string;
}

type IndexItems = Record<string, IndexItem>;

/** The index's items; an entry that names anything but an upload is left out. Throws on a body that is not an index. */
function parseIndex(body: unknown): IndexItems {
  const { version, items } = (body ?? {}) as { version?: unknown; items?: unknown };
  if (version !== 1 || typeof items !== 'object' || items === null) throw new Error('unreadable picture index');
  return Object.fromEntries(Object.entries(items as Record<string, Partial<IndexItem> | null>).flatMap(([key, item]) => (
    typeof item?.file === 'string' && isCustomProductImageFile(item.file)
      ? [[key, { file: item.file, updatedAt: String(item.updatedAt ?? '') }]]
      : []
  )));
}

/** The index and the ETag a rewrite must match; no ETag when there is no index yet. */
async function readIndex(config: R2ImageConfig): Promise<{ items: IndexItems; etag: string | null }> {
  const response = await sendToR2(config, INDEX_OBJECT);
  if (response.status === 404) return { items: {}, etag: null };
  if (!response.ok) throw new Error(`R2 answered ${response.status}`);
  // If-Match compares strongly, and a compressed answer carries the same tag marked weak.
  const etag = response.headers.get('etag')?.replace(/^W\//, '');
  if (!etag) throw new Error('R2 sent no ETag');
  return { items: parseIndex(await response.json()), etag };
}

/** Which product names (`productImageKey`) show an uploaded picture, and which file. Empty when the pictures bucket is not set up. */
export async function readProductImageOverrides(): Promise<ProductImageOverrides> {
  const config = readImagesBucketConfig(process.env);
  if (!config) return {};
  const { items } = await readIndex(config);
  return Object.fromEntries(Object.entries(items).map(([key, item]) => [key, item.file]));
}

/** A name no upload had before, so a browser that kept the old picture never shows it for the new one. */
export function customProductImageFile(key: string, extension: ProductPictureExtension, now: Date): string {
  return `c-${sha256(key).slice(0, 32)}-${now.getTime().toString(36)}.${extension}`;
}

/**
 * Stores a product's new picture and points the product's name at it, in the
 * pictures bucket only. Null when that bucket is not set up. The picture that
 * was there before stays in the bucket, unused.
 */
export async function saveProductImage({ name, bytes, extension }: {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  extension: ProductPictureExtension;
}): Promise<{ key: string; file: string } | null> {
  const config = readImagesBucketConfig(process.env);
  if (!config) return null;

  const now = new Date();
  const key = productImageKey(name);
  const file = customProductImageFile(key, extension, now);
  const stored = await sendToR2(config, `${CUSTOM_PREFIX}${file}`, {
    body: bytes,
    headers: { 'content-type': PRODUCT_PICTURE_TYPES[extension] },
  });
  if (!stored.ok) throw new Error(`R2 answered ${stored.status}`);

  // The rewrite holds only if nobody else rewrote the index since it was read; then it is read again, once.
  for (let attempt = 1; ; attempt += 1) {
    const { items, etag } = await readIndex(config);
    const index = { version: 1, items: { ...items, [key]: { file, updatedAt: now.toISOString() } } };
    const written = await sendToR2(config, INDEX_OBJECT, {
      body: new TextEncoder().encode(JSON.stringify(index)),
      headers: { 'content-type': 'application/json', ...(etag ? { 'if-match': etag } : { 'if-none-match': '*' }) },
    });
    if (written.ok) return { key, file };
    if (written.status !== 412 || attempt === 2) throw new Error(`R2 answered ${written.status}`);
  }
}
