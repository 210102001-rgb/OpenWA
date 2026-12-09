// Render smoke tests for the Submission page (same jsdom + recorded-fetch harness as
// Send.test.ts). The cases pin the behaviours most likely to regress silently: the table
// (keyword/logic/question + response counts), the exact create payload built by the
// questions editor, the Review answers table + export wire call, and the Start flow
// surfacing the backend's precise 400 verbatim.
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

const FORM = {
  id: 'form-1',
  sessionId: 'sess-1',
  name: 'Pendaftaran',
  keyword: 'daftar',
  matchLogic: 'contains',
  opening: 'Halo {name}',
  questions: [
    { text: 'Nama lengkap?', type: 'text' },
    { text: 'Pilih paket', type: 'choice', choices: ['Reguler', 'Premium'] },
  ],
  closing: 'Makasih {name}',
  cancelMessage: 'Dibatalkan',
  cancelKeyword: 'batal',
  adminNumbers: ['62812999888777'],
  webhookUrl: null,
  saveToGroupId: null,
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const RESPONSES = [
  {
    id: 'resp-1',
    formId: 'form-1',
    sessionId: 'sess-1',
    senderPhone: '6281234567890',
    senderName: 'Budi',
    answers: [
      { question: 'Nama lengkap?', answer: 'Budi Santoso' },
      { question: 'Pilih paket', answer: 'Premium' },
    ],
    completedAt: '2026-12-05T02:00:00.000Z',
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
// Stage-2 audit controls: transient sessions failure + one derived-query failure.
let sessionsFailuresRemaining = 0;
let responsesFail = false;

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
      return Promise.resolve(
        jsonResponse([
          {
            id: 'group-1',
            name: 'VIP',
            contactCount: 1,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      );
    }

    if (method === 'GET' && pathname === '/api/submissions') {
      const sessionId = query.get('sessionId');
      return Promise.resolve(jsonResponse(sessionId && sessionId !== 'sess-1' ? [] : [FORM]));
    }

    if (method === 'POST' && pathname === '/api/submissions') {
      return Promise.resolve(jsonResponse({ ...FORM, id: 'form-2', ...(body as object) }, 201));
    }

    const responsesMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/responses$/);
    if (method === 'GET' && responsesMatch) {
      if (responsesFail) return Promise.resolve(jsonResponse({ message: 'responses boom' }, 500));
      const limit = Number(query.get('limit') ?? RESPONSES.length);
      const offset = Number(query.get('offset') ?? 0);
      return Promise.resolve(jsonResponse({ data: RESPONSES.slice(offset, offset + limit), total: RESPONSES.length }));
    }

    const exportMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/responses\/export$/);
    if (method === 'GET' && exportMatch) {
      return Promise.resolve(
        new Response('phone,name,completedAt\n6281234567890,Budi,2026-12-05', {
          status: 200,
          headers: { 'Content-Type': 'text/csv' },
        }),
      );
    }

    const startMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/start$/);
    if (method === 'POST' && startMatch) {
      const phone = (body as { phone?: string } | undefined)?.phone ?? '';
      if (phone.includes('9999')) {
        return Promise.resolve(
          jsonResponse({ message: "Session 'Main Device' is not active. Start the session first." }, 400),
        );
      }
      return Promise.resolve(
        jsonResponse(
          { stateId: 'state-1', formId: startMatch[1], senderPhone: '6281234567890', questionCount: 2 },
          202,
        ),
      );
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type SubmissionModule = typeof import('./Submission.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Submission: SubmissionModule['Submission'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  // jsdom lacks blob URLs; the export download helper needs them.
  URL.createObjectURL = () => 'blob:stub';
  URL.revokeObjectURL = () => undefined;
  window.localStorage.setItem('openwa_user_role', 'admin');
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ MemoryRouter } = await import('react-router-dom'));
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Submission } = await import('./Submission.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  sessionsFailuresRemaining = 0;
  responsesFail = false;
});

function renderSubmission(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/submission'] }, createElement(Submission)),
        ),
      ),
    ),
  );
}

test('renders the forms table with keyword logic, question and response counts', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderSubmission();

  const nameCell = await screen.findByText('Pendaftaran');
  const row = nameCell.closest('tr') as HTMLElement;
  assert.ok(within(row).getByText('Main Device'));
  assert.ok(within(row).getByText('daftar'));
  assert.ok(within(row).getByText('Contains'));
  assert.ok(within(row).getByText('2 question(s)'));
  // Response count arrives via the responses endpoint total.
  await within(row).findByText('1');
});

