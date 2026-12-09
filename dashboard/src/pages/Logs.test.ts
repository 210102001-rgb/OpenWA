// Render tests for the Logs CSV export failure path (same jsdom + recorded-fetch harness as
// Rotator.test.ts). Before the fix, a failed page-walk silently downloaded only the rows on
// screen — a file that looks complete but drops everything past the failed page. The export
// must now abort with an error toast and download nothing.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const AUDIT_ROW = {
  id: 'log-1',
  action: 'session.start',
  severity: 'info',
  sessionId: 'session-1',
  sessionName: 'Sesi 1',
  apiKeyId: null,
  apiKeyName: null,
  ipAddress: '127.0.0.1',
  method: 'POST',
  path: '/api/sessions/session-1/start',
  statusCode: 200,
  errorMessage: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let secondPageShouldFail = false;
let downloadCount = 0;

function resetState(): void {
  secondPageShouldFail = false;
  downloadCount = 0;
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const pathname = parsed.pathname;

    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse([]));
    if (method === 'GET' && pathname === '/api/audit') {
      const limit = Number(parsed.searchParams.get('limit') ?? '20');
      const offset = Number(parsed.searchParams.get('offset') ?? '0');
      // The on-screen query asks for 20 rows; the export walk asks for 200 and must page
      // again because total (250) exceeds the first walk page.
      if (limit >= 200 && offset > 0 && secondPageShouldFail) {
        return Promise.resolve(jsonResponse({ message: 'page walk exploded' }, 500));
      }
      const total = limit >= 200 ? 250 : 1;
      const count = limit >= 200 ? Math.min(limit, total - offset) : 1;
      return Promise.resolve(
        jsonResponse({
          data: Array.from({ length: count }, (_, i) => ({ ...AUDIT_ROW, id: `log-${offset + i}` })),
          total,
        }),
      );
    }
    if (method === 'GET' && pathname === '/api/audit/api-calls') {
      return Promise.resolve(jsonResponse({ data: [], total: 0 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${pathname}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type LogsModule = typeof import('./Logs.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let Logs: LogsModule['Logs'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  // jsdom has no blob-URL downloads; count createObjectURL calls as "a download happened".
  Object.defineProperty(URL, 'createObjectURL', {
    value: () => {
      downloadCount += 1;
      return 'blob:stub';
    },
    configurable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true });
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Logs } = await import('./Logs.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderLogs(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastProvider, null, createElement(Logs)),
    ),
  );
}

test('a mid-walk export failure toasts an error and downloads nothing', async () => {
  const { screen, fireEvent } = rtl;
  resetState();
  secondPageShouldFail = true;
  renderLogs();

  await screen.findByText('session.start');
  fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));

  await screen.findByText(/Export failed/);
  assert.equal(downloadCount, 0, 'no partial CSV may be downloaded');
});

test('a complete export walk downloads exactly one CSV', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetState();
  renderLogs();

  await screen.findByText('session.start');
  fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));

  await waitFor(() => assert.equal(downloadCount, 1));
});
