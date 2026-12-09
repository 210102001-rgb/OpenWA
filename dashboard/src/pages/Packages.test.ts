// Render tests for the Packages page fixes (same jsdom + recorded-fetch harness as
// Rotator.test.ts). Before the fix: a failed list load toasted the saveError key (wrong
// context), Delete had no pending disable (double-click = second DELETE + error toast),
// and the page never refreshed after mount.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const PKG = {
  id: 'pkg-1',
  name: 'Starter',
  monthlyPrice: 50000,
  annualPrice: 500000,
  currency: 'IDR',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let loadShouldFail = false;
let deleteCalls = 0;
let listCalls = 0;
let releaseDelete: (() => void) | null = null;
let packageDeleted = false;

function resetState(): void {
  loadShouldFail = false;
  deleteCalls = 0;
  listCalls = 0;
  releaseDelete = null;
  packageDeleted = false;
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const pathname = new URL(url, 'http://localhost').pathname;

    if (method === 'GET' && pathname === '/api/billing/packages') {
      listCalls += 1;
      if (loadShouldFail) return Promise.resolve(jsonResponse({ message: 'packages down' }, 500));
      return Promise.resolve(jsonResponse(packageDeleted ? [] : [PKG]));
    }
    if (method === 'DELETE' && pathname === '/api/billing/packages/pkg-1') {
      deleteCalls += 1;
      return new Promise<Response>(resolve => {
        releaseDelete = () => {
          packageDeleted = true;
          resolve(new Response(null, { status: 204 }));
        };
      });
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${pathname}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type PackagesModule = typeof import('./Packages.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let Packages: PackagesModule['Packages'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  window.localStorage.setItem('openwa_user_role', 'admin');
  window.confirm = () => true;
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Packages } = await import('./Packages.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderPackages(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(ToastProvider, null, createElement(Packages))),
    ),
  );
}

test('a failed load toasts the load error, not the save error', async () => {
  const { screen } = rtl;
  resetState();
  loadShouldFail = true;
  renderPackages();

  await screen.findByText('Failed to load packages');
  assert.equal(screen.queryByText('Failed to save package'), null);
});

test('double-clicking Delete while pending sends exactly one DELETE', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetState();
  renderPackages();

  await screen.findByText('Starter');
  const deleteButton = screen.getByRole('button', { name: /Delete/ }) as HTMLButtonElement;
  fireEvent.click(deleteButton);
  await waitFor(() => assert.equal(deleteCalls, 1));
  assert.equal(deleteButton.disabled, true, 'Delete must disable while pending');

  fireEvent.click(deleteButton);
  fireEvent.click(deleteButton);
  assert.equal(deleteCalls, 1, 'extra clicks must not re-DELETE');

  releaseDelete?.();
  await screen.findByText('No packages yet. Create one, or load the defaults.');
  assert.equal(screen.queryByText('Starter'), null);
});

test('window focus refreshes the package list', async () => {
  const { screen, fireEvent } = rtl;
  resetState();
  renderPackages();

  await screen.findByText('Starter');
  const callsBefore = listCalls;
  fireEvent(window, new window.Event('focus'));
  await rtl.waitFor(() => assert.ok(listCalls > callsBefore, 'focus must refetch packages'));
});
