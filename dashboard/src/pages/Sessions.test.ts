// Render smoke test for the Sessions page under the bare `node --test` runner (same providers
// pattern, recorded-fetch-stub approach, and loader hooks as the other page tests). Two harness
// details matter here: RoleProvider must actually grant write access
// (useRole().canWrite gates every action button), and the WebSocket hook must be kept dormant
// (see the sessionStorage note below) rather than stubbed.
//
// This file exists to build the safety net BEFORE Sessions.tsx is decomposed into hooks/child
// components. The case that matters most pins the exact bug class that decomposition risks: the
// pairing panel (QR modal, Phone tab) renders only while `pairingMode` is true, and the tab
// buttons just flip that boolean — so `phoneNumber` only survives a QR<->Phone toggle today
// because Sessions.tsx itself owns the state. Moving it into an extracted child that unmounts on
// tab switch would silently discard it — the classic state-ownership bug this net exists to catch.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '../services/api';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

// ── Fixtures + fetch stub ────────────────────────────────────────────────────

const SESSION_QR: Session = {
  id: 'sess-qr-1',
  name: 'new-device',
  status: 'qr_ready',
  engineLoaded: true,
  phone: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

// `disconnected` is a status the pre-engineLoaded fallback rule treats as NOT started (Start would
// be offered). engineLoaded: true overrides that — the gateway still holds a live engine (e.g. mid
// automatic-reconnect backoff), so the card must offer Stop/Unlink/Kill Stuck instead. Pins that
// the action gate reads session.engineLoaded, not session.status.
const SESSION_STALE_ENGINE: Session = {
  id: 'sess-stale-1',
  name: 'stale-engine',
  status: 'disconnected',
  engineLoaded: true,
  phone: '15550009999',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

// A reachout timelock leaves the account fully connected — `ready` plus a restriction is the normal
// shape, and the card must show it there. A restriction hidden behind a failed/disconnected status
// (the rule `lastError` follows) would be invisible in exactly the case that matters.
const SESSION_TIMELOCKED: Session = {
  id: 'sess-limited-1',
  name: 'limited-bot',
  status: 'ready',
  engineLoaded: true,
  phone: '15550001111',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  restriction: { kind: 'reachout_timelock', code: 'BIZ_QUALITY', expiresAt: '2026-08-04T09:00:00.000Z' },
};

const SESSIONS = [SESSION_QR, SESSION_STALE_ENGINE, SESSION_TIMELOCKED];

// Mutable per-test roster + start-response queue: the QR-modal status tests drive the session
// through ready/failed transitions by swapping what the stubbed API reports, the same way the
// live page learns them from the websocket/poll. Reset in afterEach.
let sessionRows: Session[] = SESSIONS;
let startQueue: Session[] = [];
// Stage-2 audit controls: transient list failures (banner clears on the next success), hung
// create/delete requests (pending guards), and a stop response carrying a new phone (the live
// detail modal must follow it). All reset in afterEach.
let sessionsFailuresRemaining = 0;
let hangCreate = false;
let releaseCreate: (() => void) | null = null;
let hangDelete = false;
let releaseDelete: (() => void) | null = null;
let stopPhone: string | null = null;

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
  return fetchCalls.find(c => c.method === method && c.path === path);
}

// URL router for every endpoint the page can reach. Anything else 404s loudly instead of resolving
// into a confusing downstream failure. Lifecycle actions (start/stop/logout/force-kill/pairing-code)
// are stubbed generically even though none of the three cases below trigger them, per the brief's
// endpoint list — a future case exercising them should not need to touch this stub.
function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const path = url.replace(/^https?:\/\/[^/]+/, '');

    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    fetchCalls.push({ method, path, body });

    if (method === 'GET' && path === '/api/sessions') {
      if (sessionsFailuresRemaining > 0) {
        sessionsFailuresRemaining -= 1;
        return Promise.resolve(jsonResponse({ message: 'sessions boom' }, 500));
      }
      return Promise.resolve(jsonResponse(sessionRows));
    }

    if (method === 'POST' && path === '/api/sessions') {
      const name = (body as { name?: string } | undefined)?.name ?? 'unnamed';
      if (hangCreate) {
        return new Promise<Response>(resolve => {
          releaseCreate = () =>
            resolve(
              jsonResponse({
                id: `sess-new-${name}`,
                name,
                status: 'created',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              }),
            );
        });
      }
      return Promise.resolve(
        jsonResponse({
          id: `sess-new-${name}`,
          name,
          status: 'created',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      );
    }

    const sessionIdMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
    if (method === 'GET' && sessionIdMatch) {
      const found = sessionRows.find(s => s.id === sessionIdMatch[1]);
      return found
        ? Promise.resolve(jsonResponse(found))
        : Promise.resolve(jsonResponse({ message: 'not found' }, 404));
    }
    if (method === 'DELETE' && sessionIdMatch) {
      if (hangDelete) {
        return new Promise<Response>(resolve => {
          releaseDelete = () => {
            sessionRows = sessionRows.filter(row => row.id !== sessionIdMatch[1]);
            resolve(new Response(null, { status: 204 }));
          };
        });
      }
      sessionRows = sessionRows.filter(row => row.id !== sessionIdMatch[1]);
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    const qrMatch = path.match(/^\/api\/sessions\/([^/]+)\/qr$/);
    if (method === 'GET' && qrMatch) {
      const found = sessionRows.find(s => s.id === qrMatch[1]);
      if (!found) return Promise.resolve(jsonResponse({ message: 'not found' }, 404));
      // Mirror the real endpoint: a QR exists only in qr_ready; ready and pending states 400.
      if (found.status !== 'qr_ready') {
        return Promise.resolve(
          jsonResponse(
            {
              message:
                found.status === 'ready'
                  ? 'Session is already authenticated, no QR code needed'
                  : 'QR code is not ready yet. Please wait...',
            },
            400,
          ),
        );
      }
      return Promise.resolve(jsonResponse({ qrCode: 'data:image/png;base64,FAKE', status: found.status }));
    }

    const pairingMatch = path.match(/^\/api\/sessions\/([^/]+)\/pairing-code$/);
    if (method === 'POST' && pairingMatch) {
      return Promise.resolve(jsonResponse({ pairingCode: '12345678', status: 'qr_ready' }));
    }

    const lifecycleMatch = path.match(/^\/api\/sessions\/([^/]+)\/(start|stop|logout|force-kill)$/);
    if (method === 'POST' && lifecycleMatch) {
      if (lifecycleMatch[2] === 'start' && startQueue.length > 0) {
        const next = startQueue.shift()!;
        sessionRows = sessionRows.map(s => (s.id === next.id ? next : s));
        return Promise.resolve(jsonResponse(next));
      }
      const found = sessionRows.find(s => s.id === lifecycleMatch[1]);
      const base = found ?? SESSION_STALE_ENGINE;
      const updated = {
        ...base,
        status: 'disconnected' as const,
        engineLoaded: false,
        ...(lifecycleMatch[2] === 'stop' && stopPhone ? { phone: stopPhone } : {}),
      };
      sessionRows = sessionRows.map(row => (row.id === updated.id ? updated : row));
      return Promise.resolve(jsonResponse(updated));
    }

    // Device-settings modal endpoints (Fase 3).
    const settingsMatch = path.match(/^\/api\/sessions\/([^/]+)\/settings$/);
    if (settingsMatch && method === 'GET') {
      return Promise.resolve(
        jsonResponse({
          sessionId: settingsMatch[1],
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
        }),
      );
    }
    if (settingsMatch && method === 'PATCH') {
      return Promise.resolve(jsonResponse({ sessionId: settingsMatch[1], ...(body as object) }));
    }

    const quickRepliesMatch = path.match(/^\/api\/sessions\/([^/]+)\/quick-replies$/);
    if (quickRepliesMatch && method === 'GET') {
      return Promise.resolve(jsonResponse([]));
    }
    if (quickRepliesMatch && method === 'POST') {
      return Promise.resolve(
        jsonResponse(
          {
            id: 'qr-new',
            sessionId: quickRepliesMatch[1],
            ...(body as object),
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          201,
        ),
      );
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

// ── Harness bootstrap ────────────────────────────────────────────────────────

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type SessionsModule = typeof import('./Sessions.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Sessions: SessionsModule['Sessions'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  // RoleProvider seeds from localStorage; 'admin' makes canWrite true, or every action button
  // (New Session, Stop/Start, Unlink, Delete, Kill Stuck) is hidden and there is nothing to test.
  window.localStorage.setItem('openwa_user_role', 'admin');
  // Deliberately NOT setting sessionStorage['openwa_api_key']: useWebSocket.connect() reads it and
  // bails with a console.warn when it's absent. Setting it would make socket.io actually dial
  // http://localhost/events and hit ECONNREFUSED in this environment.
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  // Sessions links into the onboarding wizard (guided empty state), so it needs a Router.
  ({ MemoryRouter } = await import('react-router-dom'));
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Sessions } = await import('./Sessions.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  sessionRows = SESSIONS;
  startQueue = [];
  sessionsFailuresRemaining = 0;
  hangCreate = false;
  releaseCreate = null;
  hangDelete = false;
  releaseDelete = null;
  stopPhone = null;
});

function renderSessions(): { container: HTMLElement } {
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
          createElement(MemoryRouter, { initialEntries: ['/sessions'] }, createElement(Sessions)),
        ),
      ),
    ),
  );
}

// ── Smoke tests ──────────────────────────────────────────────────────────────

test('the session list renders, and action buttons gate on engineLoaded rather than status', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderSessions();

  await screen.findByText('new-device');
  await screen.findByText('stale-engine');

  // stale-engine is `disconnected` (a status the old fallback rule treats as not-started, offering
  // Start) but engineLoaded: true — the card must offer Stop/Unlink/Kill Stuck instead, and never
  // Start, proving the gate reads engineLoaded rather than inferring it from status.
  const staleCard = screen.getByText('stale-engine').closest('.session-card') as HTMLElement;
  within(staleCard).getByRole('button', { name: 'Stop' });
  within(staleCard).getByRole('button', { name: 'Unlink' });
  within(staleCard).getByRole('button', { name: 'Kill Stuck' });
  assert.equal(within(staleCard).queryByRole('button', { name: 'Start' }), null);

  const qrCard = screen.getByText('new-device').closest('.session-card') as HTMLElement;
  within(qrCard).getByRole('button', { name: 'Show QR' });
});

