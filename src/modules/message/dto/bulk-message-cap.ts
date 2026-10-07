import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * Per-request cap for `SendBulkMessageDto.messages`, resolved from the environment so an operator can
 * raise it for their own deployment without a code change (BULK_MAX_MESSAGES_PER_REQUEST).
 *
 * Why the default is 100 and why the cap exists at all
 * ---------------------------------------------------
 * `messages` is not a streaming list: BulkMessageService persists the WHOLE batch as PENDING rows
 * before the first send, and keeps the parsed payload in memory while it drains
 * (bulk-message.service.ts, "Pre-pass: persist EVERY message PENDING before the first send"). The
 * drain rate is bounded by WhatsApp pacing, not by this process: measured on the siak instance on
 * 7 Oct 2026, a 55-message batch took 9 min 39 s and a 97-message batch took 17 min 18 s — about
 * 10.7 s per message. So a batch far beyond 100 holds hundreds of rows and the full payload alive
 * for hours, and anything that restarts the process mid-drain (deploy, OOM, reboot) marks the batch
 * FAILED and silently drops the remainder — while the caller already holds a batchId and believes
 * the send succeeded.
 *
 * 0 is NOT "unlimited" here, unlike BULK_MAX_CONCURRENT_BATCHES: an unbounded request would be
 * bounded only by the in-flight body budget (4 × BODY_SIZE_LIMIT) and by the host's memory, and a
 * single oversized request could take the whole container down — taking the WhatsApp sessions with
 * it. The ceiling exists so the failure stays a clean, visible 400 instead of a crash.
 */
export const DEFAULT_BULK_MAX_MESSAGES = 100;

/**
 * Sanity bound, not a WhatsApp limit. Past this, the in-flight body budget and host memory decide —
 * not the array length — and no batch that large can finish before something restarts.
 *
 * Why 50 000 and not "no bound": the request still has to fit BODY_SIZE_LIMIT (25 MB by default,
 * ~300k plain-text items but far fewer with base64 media), and the whole batch is held in memory and
 * persisted as one row. A bound that high still refuses cleanly with a 400 instead of letting the
 * process die mid-parse — and since the drain runs at ~10.7 s/message (measured, siak, 7 Oct 2026),
 * 50 000 is already about six days of sending.
 */
export const BULK_MAX_MESSAGES_CEILING = 50_000;

/** Blank/unset keeps the default, so an upgrade never loosens the limit on its own. */
export function resolveBulkMaxMessages(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.BULK_MAX_MESSAGES_PER_REQUEST;
  if (raw === undefined || raw.trim() === '') return DEFAULT_BULK_MAX_MESSAGES;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_BULK_MAX_MESSAGES;
  return Math.min(Math.floor(value), BULK_MAX_MESSAGES_CEILING);
}

/**
 * `class-validator`'s ArrayMaxSize with the bound read from the environment at validation time
 * rather than frozen at class-definition time, so the value that decides is the one the running
 * process actually has — including one that arrives after the DTO module was imported.
 */
export function ArrayMaxSizeFromEnv(options?: ValidationOptions) {
  return function (target: object, propertyName: string): void {
    registerDecorator({
      name: 'arrayMaxSizeFromEnv',
      target: target.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          return !Array.isArray(value) || value.length <= resolveBulkMaxMessages();
        },
        defaultMessage(): string {
          return `$property must contain no more than ${resolveBulkMaxMessages()} elements (raise BULK_MAX_MESSAGES_PER_REQUEST to send more per request)`;
        },
      },
    });
  };
}
