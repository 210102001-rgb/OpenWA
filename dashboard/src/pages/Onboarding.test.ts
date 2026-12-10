// Render tests for the guided setup wizard (same jsdom + recorded-fetch harness as the
// other page tests). The fetch stub plays the backend: it holds the progress fixture,
// applies PUT marks the way OnboardingService does (stored marks + live derivation), and
// records every call so tests can pin the exact update payloads.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';
import type { OnboardingProgress, OnboardingStepStatus } from '../utils/onboarding';

type StepKey = OnboardingProgress['steps'][number]['key'];

let stored: Record<StepKey, OnboardingStepStatus>;
let dismissed = false;
let live = { hasReadySession: false, emailConfigured: false, knowledgeCount: 0 };

function progressFixture(): OnboardingProgress {
  const derived: Record<StepKey, OnboardingStepStatus> = {
    session: live.hasReadySession ? 'done' : stored.session,
    email: live.emailConfigured ? 'done' : stored.email,
    knowledge: live.knowledgeCount > 0 ? 'done' : stored.knowledge,
    'test-message': stored['test-message'],
  };
  const steps = (Object.keys(derived) as StepKey[]).map(key => ({ key, status: derived[key] }));
  const completed = steps.every(s => s.status !== 'pending');
  return {
    ownerId: 'user-1',
    steps,
    completed,
    dismissed,
    completedAt: completed ? '2026-12-10T03:00:00.000Z' : null,
    percent: Math.round((steps.filter(s => s.status !== 'pending').length / steps.length) * 100),
    live,
    updatedAt: '2026-12-10T03:00:00.000Z',
  };
}

function resetProgress() {
  stored = { session: 'pending', email: 'pending', knowledge: 'pending', 'test-message': 'pending' };
  dismissed = false;
  live = { hasReadySession: false, emailConfigured: false, knowledgeCount: 0 };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

interface FetchCall {
  method: string;
  path: string;
  body: unknown;
}

let fetchCalls: FetchCall[] = [];

function resetFetchCalls() {
  fetchCalls = [];
  resetProgress();
}

function installFetchStub() {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    fetchCalls.push({ method, path, body });

    if (method === 'GET' && path === '/api/onboarding/progress') {
      return Promise.resolve(jsonResponse(progressFixture()));
    }
    if (method === 'PUT' && path === '/api/onboarding/progress') {
      const update = body as {
        step?: StepKey;
        stepStatus?: OnboardingStepStatus;
        dismissed?: boolean;
        reset?: boolean;
      };
      if (update.reset) resetProgress();
      if (update.step && update.stepStatus) stored[update.step] = update.stepStatus;
      if (update.dismissed !== undefined) dismissed = update.dismissed;
      return Promise.resolve(jsonResponse(progressFixture()));
    }
    if (method === 'GET' && path === '/api/sessions') {
      return Promise.resolve(
        jsonResponse(
          live.hasReadySession
            ? [
                {
                  id: 'sess-1',
                  name: 'main',
                  status: 'ready',
                  phone: '628123456789',
                  createdAt: '2026-12-10T03:00:00.000Z',
                  updatedAt: '2026-12-10T03:00:00.000Z',
                },
              ]
            : [],
        ),
      );
    }
    if (method === 'POST' && path === '/api/ai/knowledge') {
      live.knowledgeCount += 1;
      return Promise.resolve(jsonResponse({ id: 'k-1', title: 'Hours', content: 'Open 08:00–17:00', tags: [] }, 201));
    }
    if (method === 'POST' && path === '/api/sessions/sess-1/messages/send-text') {
      return Promise.resolve(jsonResponse({ id: 'm-1' }, 201));
    }
    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type OnboardingModule = typeof import('./Onboarding.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Routes: RouterModule['Routes'];
let Route: RouterModule['Route'];
let Onboarding: OnboardingModule['Onboarding'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

function DashboardProbe() {
  return createElement('div', null, 'Dashboard probe');
}

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  window.localStorage.setItem('openwa_user_role', 'admin');
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ MemoryRouter, Routes, Route } = await import('react-router-dom'));
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Onboarding } = await import('./Onboarding.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderWizard(): { container: HTMLElement } {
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
          createElement(
            MemoryRouter,
            { initialEntries: ['/onboarding'] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/onboarding', element: createElement(Onboarding) }),
              createElement(Route, { path: '/', element: createElement(DashboardProbe) }),
            ),
          ),
        ),
      ),
    ),
  );
}

test('renders the four steps with a 0% progress bar for a new user', async () => {
  const { screen } = rtl;
  resetFetchCalls();
  renderWizard();

  assert.ok(await screen.findByText('Connect a WhatsApp session'));
  assert.ok(screen.getByText('Set up email alerts'));
  assert.ok(screen.getByText('Teach the AI (optional)'));
  assert.ok(screen.getByText('Send a test message'));
  assert.ok(screen.getByText('Setup progress: 0%'));
  // The session step is the active one: its create form is visible.
  assert.ok(screen.getByRole('button', { name: /Create & show QR/ }));
});

test('skipping the knowledge step PUTs the mark and updates the badge', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderWizard();

  fireEvent.click(await screen.findByText('Teach the AI (optional)'));
  fireEvent.click(await screen.findByRole('button', { name: 'Skip this step' }));

  await waitFor(() => {
    const put = fetchCalls.find(c => c.method === 'PUT' && c.path === '/api/onboarding/progress');
    assert.deepEqual(put?.body, { step: 'knowledge', stepStatus: 'skipped' });
  });
  assert.ok(await screen.findByText('Setup progress: 25%'));
});

test('adding knowledge completes the step through live state', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderWizard();

  fireEvent.click(await screen.findByText('Teach the AI (optional)'));
  fireEvent.change(await screen.findByLabelText('Knowledge title'), { target: { value: 'Hours' } });
  fireEvent.change(screen.getByLabelText('Knowledge content'), { target: { value: 'Open 08:00–17:00' } });
  fireEvent.click(screen.getByRole('button', { name: /Add knowledge/ }));

  assert.ok(await screen.findByText('Setup progress: 25%'));
});

test('marking the test message done manually completes the wizard', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  live = { hasReadySession: true, emailConfigured: true, knowledgeCount: 1 };
  renderWizard();

  assert.ok(await screen.findByText('Setup progress: 75%'));
  fireEvent.click(screen.getByRole('button', { name: 'Mark done manually' }));

  assert.ok(await screen.findByText('All set!'));
  const put = fetchCalls.find(c => c.method === 'PUT');
  assert.deepEqual(put?.body, { step: 'test-message', stepStatus: 'done' });
});

test('dismissing the wizard PUTs dismissed and navigates to the dashboard', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderWizard();

  fireEvent.click(await screen.findByRole('button', { name: /Close guide/ }));

  assert.ok(await screen.findByText('Dashboard probe'));
  const put = fetchCalls.find(c => c.method === 'PUT');
  assert.deepEqual(put?.body, { dismissed: true });
});