test('creating a session issues POST /api/sessions with the entered name', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderSessions();

  await screen.findByText('new-device');
  fireEvent.click(screen.getByRole('button', { name: 'New Session' }));

  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByPlaceholderText('e.g., marketing-bot'), { target: { value: 'backup-bot' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

  // The optimistic row alone would pass even if the POST body were wrong — assert the wire call.
  await waitFor(() => {
    const call = findFetchCall('POST', '/api/sessions');
    assert.ok(call, 'expected a POST to /sessions');
    assert.deepEqual(call!.body, { name: 'backup-bot' });
  });

  await screen.findByText('backup-bot');
});

test('a typed pairing phone number survives toggling to the QR tab and back', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  renderSessions();

  await screen.findByText('new-device');
  const qrCard = screen.getByText('new-device').closest('.session-card') as HTMLElement;
  fireEvent.click(within(qrCard).getByRole('button', { name: 'Show QR' }));

  // Wait for the eager GET .../qr fetch triggered by opening the modal to settle before driving
  // tab interactions, so its async setQrData doesn't land in the middle of the sequence below.
  await screen.findByAltText('QR');

  fireEvent.click(screen.getByRole('tab', { name: 'Link with Phone Number' }));
  const phoneInput = screen.getByLabelText('Phone Number') as HTMLInputElement;
  fireEvent.change(phoneInput, { target: { value: '919876543210' } });
  assert.equal(phoneInput.value, '919876543210');

  fireEvent.click(screen.getByRole('tab', { name: 'QR Code' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Link with Phone Number' }));

  assert.equal(
    (screen.getByLabelText('Phone Number') as HTMLInputElement).value,
    '919876543210',
    'the typed pairing phone number was lost after toggling tabs',
  );
});

test('stopping a session dismisses its own open QR modal', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  renderSessions();

  await screen.findByText('new-device');
  const qrCard = screen.getByText('new-device').closest('.session-card') as HTMLElement;
  fireEvent.click(within(qrCard).getByRole('button', { name: 'Show QR' }));

  // Wait for the eager GET .../qr fetch triggered by opening the modal to settle, same as the
  // toggle-persistence case above, so the assertion below isn't racing that fetch's state update.
  await screen.findByAltText('QR');
  assert.ok(screen.getByRole('dialog'), 'expected the QR modal to be open before stopping the session');

  // SESSION_QR has engineLoaded: true, so isSessionStarted puts a no-confirmation Stop button on
  // this same card (see the first test's engineLoaded-gate assertion) — the simplest deterministic
  // trigger for applySessionResponse, which is what calls the pairing hook's dismissQrForSession.
  // A neutered dismisser would leave this modal open, pointed at a session with no engine left.
  fireEvent.click(within(qrCard).getByRole('button', { name: 'Stop' }));

  await waitFor(() => {
    assert.ok(findFetchCall('POST', '/api/sessions/sess-qr-1/stop'), 'expected a POST to the stop endpoint');
  });

  await waitFor(() => {
    // Never hand a live DOM node to assert.equal/deepEqual: on failure Node's assert machinery
    // inspects it for the diff, and a jsdom element wired up by React (parentNode/ownerDocument/the
    // internal fiber back-references) is cyclic enough that the inspection can hang the process
    // instead of failing fast. Reduce to a boolean first.
    assert.ok(!screen.queryByRole('dialog'), 'the QR modal stayed open after its session stopped');
  });
});

test('starting a session that is already ready shows the connected confirmation, never the QR spinner', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  // Persisted-login race: Start returns (and the refetch confirms) `ready` without any QR ever
  // existing. The old flow opened the modal from the stale pre-start snapshot and spun on
  // "Generating QR code..." over a connected session.
  sessionRows = [{ ...SESSION_QR, status: 'disconnected', engineLoaded: false }];
  startQueue = [{ ...SESSION_QR, status: 'ready', engineLoaded: true, phone: '15550007777' }];
  renderSessions();

  const card = (await screen.findByText('new-device')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'Start' }));

  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Session Ready');
  assert.equal(within(dialog).queryByText('Generating QR code...'), null, 'the QR spinner showed for a ready session');

  // The confirmation auto-closes the modal instead of leaving it hanging.
  await waitFor(() => assert.ok(!screen.queryByRole('dialog'), 'the connected modal did not auto-close'), {
    timeout: 4_000,
  });
});

