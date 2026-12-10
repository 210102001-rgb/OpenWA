import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyErrorFrom, showFriendlyError, type FriendlyToast } from './friendlyError.ts';

function apiError(message: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), extra);
}

test('known backend errors render the friendly summary, hint, and code', () => {
  const info = friendlyErrorFrom(
    apiError('Session is not connected. The WhatsApp client is not ready.', {
      friendlyMessage: 'Sesi WhatsApp belum terhubung (belum ready).',
      hint: 'Buka halaman Sessions, klik Start.',
      errorCode: 'SESSION_NOT_READY',
    }),
    'fallback',
  );
  assert.equal(info.isFriendly, true);
  assert.equal(info.message, 'Sesi WhatsApp belum terhubung (belum ready).');
  assert.equal(info.hint, 'Buka halaman Sessions, klik Start.');
  assert.equal(info.errorCode, 'SESSION_NOT_READY');
  assert.equal(info.technical, 'Session is not connected. The WhatsApp client is not ready.');
});

test('unknown errors fall back to the technical message verbatim', () => {
  const info = friendlyErrorFrom(new Error('boom'), 'fallback');
  assert.equal(info.isFriendly, false);
  assert.equal(info.message, 'boom');
  assert.equal(info.hint, undefined);
});

test('non-Error values and blank friendly fields use the fallback', () => {
  assert.equal(friendlyErrorFrom('nope', 'fallback').message, 'fallback');
  assert.equal(friendlyErrorFrom(null, 'fallback').message, 'fallback');
  const blank = friendlyErrorFrom(apiError('raw', { friendlyMessage: '  ' }), 'fallback');
  assert.equal(blank.isFriendly, false);
  assert.equal(blank.message, 'raw');
});

test('showFriendlyError passes hint + technical detail to the toast', () => {
  const calls: unknown[][] = [];
  const toast: FriendlyToast = { error: (...args) => calls.push(args) };
  showFriendlyError(
    toast,
    'Failed',
    apiError('raw detail', { friendlyMessage: 'Friendly.', hint: 'Do X.', errorCode: 'X' }),
    'fallback',
  );
  assert.deepEqual(calls, [['Failed', 'Friendly.', { hint: 'Do X.', technical: 'raw detail' }]]);
});

test('showFriendlyError keeps unknown errors as-is with no technical expander', () => {
  const calls: unknown[][] = [];
  const toast: FriendlyToast = { error: (...args) => calls.push(args) };
  showFriendlyError(toast, 'Failed', new Error('raw only'), 'fallback');
  assert.deepEqual(calls, [['Failed', 'raw only', { hint: undefined, technical: undefined }]]);
});
