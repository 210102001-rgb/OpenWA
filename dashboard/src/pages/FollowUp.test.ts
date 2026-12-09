// Render smoke tests for the Follow Up page (same jsdom + recorded-fetch harness as
// Send.test.ts). The cases pin: pending-only actions, the exact create payload from
// pipe input, run-now + edit wire calls, and pending-cancel vs terminal-delete.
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

const PENDING = {
  id: 'fu-pending',
  sessionId: 'sess-1',
  targets: { phones: ['6281234567890', '6281234567891'] },
  message: 'Halo {name}, sudah dicek?',
  delayMinutes: 1440,
  dueAt: '2026-12-06T02:00:00.000Z',
  status: 'pending',
  batchId: null,
  source: 'standalone',
  sentAt: null,
  createdAt: '2026-12-05T02:00:00.000Z',
  updatedAt: '2026-12-05T02:00:00.000Z',
};

const SENT = {
  id: 'fu-sent',
  sessionId: 'sess-1',
  targets: { groupId: 'group-1' },
  message: 'Promo berakhir besok',
  delayMinutes: 120,
  dueAt: '2026-12-05T04:00:00.000Z',
  status: 'sent',
  batchId: 'batch-9',
  source: 'send',
  sentAt: '2026-12-05T04:00:30.000Z',
  createdAt: '2026-12-05T02:00:00.000Z',
  updatedAt: '2026-12-05T04:00:30.000Z',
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
// Stage-2 audit controls: transient sessions failure + one derived-query failure.
let sessionsFailuresRemaining = 0;
let groupsFail = false;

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
    const [pathname, queryString = ''] = path.split('?');
    const query = new URLSearchParams(queryString);

    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    fetchCalls.push({ method, path, body });

    if (method === 'GET' && pathname === '/api/sessions') {
      if (sessionsFailuresRemaining > 0) {
        sessionsFailuresRemaining -= 1;
        return Promise.resolve(jsonResponse({ message: 'sessions boom' }, 500));
      }
      return Promise.resolve(jsonResponse(SESSIONS));
    }

    if (method === 'GET' && pathname === '/api/phonebook/groups') {
      if (groupsFail) return Promise.resolve(jsonResponse({ message: 'groups boom' }, 500));
      return Promise.resolve(
        jsonResponse([
          {
            id: 'group-1',
            name: 'VIP',
            contactCount: 2,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      );
    }

    if (method === 'GET' && pathname === '/api/follow-ups') {
      const status = query.get('status');
      const rows = [PENDING, SENT].filter(row => !status || row.status === status);
      return Promise.resolve(jsonResponse(rows));
    }

    if (method === 'POST' && pathname === '/api/follow-ups') {
      return Promise.resolve(jsonResponse({ ...PENDING, id: 'fu-new', ...(body as object) }, 201));
    }

    const runMatch = pathname.match(/^\/api\/follow-ups\/([^/]+)\/run-now$/);
    if (method === 'POST' && runMatch) {
      return Promise.resolve(jsonResponse({ id: runMatch[1], status: 'sent', batchId: 'batch-1' }));
    }

    const itemMatch = pathname.match(/^\/api\/follow-ups\/([^/]+)$/);
    if (method === 'PATCH' && itemMatch) {
      return Promise.resolve(jsonResponse({ ...PENDING, id: itemMatch[1], ...(body as object) }));
    }
    if (method === 'DELETE' && itemMatch) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type FollowUpModule = typeof import('./FollowUp.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let FollowUp: FollowUpModule['FollowUp'];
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
  ({ FollowUp } = await import('./FollowUp.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  sessionsFailuresRemaining = 0;
  groupsFail = false;
});

function renderFollowUp(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/follow-up'] }, createElement(FollowUp)),
        ),
      ),
    ),
  );
}

test('renders rows with targets/source/status and pending-only actions', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderFollowUp();

  const pendingCell = await screen.findByText('2 number(s)');
  const pendingRow = pendingCell.closest('tr') as HTMLElement;
  assert.ok(within(pendingRow).getByText('Standalone'));
  assert.ok(within(pendingRow).getByText('Pending'));
  assert.ok(within(pendingRow).getByRole('button', { name: /Run now/ }));
  assert.ok(within(pendingRow).getByRole('button', { name: /Edit/ }));
  assert.ok(within(pendingRow).getByRole('button', { name: /Cancel follow up/ }));

  const sentCell = await screen.findByText('Group: VIP');
  const sentRow = sentCell.closest('tr') as HTMLElement;
  assert.ok(within(sentRow).getByText('From Send'));
  assert.ok(within(sentRow).getByText('Sent'));
  assert.equal(within(sentRow).queryByRole('button', { name: /Run now/ }), null);
  assert.equal(within(sentRow).queryByRole('button', { name: /Edit/ }), null);
  assert.ok(within(sentRow).getByRole('button', { name: /Delete/ }));
});

