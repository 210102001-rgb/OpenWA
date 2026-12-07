// Render smoke tests for the Rotator page (same jsdom + recorded-fetch harness as
// Autoreply.test.ts). The cases pin: the pool table (entries count + cycle mode),
// the exact create payload built by the entry editor, and validation blocking a
// pool with a bad entry phone.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const POOLS = [
  {
    id: 'pool-1',
    name: 'CS rotation',
    entries: [
      { phone: '6281234567890', weight: 2, label: 'CS A' },
      { phone: '6281298765432', weight: 1 },
    ],
    cycleMode: 'full',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
];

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

function resetFetchCalls(): void {
  fetchCalls.length = 0;
}

function findFetchCall(method: string, path: string): FetchCall | undefined {
  return fetchCalls.find(call => call.method === method && call.path === path);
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

    if (method === 'GET' && pathname === '/api/rotators') return Promise.resolve(jsonResponse(POOLS));

    if (method === 'POST' && pathname === '/api/rotators') {
      return Promise.resolve(jsonResponse({ ...POOLS[0], id: 'pool-new', ...(body as object) }, 201));
    }

    const itemMatch = pathname.match(/^\/api\/rotators\/([^/]+)$/);
    if (method === 'PATCH' && itemMatch) {
      return Promise.resolve(jsonResponse({ ...POOLS[0], id: itemMatch[1], ...(body as object) }));
    }
    if (method === 'DELETE' && itemMatch) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type RotatorModule = typeof import('./Rotator.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Rotator: RotatorModule['Rotator'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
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
  ({ MemoryRouter } = await import('react-router-dom'));
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Rotator } = await import('./Rotator.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderRotator(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        RoleProvider,
        null,
        createElement(
          ToastProvider,
          null,
          createElement(MemoryRouter, { initialEntries: ['/rotator'] }, createElement(Rotator)),
        ),
      ),
    ),
  );
}

test('renders pools with entry counts and cycle mode', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderRotator();

  const cell = await screen.findByText('CS rotation');
  const row = cell.closest('tr') as HTMLElement;
  assert.ok(within(row).getByText('2 entries'));
  assert.ok(within(row).getByText('Full cycle'));
});

test('creating a pool posts name, weighted entries and cycle mode', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderRotator();

  await screen.findByText('CS rotation');
  fireEvent.click(screen.getByRole('button', { name: /New Pool/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Sales rotation' } });
  fireEvent.change(screen.getByLabelText('Cycle mode'), { target: { value: 'partial' } });
  fireEvent.change(screen.getByLabelText('Phone 1'), { target: { value: '081234567890' } });
  fireEvent.change(screen.getByLabelText('Weight 1'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Label 1'), { target: { value: 'Sales A' } });

  fireEvent.click(screen.getByRole('button', { name: /Add entry/ }));
  fireEvent.change(screen.getByLabelText('Phone 2'), { target: { value: '081298765432' } });

  fireEvent.click(screen.getByRole('button', { name: /^Create Pool$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/rotators');
    assert.ok(call, 'expected POST rotators');
    assert.deepEqual(call!.body, {
      name: 'Sales rotation',
      cycleMode: 'partial',
      entries: [
        { phone: '081234567890', weight: 3, label: 'Sales A' },
        { phone: '081298765432', weight: 1 },
      ],
    });
  });
});

test('a bad entry phone blocks saving with a validation error', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderRotator();

  await screen.findByText('CS rotation');
  fireEvent.click(screen.getByRole('button', { name: /New Pool/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Rusak' } });
  fireEvent.change(screen.getByLabelText('Phone 1'), { target: { value: 'bukan-nomor' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create Pool$/ }));

  await screen.findByText('Entry 1: enter a valid phone number');
  assert.equal(findFetchCall('POST', '/api/rotators'), undefined);
});
