// Render smoke tests for the Flow page (same jsdom + recorded-fetch harness as
// Rotator.test.ts). The cases pin: the per-device list with trigger summary,
// creation posting the start→end seed definition, canvas wiring by pointer
// drag (port → node) ending in an exact PATCH payload, client validation
// blocking a save, a backend 400 highlighting the offending node, and the
// simulator transcript.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const SESSION = { id: 'session-1', name: 'Toko Utama', status: 'ready', createdAt: '', updatedAt: '' };

const FLOW = {
  id: 'flow-1',
  sessionId: 'session-1',
  name: 'Menu utama',
  enabled: true,
  priority: 5,
  exitKeywords: ['batal', 'menu'],
  exitMessage: null,
  definition: {
    nodes: [
      { id: 'start', type: 'start', position: { x: 40, y: 120 }, data: { anyMessage: true } },
      { id: 'end', type: 'end', position: { x: 340, y: 120 }, data: {} },
    ],
    edges: [{ id: 'edge_1', source: 'start', target: 'end' }],
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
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
let rotatorsFail = false;
let patchShouldFail = false;

function resetFetchCalls(): void {
  fetchCalls.length = 0;
  patchShouldFail = false;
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
      return Promise.resolve(jsonResponse([SESSION]));
    }
    if (method === 'GET' && pathname === '/api/flows') return Promise.resolve(jsonResponse([FLOW]));
    if (method === 'GET' && pathname === '/api/rotators') {
      if (rotatorsFail) return Promise.resolve(jsonResponse({ message: 'rotators boom' }, 500));
      return Promise.resolve(jsonResponse([]));
    }
    if (method === 'GET' && pathname === '/api/submissions') return Promise.resolve(jsonResponse([]));

    if (method === 'POST' && pathname === '/api/flows') {
      return Promise.resolve(jsonResponse({ ...FLOW, id: 'flow-new', ...(body as object) }, 201));
    }

    if (method === 'POST' && pathname === '/api/flows/flow-1/simulate') {
      return Promise.resolve(
        jsonResponse({
          status: 'completed',
          steps: [
            { nodeId: 'start', type: 'start', action: 'triggered', detail: 'matched any message' },
            { nodeId: 'end', type: 'end', action: 'finished', detail: 'run completed' },
          ],
          variables: { name: 'Budi' },
        }),
      );
    }

    const itemMatch = pathname.match(/^\/api\/flows\/([^/]+)$/);
    if (method === 'PATCH' && itemMatch) {
      if (patchShouldFail) {
        return Promise.resolve(jsonResponse({ message: "node 'end': submission form 'x' was not found" }, 400));
      }
      return Promise.resolve(jsonResponse({ ...FLOW, id: itemMatch[1], ...(body as object) }));
    }
    if (method === 'DELETE' && itemMatch) return Promise.resolve(new Response(null, { status: 204 }));

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type FlowModule = typeof import('./Flow.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let FlowPage: FlowModule['FlowPage'];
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
  ({ FlowPage } = await import('./Flow.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  sessionsFailuresRemaining = 0;
  rotatorsFail = false;
});

function renderFlow(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/flow'] }, createElement(FlowPage)),
        ),
      ),
    ),
  );
}

/** Drag from a node's output port to a canvas point (jsdom rects are all zero,
 * so world = client - viewport offset 16 at scale 1). */
function dragPortTo(container: HTMLElement, sourceId: string, handle: string, clientX: number, clientY: number): void {
  const { fireEvent } = rtl;
  const port = container.querySelector(`[data-port-source="${sourceId}"][data-port-handle="${handle}"]`);
  assert.ok(port, `port ${sourceId}/${handle} exists`);
  const canvas = container.querySelector('.flow-canvas');
  assert.ok(canvas);
  fireEvent.pointerDown(port as Element, { clientX: 0, clientY: 0, pointerId: 1, button: 0 });
  fireEvent.pointerMove(canvas as Element, { clientX, clientY, pointerId: 1 });
  fireEvent.pointerUp(canvas as Element, { clientX, clientY, pointerId: 1 });
}

test('lists flows for the selected device with trigger summary and priority', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderFlow();

  const cell = await screen.findByText('Menu utama');
  const row = cell.closest('tr') as HTMLElement;
  assert.ok(within(row).getByText('Any message'));
  assert.ok(within(row).getByText('5'));
  assert.ok(within(row).getByText('Enabled'));
});

test('creating a flow posts the start-to-end seed definition and opens the editor', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  const { container } = renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /New Flow/ }));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Promo' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create Flow$/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/flows');
    assert.ok(call, 'expected POST flows');
    assert.deepEqual(call!.body, {
      sessionId: 'session-1',
      name: 'Promo',
      definition: {
        nodes: [
          { id: 'start', type: 'start', position: { x: 40, y: 120 }, data: { anyMessage: true } },
          { id: 'end', type: 'end', position: { x: 340, y: 120 }, data: {} },
        ],
        edges: [{ id: 'edge_1', source: 'start', target: 'end' }],
      },
    });
  });

  // The editor opened on the canvas with both seed nodes.
  await screen.findByText('Edit Flow: Promo');
  assert.ok(container.querySelector('[data-node-id="start"]'));
  assert.ok(container.querySelector('[data-node-id="end"]'));
});