test('the QR modal reacts when the session becomes ready while it is open', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  sessionRows = [{ ...SESSION_QR, status: 'disconnected', engineLoaded: false }];
  startQueue = [{ ...SESSION_QR, status: 'initializing', engineLoaded: true }];
  renderSessions();

  const card = (await screen.findByText('new-device')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'Start' }));

  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Generating QR code...');

  // The engine finishes authenticating from its persisted login: no QR push ever arrives, only
  // the status moves. The modal's authoritative poll must pick that up and swap the spinner for
  // the connected confirmation.
  sessionRows = [{ ...SESSION_QR, status: 'ready', engineLoaded: true, phone: '15550007777' }];

  await within(dialog).findByText('Session Ready', undefined, { timeout: 9_000 });
  assert.equal(within(dialog).queryByText('Generating QR code...'), null, 'the spinner survived the ready transition');

  await waitFor(() => assert.ok(!screen.queryByRole('dialog'), 'the connected modal did not auto-close'), {
    timeout: 4_000,
  });
});

test('a failed session shows a clear modal message, and Retry restarts it to a QR', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  sessionRows = [{ ...SESSION_QR, status: 'disconnected', engineLoaded: false }];
  startQueue = [
    { ...SESSION_QR, status: 'failed', engineLoaded: false, lastError: 'engine exploded' },
    { ...SESSION_QR, status: 'qr_ready', engineLoaded: true },
  ];
  renderSessions();

  const card = (await screen.findByText('new-device')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'Start' }));

  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Session Failed');
  within(dialog).getByText('engine exploded');
  assert.equal(within(dialog).queryByText('Generating QR code...'), null, 'the spinner showed for a failed session');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));

  await within(dialog).findByAltText('QR');
  assert.ok(findFetchCall('POST', '/api/sessions/sess-qr-1/start'), 'Retry did not restart the session');
});

