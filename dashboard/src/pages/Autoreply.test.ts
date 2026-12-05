// Render smoke tests for the Autoreply page (same jsdom + recorded-fetch harness as
// Send.test.ts). The cases pin: keyword/all-messages + chaining badges, the exact
// create payload (conditions + chaining) built by the chaining editor with its live
// preview, disabling chaining on edit sending chaining:null while preserving
// non-body conditions, and validation blocking an action-less choice.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '../services/api';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const SESSIONS: Session[] = [
  {
    id: 'sess-1',
    name: 'Main Device',
    status: 'ready',
    engineLoaded: true,
    phone: '628111111111',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const RULE_MENU = {
  id: 'rule-menu',
  sessionId: 'sess-1',
  name: 'Menu utama',
  enabled: true,
  conditions: {
    conditions: [
      { field: 'body', operator: 'equals', value: 'menu', caseSensitive: false },
      { field: 'isGroup', operator: 'is', value: false },
    ],
  },
  replyText: 'Halo {name}, pilih menu:',
  chaining: {
    choices: [
      { label: 'Info harga', replyText: 'Harga 10rb' },
      { label: 'Bayar', targetRuleId: 'rule-bayar' },
    ],
    yn: { yes: { replyText: 'Siap' } },
  },
  cooldownSeconds: 60,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const RULE_BAYAR = {
  id: 'rule-bayar',
  sessionId: 'sess-1',
  name: 'Bayar',
  enabled: true,
  conditions: null,
  replyText: 'Transfer ke BCA 123',
  chaining: null,
  cooldownSeconds: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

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

    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse(SESSIONS));

    if (method === 'GET' && pathname === '/api/sessions/sess-1/automation-rules') {
      return Promise.resolve(jsonResponse([RULE_MENU, RULE_BAYAR]));
    }

    if (method === 'POST' && pathname === '/api/sessions/sess-1/automation-rules') {
      return Promise.resolve(jsonResponse({ ...RULE_BAYAR, id: 'rule-new', ...(body as object) }, 201));
    }

    const itemMatch = pathname.match(/^\/api\/sessions\/sess-1\/automation-rules\/([^/]+)$/);
    if (method === 'PUT' && itemMatch) {
      return Promise.resolve(jsonResponse({ ...RULE_MENU, id: itemMatch[1], ...(body as object) }));
    }
    if (method === 'DELETE' && itemMatch) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type AutoreplyModule = typeof import('./Autoreply.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Autoreply: AutoreplyModule['Autoreply'];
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
  ({ Autoreply } = await import('./Autoreply.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderAutoreply(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/autoreply'] }, createElement(Autoreply)),
        ),
      ),
    ),
  );
}

test('renders keyword logic, all-messages and chaining badges', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderAutoreply();

  const menuCell = await screen.findByText('Menu utama');
  const menuRow = menuCell.closest('tr') as HTMLElement;
  assert.ok(within(menuRow).getByText('menu'));
  assert.ok(within(menuRow).getByText('Exact'));
  assert.ok(within(menuRow).getByText('2 choice(s) + Ya/Tidak'));

  const bayarCell = await screen.findByText('Bayar');
  const bayarRow = bayarCell.closest('tr') as HTMLElement;
  assert.ok(within(bayarRow).getByText('All messages'));
  assert.ok(within(bayarRow).getByText('—'));
});

test('creating a rule with chaining posts conditions + chaining and previews the menu', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Promo' } });
  fireEvent.change(screen.getByLabelText('Keyword'), { target: { value: 'promo' } });
  fireEvent.change(screen.getByLabelText('Reply message'), { target: { value: 'Halo {name}, pilih:' } });

  fireEvent.click(screen.getByLabelText('Enable chaining menu'));
  fireEvent.change(screen.getByLabelText('Label 1'), { target: { value: 'Info harga' } });
  fireEvent.change(screen.getByLabelText('Reply text 1'), { target: { value: 'Harga 10rb, {name}' } });

  fireEvent.click(screen.getByRole('button', { name: /Add choice/ }));
  fireEvent.change(screen.getByLabelText('Label 2'), { target: { value: 'Bayar' } });
  fireEvent.change(screen.getByLabelText('Action 2'), { target: { value: 'goto' } });
  fireEvent.change(screen.getByLabelText('Target rule 2'), { target: { value: 'rule-bayar' } });

  fireEvent.click(screen.getByLabelText('Ask Ya/Tidak'));
  fireEvent.change(screen.getByLabelText('Ya (yes) Reply text'), { target: { value: 'Siap, link dikirim' } });

  // Live preview renders the menu exactly as the backend does.
  const preview = await screen.findByText(/1\. Info harga/);
  assert.ok(preview.textContent?.includes('Halo Budi, pilih:'));
  assert.ok(preview.textContent?.includes('2. Bayar'));
  assert.ok(preview.textContent?.includes('Balas *Ya* atau *Tidak*'));

  fireEvent.click(screen.getByRole('button', { name: /^Create Rule$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/sessions/sess-1/automation-rules');
    assert.ok(call, 'expected POST automation-rules');
    assert.deepEqual(call!.body, {
      name: 'Promo',
      replyText: 'Halo {name}, pilih:',
      conditions: {
        conditions: [{ field: 'body', operator: 'contains', value: 'promo', caseSensitive: false }],
      },
      cooldownSeconds: 60,
      enabled: true,
      chaining: {
        choices: [
          { label: 'Info harga', replyText: 'Harga 10rb, {name}' },
          { label: 'Bayar', targetRuleId: 'rule-bayar' },
        ],
        yn: { yes: { replyText: 'Siap, link dikirim' } },
      },
    });
  });
});

test('editing a chaining rule and disabling the menu PUTs chaining:null, preserving other conditions', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderAutoreply();

  const menuCell = await screen.findByText('Menu utama');
  const row = menuCell.closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /Edit/ }));

  const chainingToggle = await screen.findByLabelText('Enable chaining menu');
  assert.equal((chainingToggle as HTMLInputElement).checked, true);
  fireEvent.click(chainingToggle);
  fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));

  await waitFor(() => {
    const call = findFetchCall('PUT', '/api/sessions/sess-1/automation-rules/rule-menu');
    assert.ok(call, 'expected PUT automation-rules/rule-menu');
    const body = call!.body as Record<string, unknown>;
    assert.equal(body.chaining, null);
    assert.deepEqual(body.conditions, {
      conditions: [
        { field: 'body', operator: 'equals', value: 'menu', caseSensitive: false },
        { field: 'isGroup', operator: 'is', value: false },
      ],
    });
  });
});

test('a choice without reply or target blocks saving with a validation error', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Rusak' } });
  fireEvent.change(screen.getByLabelText('Reply message'), { target: { value: 'Halo' } });
  fireEvent.click(screen.getByLabelText('Enable chaining menu'));
  fireEvent.change(screen.getByLabelText('Label 1'), { target: { value: 'Tanpa aksi' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create Rule$/ }));

  await screen.findByText('Every choice needs a reply text or a target rule');
  assert.equal(findFetchCall('POST', '/api/sessions/sess-1/automation-rules'), undefined);
});
