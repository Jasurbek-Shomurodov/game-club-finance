import { buildClientErrorRecord, type ClientErrorSection, type ClientErrorSource } from '@/lib/clientErrors';
import { announcePageFailure } from '@/lib/pageFailures';
import { createClient } from './client';

/** What this page load has sent, so an error that repeats is recorded once. */
const sent = new Set<string>();

/**
 * Records an error of this browser (record_browser_error, migration 271) without
 * waiting for it, and asks for the club's owners to be told when it is a page
 * that failed and not only a chart (SHELL-R69). `section` is the part of the page
 * that failed, when the rest of it works: null for one that has no name, left
 * out when the whole page failed. Never throws: a record that cannot be built
 * or sent is dropped.
 */
export function reportClientError(source: ClientErrorSource, error: unknown, section?: ClientErrorSection | null): void {
  try {
    const record = buildClientErrorRecord(source, error, {
      path: window.location.pathname,
      host: window.location.hostname,
      userAgent: window.navigator.userAgent,
      section,
    });
    const key = JSON.stringify(record);
    // It asks once by itself, and for each club: the record names none, and the next club's owners hear of the same failure too.
    if (source === 'page') announcePageFailure(record.page, section !== undefined);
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
