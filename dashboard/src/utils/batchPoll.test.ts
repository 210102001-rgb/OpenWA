import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_POLL_MAX_ATTEMPTS,
  BATCH_POLL_MAX_CONSECUTIVE_ERRORS,
  BATCH_POLL_MAX_DURATION_MS,
  nextBatchPollDecision,
  nextConsecutiveErrors,
  type BatchPollRound,
} from './batchPoll.ts';

const round = (overrides: Partial<BatchPollRound>): BatchPollRound => ({
  attempts: 1,
  consecutiveErrors: 0,
  elapsedMs: 2_000,
  foundAll: true,
  allTerminal: false,
  ...overrides,
});

test('polling stops as terminal only when every batch is found and terminal', () => {
  assert.equal(nextBatchPollDecision(round({ allTerminal: true })), 'terminal');
  assert.equal(nextBatchPollDecision(round({ allTerminal: true, foundAll: false })), 'continue');
  assert.equal(nextBatchPollDecision(round({})), 'continue');
});

test('a run of consecutive error rounds stops polling as an error', () => {
  assert.equal(nextBatchPollDecision(round({ consecutiveErrors: BATCH_POLL_MAX_CONSECUTIVE_ERRORS - 1 })), 'continue');
  assert.equal(nextBatchPollDecision(round({ consecutiveErrors: BATCH_POLL_MAX_CONSECUTIVE_ERRORS })), 'error');
});

test('the attempt and duration caps stop polling as a timeout', () => {
  assert.equal(nextBatchPollDecision(round({ attempts: BATCH_POLL_MAX_ATTEMPTS })), 'timeout');
  assert.equal(nextBatchPollDecision(round({ elapsedMs: BATCH_POLL_MAX_DURATION_MS })), 'timeout');
  assert.equal(nextBatchPollDecision(round({ attempts: BATCH_POLL_MAX_ATTEMPTS - 1 })), 'continue');
});

test('terminal wins over the caps when the last round completes the batch', () => {
  assert.equal(nextBatchPollDecision(round({ attempts: BATCH_POLL_MAX_ATTEMPTS, allTerminal: true })), 'terminal');
});

test('the error streak increments on error rounds and resets on a clean round', () => {
  assert.equal(nextConsecutiveErrors(0, 1), 1);
  assert.equal(nextConsecutiveErrors(3, 2), 4);
  assert.equal(nextConsecutiveErrors(3, 0), 0);
});
