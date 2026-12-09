// Render tests for PluginInstances row-action pending guards (same jsdom + recorded-fetch
// harness as Rotator.test.ts). Before the fix the toggle/regenerate/edit/delete icons had
// no pending disable and runConfirm closed the modal before awaiting, so a second
// regenerate/delete could overlap the first.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const INSTANCE = {
  id: 'inst-row-1',
  instanceId: 'cs-bot',
  sessionScope: null,
  enabled: true,
  config: null,
  ingressUrls: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let deleteCalls = 0;
let releaseDelete: (() => void) | null = null;
let instanceDeleted = false;

function resetState(): void {
  deleteCalls = 0;
  releaseDelete = null;
  instanceDeleted = false;
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const pathname = new URL(url, 'http://localhost').pathname;

    if (method === 'GET' && pathname === '/api/integration/plugins/plugin-1/instances') {
      return Promise.resolve(jsonResponse(instanceDeleted ? [] : [INSTANCE]));
    }
    if (method === 'DELETE' && pathname === '/api/integration/plugins/plugin-1/instances/cs-bot') {
      deleteCalls += 1;
      return new Promise<Response>(resolve => {
        releaseDelete = () => {
          instanceDeleted = true;
          resolve(new Response(null, { status: 204 }));
        };
      });
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${pathname}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type PluginInstancesModule = typeof import('./PluginInstances.tsx');
type ToastModule = typeof import('./Toast.tsx');

let rtl: RTL;
let PluginInstances: PluginInstancesModule['PluginInstances'];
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
  ({ ToastProvider } = await import('./Toast.tsx'));
  ({ PluginInstances } = await import('./PluginInstances.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderInstances(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastProvider, null, createElement(PluginInstances, { pluginId: 'plugin-1' })),
    ),
  );
}

test('a pending delete locks the confirm modal and row icons; extra clicks send one DELETE', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetState();
  const { container } = renderInstances();

  await screen.findByText('cs-bot');
  const deleteIcon = container.querySelector('button[title="Delete"]') as HTMLButtonElement;
  fireEvent.click(deleteIcon);

  await screen.findByText(/Delete instance cs-bot/);
  const confirmButton = container.querySelector('.modal-footer .btn-danger') as HTMLButtonElement;
  fireEvent.click(confirmButton);
  await waitFor(() => assert.equal(deleteCalls, 1));

  assert.equal((confirmButton as HTMLButtonElement).disabled, true, 'confirm must lock while pending');
  assert.equal(deleteIcon.disabled, true, 'row icons must lock while pending');
  assert.ok(screen.queryByText(/Delete instance cs-bot/), 'modal stays open while pending');

  fireEvent.click(confirmButton);
  fireEvent.click(deleteIcon);
  assert.equal(deleteCalls, 1, 'extra clicks must not re-DELETE');

  releaseDelete?.();
  await screen.findByText(/No instances|No plugin instances/i);
});
