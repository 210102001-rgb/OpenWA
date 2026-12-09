// Render smoke tests for the Users page email column/field (same jsdom +
// recorded-fetch harness as Ai.test.ts). The cases pin: the Email column
// renders the address or an em dash, a malformed address is blocked
// client-side, an empty field is sent as null (never an empty string), and
// the API's 409 duplicate-email message lands inline under the field.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const USERS = [
  {
    id: 'user-1',
    username: 'budi',
    displayName: 'Budi Santoso',
    email: 'budi@example.com',
    role: 'operator',
    allowedSessions: ['session-1'],
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'user-2',
    username: 'sari',
    displayName: 'Sari',
    email: null,
    role: 'viewer',
    allowedSessions: ['session-1'],
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const SESSIONS = [
  {
    id: 'session-1',
    name: 'Sesi 1',
    status: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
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
let createShouldConflict = false;
let apiKeyLoadShouldFail = false;

function resetFetchCalls(): void {
  fetchCalls.length = 0;
  createShouldConflict = false;
  apiKeyLoadShouldFail = false;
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

    if (method === 'GET' && pathname === '/api/auth/users') return Promise.resolve(jsonResponse(USERS));
    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse(SESSIONS));
    if (method === 'POST' && pathname === '/api/auth/users') {
      if (createShouldConflict) {
        return Promise.resolve(jsonResponse({ message: 'Email already in use' }, 409));
      }
      return Promise.resolve(jsonResponse({ ...USERS[0], id: 'user-new', ...(body as object) }, 201));
    }
    if (method === 'PUT' && pathname.startsWith('/api/auth/users/')) {
      return Promise.resolve(jsonResponse({ ...USERS[0], ...(body as object) }));
    }
    if (method === 'GET' && /^\/api\/auth\/users\/[^/]+\/api-key$/.test(pathname)) {
      if (apiKeyLoadShouldFail) return Promise.resolve(jsonResponse({ message: 'key store down' }, 500));
      return Promise.resolve(jsonResponse({ keyPrefix: 'owa_live_ab12', isActive: true }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type UsersModule = typeof import('./Users.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let Users: UsersModule['Users'];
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
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Users } = await import('./Users.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderPage(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastProvider, null, createElement(Users)),
    ),
  );
}

async function openCreateModal(screen: RTL['screen'], fireEvent: RTL['fireEvent']): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /Add User/ }));
  fireEvent.change(screen.getByPlaceholderText('e.g. operator1'), { target: { value: 'operator-baru' } });
  fireEvent.change(screen.getByPlaceholderText('Min 6 characters'), { target: { value: 'rahasia1' } });
  fireEvent.click(screen.getByLabelText(/Sesi 1/));
}

test('the Email column shows the address, or an em dash when unset', async () => {
  const { screen } = rtl;
  resetFetchCalls();
  renderPage();

  assert.ok(await screen.findByText('budi@example.com'));
  assert.ok(screen.getByText('Email'));
  const sariRow = screen.getByText('sari').closest('tr');
  assert.ok(sariRow?.textContent?.includes('—'));
});

test('a malformed email is blocked client-side and never sent', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderPage();

  await openCreateModal(screen, fireEvent);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bukan-email' } });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

  assert.ok(await screen.findByText('Enter a valid email address.'));
  assert.equal(findFetchCall('POST', '/api/auth/users'), undefined);
});

test('an empty email field is sent as null, and a 409 duplicate lands inline', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderPage();

  await openCreateModal(screen, fireEvent);
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/auth/users');
    assert.ok(call, 'expected POST /auth/users');
    assert.equal((call!.body as Record<string, unknown>).email, null);
  });

  // Reopen and collide with the API's duplicate-email 409.
  createShouldConflict = true;
  await openCreateModal(screen, fireEvent);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'budi@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

  assert.ok(await screen.findByText('Email already in use'));
});

test('editing a user sends the trimmed email, and clearing it sends null', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderPage();

  await screen.findByText('budi@example.com');
  const budiRow = screen.getByText('budi').closest('tr');
  fireEvent.click(budiRow!.querySelector('button[title="Edit User"]') as HTMLElement);

  const emailInput = (await screen.findByLabelText('Email')) as HTMLInputElement;
  assert.equal(emailInput.value, 'budi@example.com');

  fireEvent.change(emailInput, { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: /^Update$/ }));

  await waitFor(() => {
    const call = findFetchCall('PUT', '/api/auth/users/user-1');
    assert.ok(call, 'expected PUT /auth/users/user-1');
    assert.equal((call!.body as Record<string, unknown>).email, null);
  });
});

test('a failed API-key lookup offers Retry instead of claiming no key exists', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  apiKeyLoadShouldFail = true;
  renderPage();

  const row = (await screen.findByText('budi@example.com')).closest('tr') as HTMLElement;
  fireEvent.click(row.querySelector('button[title="API Key"]') as HTMLElement);

  await screen.findByText(/Could not load this user's API key/);
  assert.equal(screen.queryByText(/No API key exists/), null, 'must not claim the key is missing');
  assert.equal(screen.queryByRole('button', { name: /Regenerate API Key/ }), null);

  apiKeyLoadShouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));

  await screen.findByText(/owa_live_ab12/);
});
