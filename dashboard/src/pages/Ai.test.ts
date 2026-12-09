// Render smoke tests for the AI page (same jsdom + recorded-fetch harness as
// Rotator.test.ts). The cases pin the write-only key contract end to end (the
// key field starts empty with a bullets+last4 placeholder, saving without
// typing sends no apiKey, typing sends it once), the preset fill, the SSRF
// 400 explanation, knowledge create/search, the test panel transcript, and
// log pagination with the Test badge.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const CONFIG = {
  configured: true,
  baseUrl: 'https://omniroute.124-156-206-95.sslip.io/v1',
  model: 'hermes-best',
  apiKeySet: true,
  apiKeyLast4: 'x9Yz',
  temperature: 0.7,
  maxTokens: 800,
  systemPrompt: null,
  fallbackText: 'Maaf, saya belum bisa menjawab.',
  forwardOnFallback: 'none',
  forwardRotatorId: null,
  historyWindow: 10,
  timeoutMs: 30000,
  minScore: 0.2,
  topK: 4,
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const KNOWLEDGE = [
  {
    id: 'kb-1',
    title: 'Daftar harga',
    content: 'Ongkir flat Rp10.000.',
    tags: ['harga'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
];

const LOGS_PAGE_1 = {
  data: [
    {
      id: 'log-1',
      sessionId: 'session-1',
      chatId: '62812@c.us',
      latencyMs: 1234,
      promptTokens: 120,
      completionTokens: 45,
      retrievedCount: 3,
      fallbackReason: 'none',
      isTest: true,
      createdAt: '2026-01-03T00:00:00.000Z',
    },
  ],
  total: 21,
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
let configShouldReject = false;
let configLoadShouldFail = false;
let presetsShouldFail = false;
let serverModel = CONFIG.model;

function resetFetchCalls(): void {
  fetchCalls.length = 0;
  configShouldReject = false;
  configLoadShouldFail = false;
  presetsShouldFail = false;
  serverModel = CONFIG.model;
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

    if (method === 'GET' && pathname === '/api/ai/config') {
      if (configLoadShouldFail) return Promise.resolve(jsonResponse({ message: 'config store down' }, 500));
      return Promise.resolve(jsonResponse({ ...CONFIG, model: serverModel }));
    }
    if (method === 'PUT' && pathname === '/api/ai/config') {
      if (configShouldReject) {
        return Promise.resolve(jsonResponse({ message: 'baseUrl resolves to a non-public address' }, 400));
      }
      const sent = body as { apiKey?: string | null };
      return Promise.resolve(
        jsonResponse({
          ...CONFIG,
          ...(body as object),
          apiKeySet: sent.apiKey === null ? false : true,
          apiKeyLast4: sent.apiKey ? sent.apiKey.slice(-4) : CONFIG.apiKeyLast4,
        }),
      );
    }
    if (method === 'GET' && pathname === '/api/ai/presets') {
      if (presetsShouldFail) return Promise.resolve(jsonResponse({ message: 'presets down' }, 500));
      return Promise.resolve(
        jsonResponse([
          {
            id: 'omniroute',
            label: 'OmniRoute',
            baseUrl: 'https://omniroute.124-156-206-95.sslip.io/v1',
            model: 'hermes-best',
          },
        ]),
      );
    }
    if (method === 'GET' && pathname === '/api/rotators') return Promise.resolve(jsonResponse([]));
    if (method === 'GET' && pathname === '/api/ai/knowledge') return Promise.resolve(jsonResponse(KNOWLEDGE));
    if (method === 'POST' && pathname === '/api/ai/knowledge') {
      return Promise.resolve(jsonResponse({ ...KNOWLEDGE[0], id: 'kb-new', ...(body as object) }, 201));
    }
    if (method === 'POST' && pathname === '/api/ai/knowledge/search') {
      return Promise.resolve(
        jsonResponse({
          chunks: [{ entryId: 'kb-1', title: 'Daftar harga', score: 0.87, excerpt: 'Ongkir flat Rp10.000.' }],
        }),
      );
    }
    if (method === 'POST' && pathname === '/api/ai/test') {
      return Promise.resolve(
        jsonResponse({
          answer: 'Ongkirnya Rp10.000 flat.',
          chunks: [{ entryId: 'kb-1', title: 'Daftar harga', score: 0.87, excerpt: 'Ongkir flat Rp10.000.' }],
          fallbackReason: 'none',
        }),
      );
    }
    if (method === 'GET' && pathname === '/api/ai/logs') {
      const offset = Number(new URLSearchParams(path.split('?')[1] ?? '').get('offset') ?? 0);
      if (offset > 0) {
        return Promise.resolve(
          jsonResponse({
            data: [{ ...LOGS_PAGE_1.data[0], id: 'log-2', isTest: false, fallbackReason: 'no_knowledge' }],
            total: 21,
          }),
        );
      }
      return Promise.resolve(jsonResponse(LOGS_PAGE_1));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type AiModule = typeof import('./Ai.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let AiPage: AiModule['AiPage'];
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
  ({ AiPage } = await import('./Ai.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderAi(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/ai'] }, createElement(AiPage)),
        ),
      ),
    ),
  );
}

