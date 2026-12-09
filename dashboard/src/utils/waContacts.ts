import type { Contact, Session } from '../services/api';

/**
 * Pure WhatsApp-contacts logic for the Send picker and the Phonebook import dialog.
 *
 * Session binding is the core invariant: contacts are always loaded for ONE chosen session
 * (GET /sessions/:id/contacts), never merged across sessions/devices, and switching the
 * session clears any selection made under the previous one (the page enforces the clearing;
 * the selection helpers here keep the set operations honest).
 */

export const WA_CONTACTS_PAGE_SIZE = 1000;

/** Absolute ceiling for one address-book walk — mirrors fetchAllPages' maxItems default. */
export const WA_CONTACTS_MAX_ITEMS = 50_000;

export type WaContactPageFetcher = (sessionId: string, limit: number, offset: number) => Promise<Contact[]>;

/**
 * Page through a session's contacts until a short page — address books over 1000 stay whole.
 * Bounded two ways (RISIKO-1.7): an absolute maxItems ceiling, and a repeated-page break — a
 * server that ignores `offset` returns the same full page forever, which the short-page test
 * alone would never stop. A page whose first id repeats the previous page's first id (at a
 * different offset) is that signature; the repeated page is dropped, not duplicated.
 */
export async function fetchAllWaContacts(
  sessionId: string,
  fetchPage: WaContactPageFetcher,
  maxItems: number = WA_CONTACTS_MAX_ITEMS,
): Promise<Contact[]> {
  const all: Contact[] = [];
  let offset = 0;
  let previousFirstId: string | undefined;
  for (;;) {
    const page = await fetchPage(sessionId, WA_CONTACTS_PAGE_SIZE, offset);
    if (page.length > 0 && offset > 0 && page[0].id === previousFirstId) break;
    previousFirstId = page[0]?.id;
    all.push(...page);
    if (page.length < WA_CONTACTS_PAGE_SIZE || all.length >= maxItems) break;
    offset += page.length;
  }
  return all.slice(0, maxItems);
}

export function isSessionReady(session: Session | undefined): boolean {
  return session?.status === 'ready';
}

/**
 * Dialable digits for a contact. Baileys often leaves `number` empty and carries the phone
 * number in the JID local part (`628…@c.us` / `628…@s.whatsapp.net`); lid JIDs (`…@lid`)
 * carry no phone number and stay undialable.
 */
export function waContactDigits(contact: Contact): string {
  const fromNumber = (contact.number ?? '').replace(/\D/g, '');
  if (fromNumber) return fromNumber;
  const match = /^(\d+)@(c\.us|s\.whatsapp\.net)$/.exec(contact.id ?? '');
  return match ? match[1] : '';
}

export function waContactDisplayName(contact: Contact): string {
  return (
    contact.name?.trim() || contact.pushName?.trim() || contact.number?.trim() || waContactDigits(contact) || contact.id
  );
}

/**
 * Whether the contact can actually be messaged: the engine number must resolve to 8–15
 * international digits (mirrors the backend's normalizeInternationalPhone; a lid-only contact
 * has no dialable number).
 */
export function isDialableWaContact(contact: Contact): boolean {
  const digits = waContactDigits(contact);
  if (!digits) return false;
  const international = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  return international.length >= 8 && international.length <= 15;
}

/**
 * The picker's candidate set: address-book contacts (isMyContact; older gateways that omit the
 * flag are treated as address-book) with a dialable number, sorted by display name.
 */
export function selectableWaContacts(contacts: Contact[]): Contact[] {
  return contacts
    .filter(contact => contact.isMyContact !== false && isDialableWaContact(contact))
    .sort((a, b) => waContactDisplayName(a).localeCompare(waContactDisplayName(b)));
}

/** Case-insensitive match on display name or number (digits in the query match digit-wise). */
export function filterWaContacts(contacts: Contact[], search: string): Contact[] {
  const query = search.trim().toLowerCase();
  if (!query) return contacts;
  const queryDigits = query.replace(/\D/g, '');
  return contacts.filter(contact => {
    if (waContactDisplayName(contact).toLowerCase().includes(query)) return true;
    const number = waContactDigits(contact);
    if (number.includes(query)) return true;
    return queryDigits.length > 0 && number.includes(queryDigits);
  });
}

export function toggleWaContactSelection(selectedIds: string[], contactId: string): string[] {
  return selectedIds.includes(contactId) ? selectedIds.filter(id => id !== contactId) : [...selectedIds, contactId];
}

/** Add every filtered contact not already selected (existing selection order is kept). */
export function selectAllFilteredWaContacts(selectedIds: string[], filtered: Contact[]): string[] {
  const next = [...selectedIds];
  for (const contact of filtered) {
    if (!next.includes(contact.id)) next.push(contact.id);
  }
  return next;
}

/** Remove every filtered contact from the selection (selections outside the filter survive). */
export function deselectFilteredWaContacts(selectedIds: string[], filtered: Contact[]): string[] {
  const filteredIds = new Set(filtered.map(contact => contact.id));
  return selectedIds.filter(id => !filteredIds.has(id));
}

/** Unified-send target block for the waContacts source — bound to exactly one session. */
export function buildWaContactsTarget(
  sessionId: string,
  selectedIds: string[],
): { sessionId: string; contactIds: string[] } {
  return { sessionId, contactIds: [...selectedIds] };
}

/** Phonebook WhatsApp-import request body — exactly one source session. */
export function buildWhatsAppImportPayload(sessionId: string): { sessionId: string } {
  return { sessionId };
}

export function spreadsheetTemplatePath(format: 'xlsx' | 'csv'): string {
  return `/messages/send/spreadsheet-template?format=${format}`;
}

export function spreadsheetTemplateFilename(format: 'xlsx' | 'csv'): string {
  return `send-spreadsheet-template.${format}`;
}
