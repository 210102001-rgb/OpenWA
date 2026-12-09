// Render smoke tests for the Templates page Poll tab (same jsdom + recorded-fetch harness as
// Sessions.test.ts). Pins the Fonnte poll editor shape (Message, Choice 1..N, Select
// Single/Multiple), the create payload, and that the existing templates tab still renders.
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

interface PollFixture {
  id: string;
  name: string;
  message: string;
  choices: string[];
  multipleSelect: boolean;
  createdAt: string;
  updatedAt: string;
}

let polls: PollFixture[] = [];

function resetPolls(): void {
  polls = [
    {
      id: 'poll-1',
      name: 'Promo Poll',
      message: 'Pilih promo favorit',
      choices: ['Diskon', 'Gratis ongkir'],
      multipleSelect: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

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
// Stage-2 audit controls: transient sessions failure + templates/polls load failures.
let sessionsFailuresRemaining = 0;
let templatesFail = false;
let pollsFail = false;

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

    if (method === 'GET' && pathname === '/api/sessions') {
      if (sessionsFailuresRemaining > 0) {
        sessionsFailuresRemaining -= 1;
        return Promise.resolve(jsonResponse({ message: 'sessions boom' }, 500));
      }
      return Promise.resolve(jsonResponse(SESSIONS));
    }

    if (method === 'GET' && pathname === '/api/sessions/sess-1/templates') {
      if (templatesFail) return Promise.resolve(jsonResponse({ message: 'templates boom' }, 500));
      return Promise.resolve(
        jsonResponse([
          {
            id: 'template-1',
            sessionId: 'sess-1',
            name: 'Promo Template',
            body: 'Halo {{name}}',
            header: null,
            footer: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      );
    }

    if (method === 'GET' && pathname === '/api/poll-templates') {
      if (pollsFail) return Promise.resolve(jsonResponse({ message: 'polls boom' }, 500));
      return Promise.resolve(jsonResponse(polls));
    }

    if (method === 'POST' && pathname === '/api/poll-templates') {
      const payload = body as Omit<PollFixture, 'id' | 'createdAt' | 'updatedAt'>;
      const created: PollFixture = {
        ...payload,
        id: `poll-${polls.length + 1}`,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      polls.push(created);
      return Promise.resolve(jsonResponse(created, 201));
    }

    const pollMatch = pathname.match(/^\/api\/poll-templates\/([^/]+)$/);
    if (method === 'PATCH' && pollMatch) {
      const index = polls.findIndex(poll => poll.id === pollMatch[1]);
      if (index < 0) return Promise.resolve(jsonResponse({ message: 'not found' }, 404));
      polls[index] = { ...polls[index], ...(body as Partial<PollFixture>) };
      return Promise.resolve(jsonResponse(polls[index]));
    }
    if (method === 'DELETE' && pollMatch) {
      polls = polls.filter(poll => poll.id !== pollMatch[1]);
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type TemplatesModule = typeof import('./Templates.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let Templates: TemplatesModule['Templates'];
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
  // Parallel test files share few CPUs in CI-like sandboxes; the default 1s async timeout flakes
  // on first data renders, so give findBy/waitFor more room.
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Templates } = await import('./Templates.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  sessionsFailuresRemaining = 0;
  templatesFail = false;
  pollsFail = false;
});

function renderTemplates(): { container: HTMLElement } {
  resetPolls();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(ToastProvider, null, createElement(Templates))),
    ),
  );
}

test('the templates tab still renders the existing template library', async () => {
  const { screen } = rtl;
  resetFetchCalls();
  renderTemplates();

  await screen.findByText('Promo Template');
  screen.getByRole('tab', { name: /Templates/ });
  screen.getByRole('tab', { name: /Poll/ });
});

test('the poll tab lists polls and creates one with Fonnte choice fields', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderTemplates();

  await screen.findByText('Promo Template');
  fireEvent.click(screen.getByRole('tab', { name: /Poll/ }));

  await screen.findByText('Promo Poll');
  screen.getByText(/2 choices · Single/);

  fireEvent.change(screen.getByPlaceholderText('e.g., customer-survey'), { target: { value: 'Survei Kepuasan' } });
  fireEvent.change(screen.getByPlaceholderText('What is your favorite promo?'), {
    target: { value: 'Seberapa puas anda?' },
  });
  fireEvent.change(screen.getByLabelText('Choice 1'), { target: { value: 'Sangat puas' } });
  fireEvent.change(screen.getByLabelText('Choice 2'), { target: { value: 'Cukup puas' } });
  fireEvent.click(screen.getByRole('button', { name: /Add Choice/ }));
  fireEvent.change(screen.getByLabelText('Choice 3'), { target: { value: 'Kurang puas' } });
  fireEvent.click(screen.getByRole('radio', { name: /Multiple/ }));
  fireEvent.click(screen.getByRole('button', { name: /Create Poll/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/poll-templates');
    assert.ok(call, 'expected POST /api/poll-templates');
    assert.deepEqual(call!.body, {
      name: 'Survei Kepuasan',
      message: 'Seberapa puas anda?',
      choices: ['Sangat puas', 'Cukup puas', 'Kurang puas'],
      multipleSelect: true,
    });
  });
  await screen.findByText('Survei Kepuasan');
});

test('editing a poll patches it and deleting removes it after confirm', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderTemplates();

  await screen.findByText('Promo Template');
  fireEvent.click(screen.getByRole('tab', { name: /Poll/ }));
  fireEvent.click(await screen.findByText('Promo Poll'));

  const messageInput = screen.getByPlaceholderText('What is your favorite promo?') as HTMLTextAreaElement;
  assert.equal(messageInput.value, 'Pilih promo favorit');
  fireEvent.change(messageInput, { target: { value: 'Promo apa yang paling anda suka?' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));

  await waitFor(() => {
    const call = findFetchCall('PATCH', '/api/poll-templates/poll-1');
    assert.ok(call, 'expected PATCH /api/poll-templates/poll-1');
    assert.equal((call!.body as { message?: string }).message, 'Promo apa yang paling anda suka?');
  });

  fireEvent.click(await screen.findByText('Promo Poll'));
  fireEvent.click(screen.getByRole('button', { name: /Delete Promo Poll/ }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /^Delete$/ }));

  await waitFor(() => {
    assert.ok(findFetchCall('DELETE', '/api/poll-templates/poll-1'));
  });
  await screen.findByText('No polls saved');
});

test('a failed sessions load shows an error with Retry instead of the no-sessions page', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderTemplates();

  await screen.findByText('Could not load sessions.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Promo Template');
});

test('a failed templates load shows a retryable error instead of the empty library', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  templatesFail = true;
  renderTemplates();

  await screen.findByText('Could not load this data.');
  templatesFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Promo Template');
});

test('a failed polls load shows a retryable error in the poll library', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  pollsFail = true;
  renderTemplates();

  await screen.findByText('Promo Template');
  fireEvent.click(screen.getByRole('tab', { name: /Poll/ }));

  await screen.findByText('Could not load this data.');
  pollsFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Promo Poll');
});
