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
 * Display-only phone formatting. Stored/sent numbers stay full international digits
 * (see {@link normalizePhone}); this only changes how a number READS to a human:
 * - Indonesian numbers (`62…`, 10–15 digits) render in local form: `6287845640788` → `087845640788`
 * - numbers already in local form (leading `0`) pass through unchanged
 * - other international numbers render grouped with their country code: `14155552671` → `+1 415 555 2671`
 * - short codes (≤6 digits) pass through with a `+` prefix; input without digits returns null
 *   so callers can fall back to the raw value instead of inventing a number.
 *
 * The dashboard mirrors this rule in `dashboard/src/utils/formatPhone.ts` — keep both in sync.
 */
export function formatPhoneForDisplay(input?: string | null): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return digits;
  if (digits.startsWith('62') && digits.length >= 10 && digits.length <= 15) {
    return `0${digits.slice(2)}`;
  }
  if (digits.length <= 6) return `+${digits}`;

  // Country-code heuristic for non-Indonesian numbers: prefer 2 digits (44/49/91/86…),
  // fall back to 1 for 11-digit numbers starting with 1 (USA/Canada).
  const ccLen = digits.length === 11 && digits[0] === '1' ? 1 : 2;
  const cc = digits.slice(0, ccLen);
  const rest = digits.slice(ccLen);
  if (rest.length <= 4) return `+${cc} ${rest}`;
  const last4 = rest.slice(-4);
  const prefixGroups = rest.slice(0, -4).match(/.{1,3}/g) ?? [rest.slice(0, -4)];
  return `+${cc} ${[...prefixGroups, last4].join(' ')}`;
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