test('wiring a Send Text node on the canvas saves the exact definition', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  const { container } = renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
  await screen.findByText('Edit Flow: Menu utama');

  fireEvent.click(screen.getByRole('button', { name: /Send Text/ }));
  const textNode = await waitFor(() => {
    const node = container.querySelector('[data-node-id="send_text_1"]');
    assert.ok(node);
    return node;
  });
  assert.ok(textNode);

  // The new node lands at (192, 136); end sits at (340, 120). Drop points are
  // client coords = world + 16 (viewport offset, scale 1, zero rects in jsdom).
  dragPortTo(container, 'start', 'default', 220, 160);
  dragPortTo(container, 'send_text_1', 'default', 380, 150);

  fireEvent.change(screen.getByLabelText('Message text'), { target: { value: 'Halo {name}!' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Flow/ }));

  await waitFor(() => {
    const call = findFetchCall('PATCH', '/api/flows/flow-1');
    assert.ok(call, 'expected PATCH flow');
    const body = call!.body as {
      name: string;
      exitKeywords: string[];
      definition: { nodes: { id: string; type: string; data: Record<string, unknown> }[]; edges: unknown[] };
    };
    assert.equal(body.name, 'Menu utama');
    assert.deepEqual(body.exitKeywords, ['batal', 'menu']);
    assert.deepEqual(
      body.definition.nodes.map(node => node.id),
      ['start', 'end', 'send_text_1'],
    );
    assert.deepEqual(body.definition.nodes[2].data, { text: 'Halo {name}!' });
    // edge_1 was freed when start's edge moved to the new node, so the second
    // connection reuses it (ids only need uniqueness within the definition).
    assert.deepEqual(body.definition.edges, [
      { id: 'edge_2', source: 'start', target: 'send_text_1' },
      { id: 'edge_1', source: 'send_text_1', target: 'end' },
    ]);
  });
});

test('client validation blocks saving a condition without both branches', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
  await screen.findByText('Edit Flow: Menu utama');

  fireEvent.click(screen.getByRole('button', { name: /Condition/ }));
  fireEvent.click(screen.getByRole('button', { name: /Save Flow/ }));

  await screen.findByText(/needs exactly one True and one False connection/);
  assert.equal(findFetchCall('PATCH', '/api/flows/flow-1'), undefined);
});

test('a backend 400 shows verbatim and highlights the offending node', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  patchShouldFail = true;
  const { container } = renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
  await screen.findByText('Edit Flow: Menu utama');

  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Menu baru' } });
  fireEvent.click(screen.getByRole('button', { name: /Save Flow/ }));

  await screen.findByText("node 'end': submission form 'x' was not found");
  await waitFor(() => {
    const highlighted = container.querySelector('.fc-node.highlighted');
    assert.ok(highlighted);
    assert.equal(highlighted!.getAttribute('data-node-id'), 'end');
  });
});

test('simulator posts ordered messages with poll choices and renders the transcript', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Simulate/ }));

  fireEvent.change(await screen.findByLabelText('Message 1'), { target: { value: 'menu' } });
  fireEvent.click(screen.getByRole('button', { name: /Add message/ }));
  fireEvent.change(screen.getByLabelText('Message 2'), { target: { value: 'ya' } });
  fireEvent.change(screen.getByLabelText('Poll choice 2'), { target: { value: 'Setuju' } });
  fireEvent.change(screen.getByLabelText('Sender name'), { target: { value: 'Budi' } });

  fireEvent.click(screen.getByRole('button', { name: /Run simulation/ }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/flows/flow-1/simulate');
    assert.ok(call, 'expected POST simulate');
    assert.deepEqual(call!.body, {
      messages: [
        { from: 'user', text: 'menu' },
        { from: 'user', text: 'ya', pollChoice: 'Setuju' },
      ],
      senderName: 'Budi',
    });
  });

  await screen.findByText('Completed');
  await screen.findByText('matched any message');
  await screen.findByText('{name}');
});

test('editor simulation result is marked stale after the graph changes', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  const { container } = renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
  await screen.findByText('Edit Flow: Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Simulate/ }));

  fireEvent.change(await screen.findByLabelText('Message 1'), { target: { value: 'menu' } });
  fireEvent.click(screen.getByRole('button', { name: /Run simulation/ }));
  await screen.findByText('Completed');
  assert.ok(!screen.queryByText(/This result is stale/), 'fresh simulation result was marked stale');

  fireEvent.click(screen.getByRole('button', { name: /Condition/ }));

  await screen.findByText(/This result is stale/);
  assert.ok(container.querySelector('.fs-result.stale'), 'stale transcript was not visually marked');
});

test('a failed sessions load shows an error with Retry instead of the no-devices state', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderFlow();

  await screen.findByText('Could not load sessions.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Menu utama');
});

test('a failed rotators query shows a retryable error in the editor panel', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  rotatorsFail = true;
  renderFlow();

  await screen.findByText('Menu utama');
  fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
  await screen.findByText('Edit Flow: Menu utama');

  await screen.findByText('Could not load this data.');
});