test('a restricted session shows the restriction on its card, even while it is ready', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderSessions();

  const card = (await screen.findByText('limited-bot')).closest('.session-card') as HTMLElement;

  within(card).getByText('Restriction');
  const value = within(card).getByText('New chats blocked');
  // The raw engine token and the expiry ride in the tooltip: `code` is searchable but not readable,
  // so it must not become the visible label.
  assert.match(value.getAttribute('title') ?? '', /BIZ_QUALITY/);
  assert.match(value.getAttribute('title') ?? '', /until/);
});

test('an unrestricted session shows no restriction row', async () => {
  const { screen, within } = rtl;
  resetFetchCalls();
  renderSessions();

  const card = (await screen.findByText('stale-engine')).closest('.session-card') as HTMLElement;

  assert.equal(within(card).queryByText('Restriction'), null);
});

test('device settings modal PATCHes toggles and adds a quick reply through its own endpoint', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderSessions();

  const card = (await screen.findByText('stale-engine')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'Device settings' }));

  const dialog = await screen.findByRole('dialog');
  const autoread = await within(dialog).findByLabelText('Auto-read messages');
  assert.equal((autoread as HTMLInputElement).checked, false);
  fireEvent.click(autoread);

  // A Fase 4 response source warns that it does not reply yet.
  fireEvent.change(within(dialog).getByLabelText('Response source'), { target: { value: 'ai' } });
  await within(dialog).findByText(/Fase 4 engine/);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));

  await waitFor(() => {
    const call = findFetchCall('PATCH', '/api/sessions/sess-stale-1/settings');
    assert.ok(call, 'expected PATCH settings');
    const body = call!.body as Record<string, unknown>;
    assert.equal(body.autoread, true);
    assert.equal(body.responseSource, 'ai');
    assert.equal(body.defaultReplyText, null);
    assert.equal(body.ownerPhone, null);
  });

  fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Harga' } });
  fireEvent.change(within(dialog).getByLabelText('Text'), { target: { value: 'Harga mulai 10rb' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add quick reply' }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/sessions/sess-stale-1/quick-replies');
    assert.ok(call, 'expected POST quick-replies');
    assert.deepEqual(call!.body, { label: 'Harga', text: 'Harga mulai 10rb' });
  });
});

