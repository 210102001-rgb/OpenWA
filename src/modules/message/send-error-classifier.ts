import { HttpException } from '@nestjs/common';
import { isPacingLimitedError } from './send-pacing.service';
import { SsrfBlockedError } from '../../common/security/ssrf-guard';

/**
 * Classification of a failed send for the durable queue's retry decision and for the
 * observability failure breakdown. A failure is either TRANSIENT (worth retrying with
 * backoff: engine timeout, a momentary connection drop, an engine 5xx) or PERMANENT
 * (retrying cannot help: the number is not on WhatsApp, the chatId is malformed, the
 * session/account is forbidden or restricted, a policy gate refused). Unknown engine
 * errors are final: only identified transient faults earn a retry, so an unrecognized
 * failure is never re-sent on a guess.
 */
export type SendFailureCategory =
  | 'not_registered'
  | 'invalid_chat'
  | 'session_forbidden'
  | 'timeout'
  | 'connection'
  | 'engine_5xx'
  | 'pacing_limited'
  | 'blocked'
  | 'send_failed'
  | 'unknown';

export interface SendFailureClassification {
  category: SendFailureCategory;
  /** True when a bounded retry may succeed. */
  transient: boolean;
  /** Stable machine code stored on the message row / batch result. */
  code: string;
}

const PERMANENT_PATTERNS: Array<{ category: SendFailureCategory; code: string; pattern: RegExp }> = [
  {
    category: 'not_registered',
    code: 'NOT_REGISTERED',
    pattern:
      /not (a )?(registered|on whatsapp)|number.*not.*(registered|exist)|no whatsapp account|recipient.*not.*found|user not found|not.*whatsapp user/i,
  },
  {
    category: 'invalid_chat',
    code: 'INVALID_CHAT',
    pattern: /invalid (chat|chatid|jid|number|phone|recipient)|malformed|expected <phone>/i,
  },
  {
    category: 'session_forbidden',
    code: 'SESSION_FORBIDDEN',
    pattern: /forbidden|banned|restricted|account.*(blocked|restricted|suspended)|not authorized|unauthorized/i,
  },
];

const TRANSIENT_PATTERNS: Array<{ category: SendFailureCategory; code: string; pattern: RegExp }> = [
  {
    category: 'timeout',
    code: 'ENGINE_TIMEOUT',
    pattern: /timed? ?out|timeout|deadline exceeded|etimedout/i,
  },
  {
    category: 'connection',
    code: 'CONNECTION_LOST',
    pattern:
      /connection (closed|lost|reset|refused|dropped)|socket.*(closed|hang up)|econnreset|econnrefused|epipe|network|disconnected|not connected|session.*not.*(ready|connected|active)|engine.*not.*(ready|available)|unavailable/i,
  },
  {
    category: 'engine_5xx',
    code: 'ENGINE_5XX',
    pattern: /\b(500|502|503|504)\b|internal server error|bad gateway|service unavailable|gateway timeout/i,
  },
];

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Classify a thrown send error. Pre-engine policy refusals are permanent by definition. */
export function classifySendError(error: unknown): SendFailureClassification {
  if (error instanceof SsrfBlockedError) {
    return { category: 'blocked', transient: false, code: 'SEND_BLOCKED' };
  }
  if (isPacingLimitedError(error)) {
    return { category: 'pacing_limited', transient: false, code: 'SEND_PACING_LIMITED' };
  }
  const message = errorMessageOf(error);
  for (const { category, code, pattern } of PERMANENT_PATTERNS) {
    if (pattern.test(message)) return { category, transient: false, code };
  }
  for (const { category, code, pattern } of TRANSIENT_PATTERNS) {
    if (pattern.test(message)) return { category, transient: true, code };
  }
  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (status >= 500 || status === 408 || status === 429) {
      return { category: status === 429 ? 'pacing_limited' : 'engine_5xx', transient: true, code: 'ENGINE_5XX' };
    }
    if (status >= 400) {
      // A 4xx from the send path is a client/policy fault (bad input, plugin block, media
      // cap): retrying the identical payload cannot succeed.
      return { category: 'send_failed', transient: false, code: 'SEND_FAILED' };
    }
  }
  // Unknown engine fault: final. Retrying an unrecognized failure risks re-sending a
  // message the engine may actually have accepted; only identified transient faults
  // (timeout / connection / 5xx) earn a retry.
  return { category: 'send_failed', transient: false, code: 'SEND_FAILED' };
}

/**
 * Map a stored failure (errorCode + lastError text) onto a breakdown category. Rows
 * written before error codes existed carry neither, so they land in 'unknown' rather
 * than being guessed into a category the data cannot support.
 */
export function failureCategoryOf(
  errorCode: string | null | undefined,
  lastError?: string | null,
): SendFailureCategory {
  switch ((errorCode ?? '').toUpperCase()) {
    case 'NOT_REGISTERED':
      return 'not_registered';
    case 'INVALID_CHAT':
      return 'invalid_chat';
    case 'SESSION_FORBIDDEN':
      return 'session_forbidden';
    case 'ENGINE_TIMEOUT':
      return 'timeout';
    case 'CONNECTION_LOST':
      return 'connection';
    case 'ENGINE_5XX':
      return 'engine_5xx';
    case 'SEND_PACING_LIMITED':
      return 'pacing_limited';
    case 'SEND_BLOCKED':
      return 'blocked';
    case 'SEND_FAILED':
      return lastError ? classifySendError(new Error(lastError)).category : 'send_failed';
    default:
      return lastError ? classifySendError(new Error(lastError)).category : 'unknown';
  }
}

/** Whether a stored batch result may be retried on resume (transient + attempts left). */
export function isRetryableStoredFailure(
  errorCode: string | null | undefined,
  lastError: string | null | undefined,
  attempts: number,
  maxAttempts: number,
): boolean {
  if (attempts >= maxAttempts) return false;
  const category = failureCategoryOf(errorCode, lastError);
  return category === 'timeout' || category === 'connection' || category === 'engine_5xx';
}