test('config form shows bullets + last4 and saving untouched sends no apiKey', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAi();

  const keyInput = (await screen.findByLabelText('API key')) as HTMLInputElement;
  assert.equal(keyInput.value, '');
  assert.equal(keyInput.placeholder, '••••x9Yz');
  assert.equal(keyInput.type, 'password');
  assert.equal((screen.getByLabelText('Base URL') as HTMLInputElement).value, CONFIG.baseUrl);

  fireEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

  await waitFor(() => {
    const call = findFetchCall('PUT', '/api/ai/config');
    assert.ok(call, 'expected PUT config');
    const body = call!.body as Record<string, unknown>;
    assert.ok(!('apiKey' in body), 'untouched key field must not send apiKey');
    assert.equal(body.baseUrl, CONFIG.baseUrl);
    assert.equal(body.model, 'hermes-best');
    assert.equal(body.forwardRotatorId, null);
  });
});

test('typing a new key sends it once; the preset fills baseUrl and model', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAi();

  const keyInput = (await screen.findByLabelText('API key')) as HTMLInputElement;
  fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://lain.example/v1' } });
  fireEvent.click(screen.getByRole('button', { name: /Use OmniRoute/ }));
  assert.equal((screen.getByLabelText('Base URL') as HTMLInputElement).value, CONFIG.baseUrl);
  assert.equal((screen.getByLabelText('Model') as HTMLInputElement).value, 'hermes-best');

  fireEvent.change(keyInput, { target: { value: 'sk-baru-1234' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

  await waitFor(() => {
    const call = findFetchCall('PUT', '/api/ai/config');
    assert.ok(call, 'expected PUT config');
    assert.equal((call!.body as Record<string, unknown>).apiKey, 'sk-baru-1234');
  });

  // After the save the field clears again and only the new last4 shows.
  await waitFor(() => {
    const refreshed = screen.getByLabelText('API key') as HTMLInputElement;
    assert.equal(refreshed.value, '');
    assert.equal(refreshed.placeholder, '••••1234');
  });
});

test('a backend 400 on save shows the friendly SSRF explanation plus the server message', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  configShouldReject = true;
  renderAi();

  await screen.findByLabelText('API key');
  fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'http://169.254.169.254/latest' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Configuration/ }));

  await screen.findByText(/private or unreachable address/);
  await screen.findByText('baseUrl resolves to a non-public address');
});

test('knowledge tab creates an entry and the retrieval test lists scored chunks', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAi();

  await screen.findByLabelText('API key');
  fireEvent.click(screen.getByRole('tab', { name: /Knowledge/ }));
  await screen.findByText('Daftar harga');

  fireEvent.click(screen.getByRole('button', { name: /New Entry/ }));
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Jam buka' } });
  fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Buka 08.00-21.00 setiap hari.' } });
  fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'jam, operasional' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create Entry$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/ai/knowledge');
    assert.ok(call, 'expected POST knowledge');
    assert.deepEqual(call!.body, {
      title: 'Jam buka',
      content: 'Buka 08.00-21.00 setiap hari.',
      tags: ['jam', 'operasional'],
    });
  });

  fireEvent.change(screen.getByLabelText('Query'), { target: { value: 'berapa ongkir?' } });
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/ai/knowledge/search');
    assert.ok(call, 'expected POST search');
    assert.deepEqual(call!.body, { query: 'berapa ongkir?', topK: 4 });
  });
  await screen.findByText('Score 0.87');
  await screen.findByText('Ongkir flat Rp10.000.');
});

test('test tab runs the pipeline and logs paginate with the Test badge', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAi();

  await screen.findByLabelText('API key');
  fireEvent.click(screen.getByRole('tab', { name: /^Test$/ }));
  fireEvent.change(await screen.findByLabelText('Question'), { target: { value: 'Berapa ongkirnya?' } });
  fireEvent.click(screen.getByRole('button', { name: /Run Test/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/ai/test');
    assert.ok(call, 'expected POST test');
    assert.deepEqual(call!.body, { question: 'Berapa ongkirnya?' });
  });
  await screen.findByText('Ongkirnya Rp10.000 flat.');
  await screen.findByText('Answered');

  fireEvent.click(screen.getByRole('tab', { name: /Logs/ }));
  await screen.findByText('Test');
  await screen.findByText('1234 ms');
  await screen.findByText('Page 1 of 2 (21 runs)');

  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  await screen.findByText('Page 2 of 2 (21 runs)');
  await screen.findByText('No matching knowledge');
});

test('a failed config load shows the error with Retry instead of spinning forever', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  configLoadShouldFail = true;
  renderAi();

  await screen.findByText('config store down');
  configLoadShouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));

  const keyInput = (await screen.findByLabelText('API key')) as HTMLInputElement;
  assert.equal(keyInput.placeholder, '••••x9Yz');
});

test('a background refetch does not clobber unsaved edits', async () => {
  const { screen, fireEvent, act } = rtl;
  resetFetchCalls();
  renderAi();

  const modelInput = (await screen.findByLabelText('Model')) as HTMLInputElement;
  fireEvent.change(modelInput, { target: { value: 'typed-model' } });

  serverModel = 'server-changed-model';
  await act(async () => {
    await queryClient!.invalidateQueries();
  });

  assert.equal((screen.getByLabelText('Model') as HTMLInputElement).value, 'typed-model');
});

test('a failed presets load is surfaced with a retry, not a silently empty picker', async () => {
  const { screen } = rtl;
  resetFetchCalls();
  presetsShouldFail = true;
  renderAi();

  await screen.findByText('Could not load provider presets.');
  assert.ok(screen.getByRole('button', { name: /Retry/ }));
});
