import { buildClientErrorRecord, type ClientErrorSection, type ClientErrorSource } from '@/lib/clientErrors';
import { createClient } from './client';

/** What this page load has sent, so an error that repeats is recorded once. */
const sent = new Set<string>();

/**
 * Records an error of this browser (record_browser_error, migration 271) without
 * waiting for it; `section` is the part of the page that failed, when the rest
 * of it works. Never throws: a record that cannot be built or sent is dropped.
 */
export function reportClientError(source: ClientErrorSource, error: unknown, section: ClientErrorSection | null = null): void {
  try {
    const record = buildClientErrorRecord(source, error, {
      path: window.location.pathname,
      host: window.location.hostname,
      userAgent: window.navigator.userAgent,
      section,
    });
    const key = JSON.stringify(record);
    if (sent.has(key)) return;
    sent.add(key);
    Promise.resolve(createClient().rpc('record_browser_error', {
      p_source: record.source,
      p_page: record.page,
      p_name: record.name,
      p_digest: record.digest,
      p_chunk: record.chunk,
      p_frames: record.frames,
      p_browser: record.browser,
      p_section: record.section,
      p_reason: record.reason,
      p_outside: record.outside,
    })).catch(() => undefined);
  } catch {
    // Recording is never worth a second error.
  }
}
