import { parseWaId } from '../../engine/identity/wa-id';

/**
 * Whether a string is a sendable WhatsApp chat id: `<phone>@c.us` (or its raw-protocol
 * twin `@s.whatsapp.net`), `<group>@g.us`, `<lid>@lid`, or `<channel>@newsletter`, with
 * an optional `:<device>` suffix. The local part must be numeric (legacy group ids carry
 * one hyphen: `<creator>-<timestamp>@g.us`).
 *
 * This is the pre-send gate for the send-text/media routes: without it a malformed id
 * like `abc@c.us` travelled all the way to the engine, failed there, and still left a
 * `failed` row in message history. Format-invalid targets are a client error (400)
 * before anything is persisted.
 */
export function isSendableChatId(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) return false;
  const parsed = parseWaId(value);
  if (parsed.device !== undefined && !/^\d+$/.test(parsed.device)) return false;
  switch (parsed.kind) {
    case 'user':
    case 'lid':
    case 'newsletter':
      return /^\d+$/.test(parsed.userPart);
    case 'group':
      return /^\d+(-\d+)?$/.test(parsed.userPart);
    default:
      return false;
  }
}
