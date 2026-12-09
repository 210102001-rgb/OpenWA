/**
 * Pure stop/continue decision for the Send page's batch-status polling (RISIKO-1.6).
 *
 * The old loop stopped only when every batch was found AND terminal, and swallowed fetch
 * failures — a status endpoint that kept erroring (or a batch that never turned terminal)
 * polled every 2s forever with no message. The decision here bounds the loop three ways:
 * terminal success, a run of consecutive error rounds, and an absolute attempt/duration cap.
 */

export const BATCH_POLL_INTERVAL_MS = 2_000;
/** 10 minutes of 2s polls — long enough for a slow batch, finite for a stuck one. */
export const BATCH_POLL_MAX_ATTEMPTS = 300;
export const BATCH_POLL_MAX_DURATION_MS = 600_000;
/** Error rounds in a row before giving up (a round with any failed status fetch counts). */
export const BATCH_POLL_MAX_CONSECUTIVE_ERRORS = 5;

export interface BatchPollRound {
  /** Poll attempts completed including this round. */
  attempts: number;
  /** Consecutive rounds with at least one failed status fetch, including this round. */
  consecutiveErrors: number;
  /** Milliseconds since polling started. */
  elapsedMs: number;
  /** Every tracked batch was found this round. */
  foundAll: boolean;
  /** Every found batch is in a terminal status. */
  allTerminal: boolean;
}

export type BatchPollDecision = 'continue' | 'terminal' | 'error' | 'timeout';

export function nextBatchPollDecision(round: BatchPollRound): BatchPollDecision {
  if (round.foundAll && round.allTerminal) return 'terminal';
  if (round.consecutiveErrors >= BATCH_POLL_MAX_CONSECUTIVE_ERRORS) return 'error';
  if (round.attempts >= BATCH_POLL_MAX_ATTEMPTS || round.elapsedMs >= BATCH_POLL_MAX_DURATION_MS) return 'timeout';
  return 'continue';
}

/** Fold one round's error count into the consecutive-error streak (a clean round resets it). */
export function nextConsecutiveErrors(previous: number, roundErrorCount: number): number {
  return roundErrorCount > 0 ? previous + 1 : 0;
}
