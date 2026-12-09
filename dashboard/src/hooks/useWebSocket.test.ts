// Regression tests for the WebSocket recovery wiring (BUG-1.3 / RISIKO-1.8). socket.io-client is
// replaced with an in-memory fake so the hook's socket lifecycle is deterministic: the cases pin
// that (a) a server-initiated disconnect surfaces connectionFailed, (b) reconnect() opens a FRESH
// socket, and (c) the fresh socket receives the envelope handler even when the caller memoises
// its `events` object — the old effect keyed on the `events` identity only re-attached handlers
// by accident of inline-object churn.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import { register } from 'node:module';
import assert from 'node:assert/strict';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

register('../test-helpers/socket-stub-hooks.mjs', import.meta.url);

type RTL = typeof import('@testing-library/react');
type WsModule = typeof import('./useWebSocket.ts');

let rtl: RTL;
let useWebSocket: WsModule['useWebSocket'];
// The stub module instance the redirected 'socket.io-client' import resolves to (same URL, so
// the same registry the hook's io() calls record into).
let sockets: import('../test-helpers/socket-io-stub.mjs').FakeSocket[];
let installJsdomGlobals: typeof installJsdomGlobalsFn;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  window.sessionStorage.setItem('openwa_api_key', 'test-key');
  rtl = await import('@testing-library/react');
  ({ sockets } = await import('../test-helpers/socket-io-stub.mjs'));
  ({ useWebSocket } = await import('./useWebSocket.ts'));
});

afterEach(() => {
  rtl.cleanup();
  sockets.length = 0;
});

test('a server disconnect surfaces connectionFailed and reconnect opens a fresh socket with handlers', () => {
  const statuses: string[] = [];
  // One stable events object across renders — the memoised-caller shape RISIKO-1.8 warns about.
  const stableEvents = {
    onSessionStatus: (event: { status: string }) => statuses.push(event.status),
  };
  const { result, rerender } = rtl.renderHook(() => useWebSocket(stableEvents));

  assert.equal(sockets.length, 1, 'mount should open exactly one socket');
  const first = sockets[0];
  assert.equal(first.handlerCount('message'), 1, 'first socket must carry the envelope handler');

  rtl.act(() => first.fire('connect'));
  assert.equal(result.current.isConnected, true);
  assert.equal(result.current.connectionFailed, false);

  rtl.act(() => first.fire('disconnect', 'io server disconnect'));
  assert.equal(result.current.isConnected, false);
  assert.equal(result.current.connectionFailed, true, 'server disconnect must surface the recoverable failure');

  rerender();
  rtl.act(() => result.current.reconnect());
  assert.equal(sockets.length, 2, 'reconnect must open a fresh socket');
  const second = sockets[1];
  assert.equal(first.disconnected, true, 'reconnect must tear down the dead socket');
  assert.equal(
    second.handlerCount('message'),
    1,
    'the reconnected socket must receive the envelope handler even with a memoised events object',
  );

  rtl.act(() => second.fire('connect'));
  assert.equal(result.current.connectionFailed, false, 'a successful reconnect clears the failure state');

  rtl.act(() =>
    second.fire('message', {
      type: 'event',
      timestamp: '2026-01-01T00:00:00.000Z',
      payload: { event: 'session.status', sessionId: 'sess-1', data: { status: 'ready' } },
    }),
  );
  assert.deepEqual(statuses, ['ready'], 'envelopes on the reconnected socket must reach the caller');
});

test('the handler reads the latest callbacks, not the ones captured at socket creation', () => {
  const seen: string[] = [];
  const { rerender } = rtl.renderHook(
    ({ label }: { label: string }) =>
      useWebSocket({
        onSessionStatus: event => seen.push(`${label}:${event.status}`),
      }),
    { initialProps: { label: 'first' } },
  );

  const socket = sockets[0];
  rerender({ label: 'second' });
  rtl.act(() =>
    socket.fire('message', {
      type: 'event',
      timestamp: '2026-01-01T00:00:00.000Z',
      payload: { event: 'session.status', sessionId: 'sess-1', data: { status: 'failed' } },
    }),
  );
  assert.deepEqual(seen, ['second:failed'], 'a re-rendered callback must win over the captured one');
});
