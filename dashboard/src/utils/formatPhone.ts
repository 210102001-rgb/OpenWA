// Heuristic phone-number formatting for chat display. We deliberately avoid a full
// libphonenumber-js dependency: WhatsApp hands us digits-only user parts (`628123456789`)
// already canonicalised (with the country code prefix in place), so a group-based formatter is
// enough for human-readable display. The raw JID is preserved separately in the UI for the
// technical case where the exact id is needed.

/**
 * Extract the local digits from a WhatsApp JID's user part. Returns null for anything that is
 * not a digits-only user JID (groups, LID privacy ids, status/broadcast/newsletter).
 *
 *   parsePhoneFromJid('628123456789@c.us')   → '628123456789'
 *   parsePhoneFromJid('120363xxx@g.us')      → null  (group)
 *   parsePhoneFromJid('xyz@lid')             → null  (privacy id, not a phone)
 */
export function parsePhoneFromJid(jid: string): string | null {
  if (!jid) return null;
  const [local, domain] = jid.split('@');
  // Only personal-account domains carry a real phone number. LID privacy ids, groups, and
  // status/broadcast/newsletter ids are digit-heavy too but are NOT phones — treating them as one
  // formats a privacy/group id as a fake number (a LID like 262813461250071@lid displayed as
  // "+26 281 346 125 0071").
  if (domain && !domain.startsWith('c.us') && domain !== 's.whatsapp.net') return null;
  // Group participant ids include a colon + device, e.g. `628xxx@c.us:7`. Strip it for display.
  const user = local.split(':')[0];
  if (!/^\d+$/.test(user)) return null;
  return user;
}

/**
 * Format a digits-only phone number (already prefixed with its country code) for display.
 * Indonesian numbers render in the local form Indonesians actually read (`6287845640788` →
 * `087845640788`); other international numbers keep the grouped `+<cc>` form. Short codes pass
 * through; numbers already in local form (leading `0`) are unchanged. Purely cosmetic — the raw
 * JID/digits stay authoritative for any technical use. Mirrors the backend rule in
 * `src/modules/phonebook/phone.util.ts` (`formatPhoneForDisplay`) — keep both in sync.
 *
 *   formatPhoneForDisplay('6287845640788') → '087845640788'
 *   formatPhoneForDisplay('14155552671')   → '+1 415 555 2671'
 *   formatPhoneFromJid('120363xxx@g.us')   → null
 */
export function formatPhoneForDisplay(phoneOrJid: string): string | null {
  let digits = /^\d+$/.test(phoneOrJid) ? phoneOrJid : parsePhoneFromJid(phoneOrJid);
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return digits;
  if (digits.startsWith('62') && digits.length >= 10 && digits.length <= 15) {
    return `0${digits.slice(2)}`;
  }
  if (digits.length <= 6) return `+${digits}`;

  // Country-code heuristic for non-Indonesian numbers: WhatsApp country codes are 1–3 digits.
  // Prefer 2 when possible (covers the common 44/49/91/86… range), fall back to 1 for 11-digit
  // numbers starting with 1 (USA/Canada + a few others).
  const ccLen = digits.length === 11 && digits[0] === '1' ? 1 : 2;

  const cc = digits.slice(0, ccLen);
  const rest = digits.slice(ccLen);
  if (rest.length <= 4) return `+${cc} ${rest}`;
  // Standard display convention: trailing group of 4, then 3-digit groups from the left for the
  // remainder (e.g. US "415 555 2671").
  const last4 = rest.slice(-4);
  const prefix = rest.slice(0, -4);
  const prefixGroups = prefix.match(/.{1,3}/g) ?? [prefix];
  return `+${cc} ${[...prefixGroups, last4].join(' ')}`;
}