test('status filter refetches with the status query param', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderFollowUp();

  await screen.findByText('2 number(s)');
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'sent' } });

  await waitFor(() => {
    assert.ok(findFetchCall('GET', '/api/follow-ups?status=sent'), 'expected status-filtered GET');
  });
  await screen.findByText('Group: VIP');
  assert.equal(screen.queryByText('2 number(s)'), null);
});

test('creating from pipe input posts phones, message and numeric delayHours', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderFollowUp();

  await screen.findByText('2 number(s)');
  fireEvent.click(screen.getByRole('button', { name: /New Follow Up/ }));

  fireEvent.change(await screen.findByLabelText('Phone numbers'), {
    target: { value: '081234567890|Budi\n081234567891|Sari' },
  });
  await screen.findByText(/2 recipient\(s\)/);
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Halo {name}, sudah dicek?' } });
  fireEvent.change(screen.getByLabelText('Delay (hours)'), { target: { value: '1.5' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create Follow Up$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/follow-ups');
    assert.ok(call, 'expected POST /api/follow-ups');
    assert.deepEqual(call!.body, {
      sessionId: 'sess-1',
      phones: ['081234567890', '081234567891'],
      countryCode: '62',
      message: 'Halo {name}, sudah dicek?',
      delayHours: 1.5,
    });
  });
});

test('run-now, edit and cancel hit their endpoints with exact bodies', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderFollowUp();

  const pendingCell = await screen.findByText('2 number(s)');
  const row = pendingCell.closest('tr') as HTMLElement;

  fireEvent.click(within(row).getByRole('button', { name: /Run now/ }));
  await waitFor(() => {
    assert.ok(findFetchCall('POST', '/api/follow-ups/fu-pending/run-now'), 'expected run-now POST');
  });
  await screen.findByText('Follow up sent');

  fireEvent.click(within(row).getByRole('button', { name: /Edit/ }));
  fireEvent.change(await screen.findByLabelText('Message'), { target: { value: 'Pesan baru' } });
  fireEvent.change(screen.getByLabelText('Due time'), { target: { value: '2027-01-08T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));

  await waitFor(() => {
    const call = findFetchCall('PATCH', '/api/follow-ups/fu-pending');
    assert.ok(call, 'expected PATCH /api/follow-ups/fu-pending');
    assert.deepEqual(call!.body, { message: 'Pesan baru', dueAt: new Date('2027-01-08T09:00').toISOString() });
  });

  fireEvent.click(within(row).getByRole('button', { name: /Cancel follow up/ }));
  await screen.findByText('Cancel this pending follow up? It will not be sent.');
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Cancel follow up/ }));

  await waitFor(() => {
    assert.ok(findFetchCall('DELETE', '/api/follow-ups/fu-pending'), 'expected DELETE (cancel)');
  });
});

test('a failed sessions load shows an error with Retry instead of an empty page', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderFollowUp();

  await screen.findByText('Could not load sessions.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('2 number(s)');
});

test('a failed groups query shows a retryable error in the create form', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  groupsFail = true;
  renderFollowUp();

  await screen.findByText('2 number(s)');
  fireEvent.click(screen.getByRole('button', { name: /New Follow Up/ }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Group' }));

  await screen.findByText('Could not load this data.');
  groupsFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('option', { name: /VIP/ });
});