test('a failed session fetch shows the error banner, and Retry clears it once the fetch succeeds', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  sessionsFailuresRemaining = 1;
  renderSessions();

  // BUG-2.1: the banner used to stick forever because nothing ever cleared it.
  await screen.findByText('sessions boom');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

  await screen.findByText('new-device');
  await waitFor(() => assert.ok(!screen.queryByText('sessions boom'), 'the error banner stuck after recovery'));
});

test('the session detail modal follows live list updates instead of its click-time snapshot', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  stopPhone = '15550007777';
  renderSessions();

  const card = (await screen.findByText('new-device')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'View' }));

  const dialog = await screen.findByRole('dialog');
  within(dialog).getByText('Not connected');

  // Stopping the session replaces its row (new phone, disconnected). The open detail modal is
  // derived from the list by id, so it must show the fresh values — a snapshot would keep
  // "Not connected" and the QR-ready status forever.
  fireEvent.click(within(card).getByRole('button', { name: 'Stop' }));

  await waitFor(() => within(dialog).getByText('+1 555 000 7777'));
  within(dialog).getByText('Disconnected');
});

test('the detail modal shows session-not-found after its session is deleted', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  renderSessions();

  const card = (await screen.findByText('stale-engine')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'View' }));
  await screen.findByRole('dialog');

  fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
  const confirm = await screen.findByText(/Are you sure you want to delete session/);
  const confirmDialog = confirm.closest('[role="dialog"]') as HTMLElement;
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));

  await screen.findByText('Session not found');
});

test('double-clicking Delete confirm fires exactly one DELETE and disables the button while pending', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  hangDelete = true;
  renderSessions();

  const card = (await screen.findByText('stale-engine')).closest('.session-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
  const confirmDialog = (await screen.findByRole('dialog')) as HTMLElement;
  const deleteButton = within(confirmDialog).getByRole('button', { name: 'Delete' });

  fireEvent.click(deleteButton);
  await waitFor(() => assert.equal((deleteButton as HTMLButtonElement).disabled, true, 'Delete stayed enabled'));
  fireEvent.click(deleteButton);

  const deleteCalls = fetchCalls.filter(c => c.method === 'DELETE');
  assert.equal(deleteCalls.length, 1, 'a second DELETE fired while the first was in flight');

  releaseDelete?.();
  // Boolean, not assert.equal on the node: handing a live jsdom element to assert.equal makes
  // Node inspect the cyclic React-wired DOM for the diff and hang (see the QR-modal tests).
  await waitFor(() => assert.ok(!screen.queryByText('stale-engine'), 'the deleted session card stayed'));
});

test('pressing Enter twice in the create form fires exactly one POST', async () => {
  const { screen, fireEvent, within, waitFor } = rtl;
  resetFetchCalls();
  hangCreate = true;
  renderSessions();

  await screen.findByText('new-device');
  fireEvent.click(screen.getByRole('button', { name: 'New Session' }));
  const dialog = await screen.findByRole('dialog');
  const input = within(dialog).getByPlaceholderText('e.g., marketing-bot');
  fireEvent.change(input, { target: { value: 'enter-bot' } });

  // The Create button disables while creating, but Enter bypasses it — the handler guard must
  // stop the second submit.
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.keyDown(input, { key: 'Enter' });

  const createCalls = fetchCalls.filter(c => c.method === 'POST' && c.path === '/api/sessions');
  assert.equal(createCalls.length, 1, 'Enter fired a duplicate create');

  releaseCreate?.();
  await waitFor(() => assert.ok(screen.queryByText('enter-bot')));
});

test('an empty session list shows the guided empty state with setup CTAs', async () => {
  const { screen } = rtl;
  resetFetchCalls();
  sessionRows = [];
  renderSessions();

  assert.ok(await screen.findByText('No WhatsApp sessions yet'));
  assert.ok(screen.getByRole('button', { name: 'Open setup guide' }));
  assert.ok(screen.getByRole('button', { name: 'Create session' }));
});
