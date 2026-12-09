import { formatPhoneForDisplay } from './formatPhone.ts';

/**
 * View-only JID shortener for the dashboard. Personal JIDs render as a display phone number
 * (`6287845640788@c.us` → `087845640788`); group ids render as their bare digits; anything that
 * is not plainly a phone/group id (lids, channels, broadcasts, …) is returned untouched so two
 * different address types never look identical. Never used for API calls — the full JID is
 * always kept in `title` attributes and request payloads.
 */
const STRIPPABLE_SERVERS = new Set(['c.us', 's.whatsapp.net', 'g.us']);
const PHONE_SERVERS = new Set(['c.us', 's.whatsapp.net']);

export function shortJid(jid: string | undefined | null): string {
  if (!jid) return '';
  const at = jid.lastIndexOf('@');
  if (at <= 0) return jid;
  const user = jid.slice(0, at);
  const server = jid.slice(at + 1).toLowerCase();
  if (!STRIPPABLE_SERVERS.has(server)) return jid;
  if (!/^\d+$/.test(user)) return jid;
  if (PHONE_SERVERS.has(server)) return formatPhoneForDisplay(user) ?? user;
  return user;
}
