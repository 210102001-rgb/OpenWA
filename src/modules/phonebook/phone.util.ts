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
 * Canonicalise a number that comes from WhatsApp itself (an engine contact's `number`), which is
 * already full international digits (E.164 without '+'). Unlike {@link normalizePhone} this never
 * prepends a country code — the engine's digits are authoritative, and prefixing them would
 * silently rewrite a foreign number into a different subscriber. A national-format straggler
 * (leading '0', which the engine should never emit) still routes through {@link normalizePhone}
 * so the stored form matches the phonebook's. Returns null when the result is not 8–15 digits
 * (e.g. a lid-only contact with no dialable number).
 */
export function normalizeInternationalPhone(input: string, countryCode: string = DEFAULT_COUNTRY_CODE): string | null {
  const digits = (input ?? '').replace(/\D/g, '');
  if (digits.startsWith('0')) return tryNormalizePhone(digits, countryCode);
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/**
 * Dialable phone for an engine contact. Baileys often leaves `number` empty and carries the
 * phone number in the JID local part (`628…@c.us` / `628…@s.whatsapp.net`); lid JIDs
 * (`…@lid`) carry no phone number and resolve to null.
 */
export function waContactPhone(contact: { id?: string | null; number?: string | null }): string | null {
  const fromNumber = normalizeInternationalPhone(contact.number ?? '');
  if (fromNumber) return fromNumber;
  const match = /^(\d+)@(c\.us|s\.whatsapp\.net)$/.exec(contact.id ?? '');
  return match ? normalizeInternationalPhone(match[1]) : null;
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
