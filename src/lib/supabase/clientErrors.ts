import { buildClientErrorRecord, type ClientErrorSource } from '@/lib/clientErrors';
import { createClient } from './client';

/** What this page load has sent, so an error that repeats is recorded once. */
const sent = new Set<string>();

/**
 * Records an error of this browser (record_client_error, migration 270) without
 * waiting for it. Never throws: a record that cannot be built or sent is dropped.
 */
export function reportClientError(source: ClientErrorSource, error: unknown): void {
  try {
    const record = buildClientErrorRecord(source, error, {
      path: window.location.pathname,
      userAgent: window.navigator.userAgent,
    });
    const key = JSON.stringify(record);
    if (sent.has(key)) return;
    sent.add(key);
    Promise.resolve(createClient().rpc('record_client_error', {
      p_source: record.source,
      p_page: record.page,
      p_name: record.name,
      p_digest: record.digest,
      p_chunk: record.chunk,
      p_frames: record.frames,
      p_browser: record.browser,
    })).catch(() => undefined);
  } catch {
    // Recording is never worth a second error.
  }
}
