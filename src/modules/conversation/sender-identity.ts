import { userPart } from '../../engine/identity/wa-id';

/**
 * Sender-identity helpers shared by the conversation features (chaining, submission).
 * The inbound message payload is the engine-neutral `IncomingMessage` shape as a plain
 * record (the projector hands `Record<string, unknown>` to the automation pipeline).
 */

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** Trim + lowercase for keyword/menu comparisons. */
export function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The sender's phone digits for state keying and `{sender}` substitution. Group messages
 * carry the participant in `author` (`from` is the group JID). LID senders resolve through
 * the same lid→phone mapping the webhook filters use; when no mapping is known the LID's
 * own digits key the state (consistent per sender, just not dialable). Returns null when
 * the payload carries no usable sender id at all.
 */
export function resolveSenderPhone(
  message: Record<string, unknown>,
  resolveLid: (jid: string) => string | null,
): string | null {
  const direct = str(message.senderPhone);
  if (direct) {
    const digits = direct.replace(/\D/g, '');
    if (digits) return digits;
  }
  const jid = str(message.author) ?? str(message.from);
  if (!jid) return null;
  const resolved = resolveLid(jid);
  if (resolved) {
    const digits = resolved.replace(/\D/g, '');
    if (digits) return digits;
  }
  const digits = userPart(jid).replace(/\D/g, '');
  return digits || null;
}

/** Best-effort sender display name from the message's contact snapshot; null when unknown. */
export function senderDisplayName(message: Record<string, unknown>): string | null {
  const contact = message.contact;
  if (contact && typeof contact === 'object') {
    const record = contact as Record<string, unknown>;
    const name = str(record.pushName) ?? str(record.name) ?? str(record.shortName);
    if (name) return name;
  }
  return null;
}
