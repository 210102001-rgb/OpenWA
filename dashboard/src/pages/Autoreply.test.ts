// Render smoke tests for the Autoreply page (same jsdom + recorded-fetch harness as
// Send.test.ts). The cases pin: match/poll/forward + chaining badges, the exact
// create payload (multi-condition builder + chaining) built by the editors with
// their live preview, poll creation (chaining forced null), quick-reply + forward
// creation, disabling chaining on edit sending chaining:null while preserving
// conditions, the default-reply section PATCHing device settings separately, and
// validation blocking an action-less choice.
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
  responseType: 'text',
  pollName: null,
  pollOptions: null,
  pollAllowMultipleAnswers: false,
  forwardTo: null,
  forwardRotatorId: null,
  quickReplyId: null,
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
  responseType: 'text',
  pollName: null,
  pollOptions: null,
  pollAllowMultipleAnswers: false,
  forwardTo: null,
  forwardRotatorId: null,
  quickReplyId: null,
  chaining: null,
  cooldownSeconds: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const RULE_POLL = {
  id: 'rule-poll',
  sessionId: 'sess-1',
  name: 'Survei paket',
  enabled: true,
  conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'survei', caseSensitive: false }] },
  replyText: '',
  responseType: 'poll',
  pollName: 'Pilih paket',
  pollOptions: ['Reguler', 'Premium'],
  pollAllowMultipleAnswers: false,
  forwardTo: ['6281234567890'],
  forwardRotatorId: null,
  quickReplyId: null,
  chaining: null,
  cooldownSeconds: 60,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const QUICK_REPLIES = [
  {
    id: 'qr-1',
    sessionId: 'sess-1',
    label: 'Harga',
    text: 'Harga mulai 10rb',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const ROTATORS = [
  {
    id: 'pool-1',
    name: 'CS rotation',
    entries: [{ phone: '6281234567890', weight: 1 }],
    cycleMode: 'full',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const DEVICE_SETTINGS = {
  sessionId: 'sess-1',
  autoread: false,
  silentRead: false,
  autoreplyScope: 'both',
  responseSource: 'autoreply',
  webhookOnConnect: true,
  webhookOnStatus: true,
  forwardAttachment: false,
  autodelete: false,
  inboxEnabled: true,
  defaultReplyEnabled: false,
  defaultReplyText: null,
  ownerNotificationEnabled: false,
  ownerPhone: null,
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
let quickRepliesFail = false;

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

    if (method === 'GET' && pathname === '/api/sessions/sess-1/automation-rules') {
      return Promise.resolve(jsonResponse([RULE_MENU, RULE_BAYAR, RULE_POLL]));
    }

    if (method === 'GET' && pathname === '/api/sessions/sess-1/quick-replies') {
      if (quickRepliesFail) return Promise.resolve(jsonResponse({ message: 'quick replies boom' }, 500));
      return Promise.resolve(jsonResponse(QUICK_REPLIES));
    }

    if (method === 'GET' && pathname === '/api/rotators') {
      return Promise.resolve(jsonResponse(ROTATORS));
    }

    if (method === 'GET' && pathname === '/api/sessions/sess-1/settings') {
      return Promise.resolve(jsonResponse(DEVICE_SETTINGS));
    }

    if (method === 'PATCH' && pathname === '/api/sessions/sess-1/settings') {
      return Promise.resolve(jsonResponse({ ...DEVICE_SETTINGS, ...(body as object) }));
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
  sessionsFailuresRemaining = 0;
  quickRepliesFail = false;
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

test('renders match logic, all-messages, poll/forward and chaining badges', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderAutoreply();

  const menuCell = await screen.findByText('Menu utama');
  const menuRow = menuCell.closest('tr') as HTMLElement;
  assert.ok(within(menuRow).getByText('menu'));
  assert.ok(within(menuRow).getByText('Exact'));
  assert.ok(within(menuRow).getByText('+1 more'));
  assert.ok(within(menuRow).getByText('2 choice(s) + Ya/Tidak'));

  const bayarCell = await screen.findByText('Bayar');
  const bayarRow = bayarCell.closest('tr') as HTMLElement;
  assert.ok(within(bayarRow).getByText('All messages'));
  assert.ok(within(bayarRow).getByText('—'));

  const pollCell = await screen.findByText('Survei paket');
  const pollRow = pollCell.closest('tr') as HTMLElement;
  assert.ok(within(pollRow).getByText('Poll'));
  assert.ok(within(pollRow).getByText('Pilih paket'));
  assert.ok(within(pollRow).getByText('Forward'));
});

test('creating a rule with chaining posts conditions + chaining and previews the menu', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Promo' } });
  fireEvent.click(screen.getByRole('button', { name: /Add condition/ }));
  fireEvent.change(screen.getByLabelText('Keyword 1'), { target: { value: 'promo' } });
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
      responseType: 'text',
      replyText: 'Halo {name}, pilih:',
      pollName: null,
      pollOptions: null,
      pollAllowMultipleAnswers: false,
      forwardTo: [],
      forwardRotatorId: null,
      quickReplyId: null,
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

test('creating a poll rule posts the poll config with chaining forced null', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Survei' } });
  fireEvent.click(screen.getByRole('button', { name: /Add condition/ }));
  fireEvent.change(screen.getByLabelText('Keyword 1'), { target: { value: 'survei' } });

  fireEvent.click(screen.getByLabelText('Poll'));
  // The chaining editor is replaced by the poll note (backend rejects poll + chaining).
  await screen.findByText(/Poll rules cannot carry a chaining menu/);
  fireEvent.change(screen.getByLabelText('Poll question'), { target: { value: 'Pilih paket' } });
  fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: 'Reguler' } });
  fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'Premium' } });
  fireEvent.click(screen.getByLabelText('Allow multiple answers'));

  fireEvent.click(screen.getByRole('button', { name: /^Create Rule$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/sessions/sess-1/automation-rules');
    assert.ok(call, 'expected POST automation-rules');
    const body = call!.body as Record<string, unknown>;
    assert.equal(body.responseType, 'poll');
    assert.equal(body.pollName, 'Pilih paket');
    assert.deepEqual(body.pollOptions, ['Reguler', 'Premium']);
    assert.equal(body.pollAllowMultipleAnswers, true);
    assert.equal(body.chaining, null);
    assert.equal(body.quickReplyId, null);
    assert.deepEqual(body.conditions, {
      conditions: [{ field: 'body', operator: 'contains', value: 'survei', caseSensitive: false }],
    });
  });
});

