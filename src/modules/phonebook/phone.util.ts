/**
 * Phone normalization shared by the phonebook and the unified send flow. Fonnte targets are
 * bare numbers interpreted under a country selector; OpenWA chat ids need full international
 * digits, so every phone entering the system is canonicalised here exactly once.
 */

export const DEFAULT_COUNTRY_CODE = '62';

/**
 * Normalize a phone number to international digits (no '+', no separators):
 * - a leading '+' or '00' international prefix is stripped,
 * - a leading '0' (national trunk) is replaced by the country code,
 * - a bare national number gets the country code prepended,
 * - an already-prefixed number is kept as-is.
 *
 * Throws a plain Error with a caller-facing reason when the result is not 8–15 digits.
 */
export function normalizePhone(input: string, countryCode: string = DEFAULT_COUNTRY_CODE): string {
  const cc = (countryCode ?? '').replace(/\D/g, '') || DEFAULT_COUNTRY_CODE;
  let digits = (input ?? '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) {
    digits = cc + digits.slice(1);
  } else if (!digits.startsWith(cc)) {
    digits = cc + digits;
  }
  if (digits.length < 8 || digits.length > 15) {
    throw new Error(`Invalid phone number '${input}': expected 8-15 digits after normalization, got ${digits.length}`);
  }
  return digits;
}

/** Non-throwing twin of {@link normalizePhone} for bulk paths that collect per-row errors. */
export function tryNormalizePhone(input: string, countryCode: string = DEFAULT_COUNTRY_CODE): string | null {
  try {
    return normalizePhone(input, countryCode);
  } catch {
    return null;
  }
}

/**
 * Heuristic used only to tell Fonnte's two pipe layouts apart (`number|name|...` on the Send
 * form vs `name|phone|...` in the import template): a field made solely of digits and phone
 * punctuation with at least 7 digits reads as a phone; anything with letters reads as a name.
 */
export function looksLikePhone(value: string): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return false;
  if (!/^\+?[\d\s\-().]+$/.test(trimmed)) return false;
  return trimmed.replace(/\D/g, '').length >= 7;
}
