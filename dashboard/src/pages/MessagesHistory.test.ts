// Render tests for the Message History detail drawer (RISIKO-2.3): the drawer used to render a
// click-time snapshot, so ack/edit/revoke/reaction updates arriving while it was open never
// showed. The drawer now derives its message live from the fresh list by id — these cases drive
// the same invalidation the WebSocket handler performs and assert the open drawer follows, plus
// the deleted state when the row vanishes and the pending-disable on the drawer's Delete.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChatMessage, Session } from '../services/api';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const SESSION: Session = {
  id: 'sess-1',
  name: 'Main Device',
  status: 'ready',
  engineLoaded: true,
  phone: '628111111111',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const MESSAGE: ChatMessage = {
  id: 'msg-1',
  waMessageId: 'wa-1',
  chatId: '6281234567890@c.us',
  from: '628111111111@c.us',
  to: '6281234567890@c.us',
  body: 'halo',
  type: 'text',
  direction: 'outgoing',
  status: 'sent',
  createdAt: '2026-01-01T10:00:00.000Z',
};

let messageRows: ChatMessage[] = [MESSAGE];
let hangDelete = false;
let releaseDelete: (() => void) | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface FetchCall {
  method: string;
  path: string;
}

const fetchCalls: FetchCall[] = [];

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const [pathname, queryString = ''] = path.split('?');
    fetchCalls.push({ method, path });

    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse([SESSION]));

    if (pathname === '/api/sessions/sess-1/messages' && method === 'GET') {
      return Promise.resolve(jsonResponse({ messages: messageRows, total: messageRows.length }));
    }

    if (pathname === '/api/sessions/sess-1/messages' && method === 'DELETE') {
      const ids = new URLSearchParams(queryString).getAll('id');
      const apply = () => {
        messageRows = messageRows.filter(row => !ids.includes(row.id));
        return jsonResponse({ deleted: ids.length });
      };
      if (hangDelete) {
        return new Promise<Response>(resolve => {
          releaseDelete = () => resolve(apply());
        });
      }
      return Promise.resolve(apply());
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type PageModule = typeof import('./MessagesHistory.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MessagesHistory: PageModule['MessagesHistory'];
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
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ MessagesHistory } = await import('./MessagesHistory.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  messageRows = [MESSAGE];
  hangDelete = false;
  releaseDelete = null;
  fetchCalls.length = 0;
});

function renderPage(): void {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(ToastProvider, null, createElement(MessagesHistory))),
    ),
  );
}

/** The same invalidation the WebSocket refresh handler performs when traffic lands. */
async function simulateLiveRefresh(): Promise<void> {
  await rtl.act(async () => {
    await queryClient?.invalidateQueries({ queryKey: ['messageHistory', 'sess-1'] });
  });
}

async function openDrawer(): Promise<HTMLElement> {
  const { screen, fireEvent } = rtl;
  const rowBody = await screen.findByText('halo');
  fireEvent.click(rowBody);
  return screen.findByRole('dialog');
}

test('the open drawer follows ack, edit, and reaction updates from the fresh list', async () => {
  const { within } = rtl;
  renderPage();
  const drawer = await openDrawer();
  within(drawer).getByText('Sent');

  // The message is edited, read, and reacted to while the drawer stays open.
  messageRows = [
    {
      ...MESSAGE,
      body: 'halo edited',
      status: 'read',
      metadata: { reactions: { '👍': '6281234567890@c.us' } },
    },
  ];
  await simulateLiveRefresh();

  await within(drawer).findByText('halo edited');
  within(drawer).getByText('Read');
  within(drawer).getByText(/👍/);
});

test('the drawer shows the deleted state when its message leaves the list', async () => {
  const { screen } = rtl;
  renderPage();
  await openDrawer();

  messageRows = [];
  await simulateLiveRefresh();

  await screen.findByText('Message deleted');
  screen.getByText(/no longer in the history list/);
});

test('the drawer Delete button disables while its request is in flight', async () => {
  const { within, fireEvent, waitFor, screen } = rtl;
  hangDelete = true;
  renderPage();
  const drawer = await openDrawer();

  const deleteButton = within(drawer).getByRole('button', { name: /Delete/ });
  fireEvent.click(deleteButton);
  await waitFor(() => assert.equal((deleteButton as HTMLButtonElement).disabled, true, 'Delete stayed enabled'));
  fireEvent.click(deleteButton);

  const deleteCalls = fetchCalls.filter(call => call.method === 'DELETE');
  assert.equal(deleteCalls.length, 1, 'a second DELETE fired while the first was in flight');

  releaseDelete?.();
  await waitFor(() => assert.ok(!screen.queryByRole('dialog'), 'the drawer stayed open after its own delete'));
});

test('the detail drawer overlay sits on the modal layer above the mobile top bar', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(here, 'MessagesHistory.css'), 'utf8');
  const overlay = css.match(/\.detail-overlay \{[^}]*z-index:\s*(\d+)/);
  assert.ok(overlay, 'detail overlay z-index not found');
  assert.ok(Number(overlay[1]) >= 1000, `detail overlay z-index ${overlay[1]} is below the modal layer`);
});