test('a quick reply covers an empty reply text and forwarding rides along', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Harga cepat' } });
  fireEvent.change(screen.getByLabelText('Quick reply'), { target: { value: 'qr-1' } });
  fireEvent.change(screen.getByLabelText('Forward to numbers'), {
    target: { value: '081234567890\n081298765432' },
  });
  fireEvent.change(screen.getByLabelText('Rotator pool'), { target: { value: 'pool-1' } });

  fireEvent.click(screen.getByRole('button', { name: /^Create Rule$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/sessions/sess-1/automation-rules');
    assert.ok(call, 'expected POST automation-rules');
    const body = call!.body as Record<string, unknown>;
    assert.equal(body.quickReplyId, 'qr-1');
    assert.equal(body.replyText, '');
    assert.deepEqual(body.forwardTo, ['081234567890', '081298765432']);
    assert.equal(body.forwardRotatorId, 'pool-1');
    assert.equal(body.conditions, null);
  });
});

test('the default-reply section PATCHes device settings separately from rules', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(await screen.findByLabelText('Enable default reply'));
  fireEvent.change(screen.getByLabelText('Default reply text'), {
    target: { value: 'Halo {name}, pesanmu sudah kami terima.' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Save default reply/ }));

  await waitFor(() => {
    const call = findFetchCall('PATCH', '/api/sessions/sess-1/settings');
    assert.ok(call, 'expected PATCH settings');
    assert.deepEqual(call!.body, {
      defaultReplyEnabled: true,
      defaultReplyText: 'Halo {name}, pesanmu sudah kami terima.',
    });
  });
  await screen.findByText('Saved');
});

test('a failed sessions load shows an error with Retry instead of the no-devices state', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderAutoreply();

  await screen.findByText('Could not load sessions.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Menu utama');
});

test('a failed quick-replies query shows a retryable error in the rule form', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  quickRepliesFail = true;
  renderAutoreply();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Rule/ }));

  await screen.findByText('Could not load this data.');
  quickRepliesFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('option', { name: /Harga/ });
});
