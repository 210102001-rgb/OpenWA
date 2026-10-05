/**
 * View-only JID shortener for the dashboard. `628123456789@c.us` renders as `628123456789`;
 * anything that is not plainly a phone/group id (lids, channels, broadcasts, …) is returned
 * untouched so two different address types never look identical. Never used for API calls —
 * the full JID is always kept in `title` attributes and request payloads.
 */
const STRIPPABLE_SERVERS = new Set(['c.us', 's.whatsapp.net', 'g.us']);

export function shortJid(jid: string | undefined | null): string {
  if (!jid) return '';
  const at = jid.lastIndexOf('@');
  if (at <= 0) return jid;
  const user = jid.slice(0, at);
  const server = jid.slice(at + 1).toLowerCase();
  if (!STRIPPABLE_SERVERS.has(server)) return jid;
  if (!/^\d+$/.test(user)) return jid;
  return user;
}
