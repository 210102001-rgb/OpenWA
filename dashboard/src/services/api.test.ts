// Unit tests for the API client's deadline + 401 behaviour. Before the fix, fetch had no
// timeout (a hung server left every query pending forever) and the 401 path of request() /
// requestText() returned a promise that never settled. These cases pin: a deadline abort
// surfaces as a timeout Error, a caller abort propagates untouched, and a 401 rejects
// (after clearing the stored credential) instead of hanging.
import '../test-helpers/register-hooks.ts';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

type ApiModule = typeof import('./api.ts');

let api: ApiModule;
let installJsdomGlobals: typeof installJsdomGlobalsFn;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  api = await import('./api.ts');
});

function hangingFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), {
        once: true,
      });
    })) as typeof fetch;
}

test('withRequestTimeout rejects a hung request with a timeout error', async () => {
  globalThis.fetch = hangingFetch();
  await assert.rejects(
    api.withRequestTimeout(undefined, 20, signal => fetch('http://localhost/api/sessions', { signal })),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /timed out/);
      assert.equal((err as Error & { code?: string }).code, 'REQUEST_TIMEOUT');
      return true;
    },
  );
});

test('withRequestTimeout propagates a caller abort instead of masking it as a timeout', async () => {
  globalThis.fetch = hangingFetch();
  const caller = new AbortController();
  const pending = api.withRequestTimeout(caller.signal, 60_000, signal =>
    fetch('http://localhost/api/sessions', { signal }),
  );
  caller.abort(new Error('caller cancelled'));
  await assert.rejects(pending, /caller cancelled/);
});

test('requests pass an AbortSignal to fetch so the deadline can bite', async () => {
  let seenSignal: AbortSignal | null | undefined;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    seenSignal = init?.signal;
    return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }) as typeof fetch;

  await api.sessionApi.list();
  assert.ok(seenSignal instanceof AbortSignal, 'fetch should receive the deadline signal');
});

test('a 401 rejects (never hangs) and clears the stored credential', async () => {
  sessionStorage.setItem('openwa_api_key', 'dead-key');
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({ message: 'Invalid API key' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )) as typeof fetch;

  await assert.rejects(api.sessionApi.list(), /login ulang/);
  assert.equal(sessionStorage.getItem('openwa_api_key'), null);
});

test('a 401 on a blob download rejects the same way', async () => {
  globalThis.fetch = (() =>
    Promise.resolve(new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 }))) as typeof fetch;

  await assert.rejects(api.billingApi.downloadInvoiceBlob('inv-1'), /login ulang/);
});
