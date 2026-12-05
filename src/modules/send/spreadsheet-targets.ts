import { ParsedContactRow, parseContactRows } from '../phonebook/csv.util';
import { SsrfBlockedError, withSafeFetch } from '../../common/security/ssrf-guard';

/**
 * Fonnte-style spreadsheet send targets: a public Google Sheets link (or any direct https CSV
 * URL) fetched server-side and parsed with the same row formats as phonebook import. Fetches
 * ride the codebase's SSRF guard (withSafeFetch, every redirect hop re-validated) and are
 * https-only, size-capped, and time-capped.
 */

export const SPREADSHEET_MAX_BYTES = 5 * 1024 * 1024;
export const SPREADSHEET_FETCH_TIMEOUT_MS = 15_000;

/**
 * Convert a Google Sheets share/edit URL to its CSV export URL; pass direct CSV URLs through.
 * Throws a caller-facing Error for anything that is not an https URL.
 */
export function toSpreadsheetCsvUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid spreadsheet URL '${rawUrl}'`);
  }
  if (url.protocol !== 'https:') {
    throw new Error('Spreadsheet URL must use https');
  }
  const sheetsMatch = /^\/spreadsheets\/d\/([^/]+)/.exec(url.pathname);
  if (url.hostname === 'docs.google.com' && sheetsMatch) {
    if (url.pathname.includes('/export')) return url.toString();
    const gid = url.searchParams.get('gid') ?? /[#&]gid=(\d+)/.exec(url.hash)?.[1];
    const exportUrl = new URL(`https://docs.google.com/spreadsheets/d/${sheetsMatch[1]}/export`);
    exportUrl.searchParams.set('format', 'csv');
    if (gid) exportUrl.searchParams.set('gid', gid);
    return exportUrl.toString();
  }
  return url.toString();
}

/** Fetch CSV text through the SSRF guard. Injectable for tests. */
export type SpreadsheetFetch = (url: string) => Promise<string>;

async function guardedFetch(url: string): Promise<string> {
  return withSafeFetch(
    url,
    { signal: AbortSignal.timeout(SPREADSHEET_FETCH_TIMEOUT_MS), headers: { accept: 'text/csv, text/plain' } },
    async response => {
      if (!response.ok) {
        throw new Error(`Spreadsheet fetch failed: HTTP ${response.status}`);
      }
      const text = await response.text();
      if (text.length > SPREADSHEET_MAX_BYTES) {
        throw new Error(`Spreadsheet is too large (over ${SPREADSHEET_MAX_BYTES} bytes)`);
      }
      return text;
    },
    { followRedirects: true },
  );
}

/**
 * Resolve a spreadsheet URL to contact rows. Failures are plain Errors with precise,
 * client-safe reasons (SSRF blocks never name the internal address they refused).
 */
export async function fetchSpreadsheetRows(
  rawUrl: string,
  fetchImpl: SpreadsheetFetch = guardedFetch,
): Promise<ParsedContactRow[]> {
  const csvUrl = toSpreadsheetCsvUrl(rawUrl);
  let text: string;
  try {
    text = await fetchImpl(csvUrl);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new Error('Spreadsheet URL is not allowed', { cause: err });
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new Error('Spreadsheet fetch timed out', { cause: err });
    }
    throw err instanceof Error ? err : new Error(String(err), { cause: err });
  }
  return parseContactRows(text);
}
