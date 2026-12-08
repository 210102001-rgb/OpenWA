import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getQrModalView, isTerminalQrModalView, QR_WAIT_TIMEOUT_MS } from './qrModalState.ts';

test('ready always renders connected, even with no QR code', () => {
  assert.equal(getQrModalView({ status: 'ready', qrCode: '' }), 'connected');
  assert.equal(getQrModalView({ status: 'ready', qrCode: 'data:image/png;base64,QR' }), 'connected');
  assert.equal(getQrModalView({ status: 'ready', waitMs: QR_WAIT_TIMEOUT_MS * 2 }), 'connected');
});

test('qr_ready with a QR code renders the QR', () => {
  assert.equal(getQrModalView({ status: 'qr_ready', qrCode: 'data:image/png;base64,QR' }), 'qr');
  // A QR push can land a beat before the status projection catches up — showing the code the
  // engine already produced beats spinning on the stale status.
  assert.equal(getQrModalView({ status: 'initializing', qrCode: 'data:image/png;base64,QR' }), 'qr');
});

test('pending statuses spin only until the wait budget runs out', () => {
  assert.equal(getQrModalView({ status: 'initializing', waitMs: 0 }), 'loading');
  assert.equal(getQrModalView({ status: 'created', waitMs: QR_WAIT_TIMEOUT_MS - 1 }), 'loading');
  assert.equal(getQrModalView({ status: 'qr_ready', waitMs: QR_WAIT_TIMEOUT_MS }), 'timeout');
  assert.equal(getQrModalView({ status: 'initializing', waitMs: QR_WAIT_TIMEOUT_MS + 5_000 }), 'timeout');
  // A produced QR never times out from under the operator.
  assert.equal(
    getQrModalView({ status: 'qr_ready', qrCode: 'data:image/png;base64,QR', waitMs: QR_WAIT_TIMEOUT_MS * 3 }),
    'qr',
  );
});

test('authenticating is its own waiting view, then times out like the other pending states', () => {
  assert.equal(getQrModalView({ status: 'authenticating', waitMs: 1_000 }), 'authenticating');
  assert.equal(getQrModalView({ status: 'authenticating', waitMs: QR_WAIT_TIMEOUT_MS }), 'timeout');
});

test('terminal statuses render their own message instead of a spinner', () => {
  assert.equal(getQrModalView({ status: 'failed' }), 'failed');
  assert.equal(getQrModalView({ status: 'disconnected' }), 'disconnected');
  assert.equal(getQrModalView({ status: 'action_required' }), 'action_required');
  assert.equal(getQrModalView({ status: undefined }), 'unavailable');
});

test('only terminal views replace the whole modal body', () => {
  for (const view of ['connected', 'failed', 'disconnected', 'action_required', 'unavailable'] as const) {
    assert.equal(isTerminalQrModalView(view), true, view);
  }
  for (const view of ['qr', 'loading', 'authenticating', 'timeout'] as const) {
    assert.equal(isTerminalQrModalView(view), false, view);
  }
});
