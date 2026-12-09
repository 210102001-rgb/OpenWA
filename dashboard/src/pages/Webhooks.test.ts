// Render tests for the Webhooks page pending guards + picker error surfacing (same jsdom +
// recorded-fetch harness as Rotator.test.ts). Before the fix, Create/Edit/Delete had no
// pending disable or handler guard (double-click = duplicate webhook / error toast after a
// successful delete), and sessions/contacts/groups picker failures rendered as empty lists.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const SESSIONS = [{ id: 'session-1', name: 'Sesi 1', status: 'ready' }];

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface FetchCall {
  method: string;
  path: string;
  body?: unknown;
}

const fetchCalls: FetchCall[] = [];
let sessionsShouldFail = false;
let releaseCreate: (() => void) | null = null;

function resetFetchCalls(): void {
  fetchCalls.length = 0;
  sessionsShouldFail = false;
  releaseCreate = null;
}

function countCalls(method: string, pathPart: string): number {
  return fetchCalls.filter(call => call.method === method && call.path.includes(pathPart)).length;
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const [pathname] = path.split('?');

    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    fetchCalls.push({ method, path, body });

    if (method === 'GET' && pathname === '/api/webhooks') return Promise.resolve(jsonResponse([]));
    if (method === 'GET' && pathname === '/api/sessions') {
      if (sessionsShouldFail) return Promise.resolve(jsonResponse({ message: 'sessions down' }, 500));
      return Promise.resolve(jsonResponse(SESSIONS));
    }
    if (method === 'POST' && /^\/api\/sessions\/[^/]+\/webhooks$/.test(pathname)) {
      // Hold the create open so the test can double-click while it is pending.
      return new Promise<Response>(resolve => {
        releaseCreate = () =>
          resolve(
            jsonResponse(
              {
                id: 'wh-1',
                sessionId: 'session-1',
                url: 'https://example.com/hook',
                events: ['message.received'],
                active: true,
              },
              201,
            ),
          );
      });
    }
    if (method === 'GET' && /^\/api\/sessions\/[^/]+\/(contacts|groups)$/.test(pathname)) {
      return Promise.resolve(jsonResponse([]));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type WebhooksModule = typeof import('./Webhooks.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');

let rtl: RTL;
let Webhooks: WebhooksModule['Webhooks'];
let RoleProvider: RoleModule['RoleProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  window.localStorage.setItem('openwa_user_role', 'admin');
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ Webhooks } = await import('./Webhooks.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderWebhooks(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(Webhooks)),
    ),
  );
}

test('double-clicking Create while pending sends exactly one POST', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderWebhooks();

  fireEvent.click(await screen.findByRole('button', { name: /Add Webhook/ }));
  const sessionSelect = await screen.findByDisplayValue(/Select a session|Select Session/i).catch(() => null);
  const select = (sessionSelect ?? document.querySelector('select')) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: 'session-1' } });
  fireEvent.change(screen.getByPlaceholderText('https://...'), { target: { value: 'https://example.com/hook' } });

  const createButton = screen.getByRole('button', { name: /^Create$/ });
  fireEvent.click(createButton);
  await waitFor(() => assert.equal(countCalls('POST', '/webhooks'), 1));
  assert.equal((createButton as HTMLButtonElement).disabled, true, 'Create must disable while pending');

  fireEvent.click(createButton);
  fireEvent.click(createButton);
  assert.equal(countCalls('POST', '/webhooks'), 1, 'extra clicks must not re-POST');

  releaseCreate?.();
  await screen.findByText(/created/i);
});

test('a failed sessions load is surfaced in the create modal, not an empty picker', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsShouldFail = true;
  renderWebhooks();

  fireEvent.click(await screen.findByRole('button', { name: /Add Webhook/ }));
  await screen.findByText('Could not load sessions.');
});