test('creating a form posts the exact payload built by the questions editor', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderSubmission();

  await screen.findByText('Pendaftaran');
  fireEvent.click(screen.getByRole('button', { name: /New Submission/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Survei' } });
  fireEvent.change(screen.getByLabelText('Keyword'), { target: { value: 'survei' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Contains' }));
  fireEvent.change(screen.getByLabelText('Opening message'), { target: { value: 'Halo {name}' } });
  fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Nama lengkap?' } });

  fireEvent.click(screen.getByRole('button', { name: /Add question/ }));
  fireEvent.change(screen.getByLabelText('Question 2'), { target: { value: 'Pilih paket' } });
  fireEvent.change(screen.getByLabelText('Type 2'), { target: { value: 'choice' } });
  fireEvent.change(screen.getByLabelText('Question 2 Choice 1'), { target: { value: 'Reguler' } });
  fireEvent.change(screen.getByLabelText('Question 2 Choice 2'), { target: { value: 'Premium' } });

  fireEvent.change(screen.getByLabelText('Closing message'), { target: { value: 'Makasih {name}' } });
  fireEvent.change(screen.getByLabelText('Cancel message'), { target: { value: 'Dibatalkan' } });
  fireEvent.change(screen.getByLabelText('Admin numbers'), { target: { value: '0812999888777' } });
  fireEvent.change(screen.getByLabelText('Save to group'), { target: { value: 'group-1' } });

  fireEvent.click(screen.getByRole('button', { name: /^Create Submission$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/submissions');
    assert.ok(call, 'expected POST /api/submissions');
    assert.deepEqual(call!.body, {
      sessionId: 'sess-1',
      name: 'Survei',
      keyword: 'survei',
      matchLogic: 'contains',
      opening: 'Halo {name}',
      questions: [
        { text: 'Nama lengkap?', type: 'text' },
        { text: 'Pilih paket', type: 'choice', choices: ['Reguler', 'Premium'] },
      ],
      closing: 'Makasih {name}',
      cancelMessage: 'Dibatalkan',
      cancelKeyword: 'batal',
      adminNumbers: ['0812999888777'],
      saveToGroupId: 'group-1',
      enabled: true,
    });
  });
});

test('review shows answers per question and export hits the export endpoint', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderSubmission();

  const nameCell = await screen.findByText('Pendaftaran');
  const row = nameCell.closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /Review/ }));

  await screen.findByText('Budi Santoso');
  assert.ok(screen.getByText('6281234567890'));
  assert.ok(screen.getByText('Premium'));
  assert.ok(screen.getByText('Nama lengkap?'));
  assert.ok(screen.getByText('Page 1 of 1'));

  fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
  await waitFor(() => {
    assert.ok(findFetchCall('GET', '/api/submissions/form-1/responses/export?format=csv'), 'expected CSV export GET');
  });
});

test('start posts the respondent and surfaces the backend 400 verbatim', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderSubmission();

  const nameCell = await screen.findByText('Pendaftaran');
  const row = nameCell.closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /^Start$/ }));

  fireEvent.change(await screen.findByLabelText('Respondent phone'), { target: { value: '081299990000' } });
  fireEvent.click(screen.getByRole('button', { name: /Start form/ }));

  await screen.findByText("Session 'Main Device' is not active. Start the session first.");

  fireEvent.change(screen.getByLabelText('Respondent phone'), { target: { value: '081234567890' } });
  fireEvent.change(screen.getByLabelText('Respondent name (optional)'), { target: { value: 'Budi' } });
  fireEvent.click(screen.getByRole('button', { name: /Start form/ }));

  await waitFor(() => {
    const calls = fetchCalls.filter(call => call.method === 'POST' && call.path === '/api/submissions/form-1/start');
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body, { phone: '081234567890', name: 'Budi', countryCode: '62' });
  });
});

test('a failed sessions load shows an error with Retry instead of an empty page', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderSubmission();

  await screen.findByText('Could not load sessions.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Pendaftaran');
});

test('a failed responses query shows an error in review instead of no-responses', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  responsesFail = true;
  renderSubmission();

  const nameCell = await screen.findByText('Pendaftaran');
  const row = nameCell.closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /Review/ }));

  await screen.findByText('Could not load this data.');
  responsesFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Budi Santoso');
});
