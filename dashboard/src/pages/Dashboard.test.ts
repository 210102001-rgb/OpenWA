// Render test for the Dashboard disconnect failure path (same jsdom + recorded-fetch
// harness as Rotator.test.ts). Before the fix a failed disconnect only reached
// console.error — the operator saw the session stay connected with no explanation.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const SESSION = {
  id: 'session-1',
  name: 'Sesi 1',
  status: 'ready',
  phone: '628123456789',
  lastActive: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const pathname = new URL(url, 'http://localhost').pathname;

    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse([SESSION]));
    if (method === 'GET' && pathname === '/api/sessions/stats/overview')
      return Promise.resolve(jsonResponse({ total: 1, active: 1, ready: 1, disconnected: 0, byStatus: { ready: 1 } }));
    if (method === 'GET' && pathname === '/api/webhooks') return Promise.resolve(jsonResponse([]));
    if (method === 'GET' && pathname === '/api/stats/overview')
      return Promise.resolve(
        jsonResponse({
          sessions: { active: 1, total: 1, byStatus: { ready: 1 } },
          messages: { sent: 0, received: 0, failed: 0, today: { sent: 0, received: 0 } },
        }),
      );
    if (method === 'GET' && pathname.startsWith('/api/stats/'))
      return Promise.resolve(jsonResponse({ timeSeries: [], byType: {}, bySession: [], topChats: [] }));
    if (method === 'POST' && pathname === '/api/sessions/session-1/stop')
      return Promise.resolve(jsonResponse({ message: 'engine refused to stop' }, 500));

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${pathname}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type DashboardModule = typeof import('./Dashboard.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Dashboard: DashboardModule['Dashboard'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ MemoryRouter } = await import('react-router-dom'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Dashboard } = await import('./Dashboard.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

test('a failed disconnect surfaces an error toast', async () => {
  const { screen, fireEvent } = rtl;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastProvider, null, createElement(MemoryRouter, null, createElement(Dashboard))),
    ),
  );

  fireEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));
  await screen.findByText('Failed to disconnect the session');
  await screen.findByText('engine refused to stop');
});
