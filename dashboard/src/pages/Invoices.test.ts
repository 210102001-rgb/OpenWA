// Render tests for the Invoices page failure paths (same jsdom + recorded-fetch harness as
// Rotator.test.ts). Before the fix: a failed payment-settings load was swallowed, so the VA
// modal showed blank fields and saving overwrote the real global VA with nulls; a failed
// list load left a bare empty state with no retry; and the page never refreshed after mount.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

const INVOICE = {
  id: 'inv-1',
  invoiceNumber: 'INV-001',
  sessionId: 'session-1',
  sessionName: 'Sesi 1',
  packageId: 'pkg-1',
  packageName: 'Starter',
  billingPeriod: 'monthly',
  orderScope: 'device',
  amount: 50000,
  currency: 'IDR',
  status: 'unpaid',
  periodStart: '2026-01-01T00:00:00.000Z',
  periodEnd: '2026-01-31T00:00:00.000Z',
  paidAt: null,
  notes: null,
  vaNumber: null,
  vaBank: null,
  vaName: null,
  vaNote: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let listShouldFail = false;
let paymentShouldFail = false;
let invoiceStatus = 'unpaid';
let listCalls = 0;

function resetState(): void {
  listShouldFail = false;
  paymentShouldFail = false;
  invoiceStatus = 'unpaid';
  listCalls = 0;
}

function installFetchStub(): void {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const pathname = new URL(url, 'http://localhost').pathname;

    if (method === 'GET' && pathname === '/api/billing/invoices') {
      listCalls += 1;
      if (listShouldFail) return Promise.resolve(jsonResponse({ message: 'billing down' }, 500));
      return Promise.resolve(jsonResponse([{ ...INVOICE, status: invoiceStatus }]));
    }
    if (method === 'GET' && pathname === '/api/billing/payment') {
      if (paymentShouldFail) return Promise.resolve(jsonResponse({ message: 'payment store down' }, 500));
      return Promise.resolve(
        jsonResponse({ id: 'pay-1', vaNumber: '88080001', vaBank: 'BCA', vaName: 'OpenWA', vaNote: null }),
      );
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${pathname}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type InvoicesModule = typeof import('./Invoices.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let Invoices: InvoicesModule['Invoices'];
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
  ({ Invoices } = await import('./Invoices.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
});

function renderInvoices(): { container: HTMLElement } {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(ToastProvider, null, createElement(Invoices))),
    ),
  );
}

test('a failed payment-settings load disables VA save and offers Retry', async () => {
  const { screen, fireEvent } = rtl;
  resetState();
  paymentShouldFail = true;
  renderInvoices();

  fireEvent.click(await screen.findByRole('button', { name: /Global Payment VA/ }));
  await screen.findByText(/Could not load the current payment settings/);
  const save = screen.getByRole('button', { name: /Save VA Settings/ }) as HTMLButtonElement;
  assert.equal(save.disabled, true, 'VA save must stay disabled until settings load');

  paymentShouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));

  await screen.findByDisplayValue('88080001');
  assert.equal((screen.getByRole('button', { name: /Save VA Settings/ }) as HTMLButtonElement).disabled, false);
});

test('a failed list load shows an error with Retry, not a bare empty state', async () => {
  const { screen, fireEvent } = rtl;
  resetState();
  listShouldFail = true;
  const { container } = renderInvoices();

  const retry = await screen.findByRole('button', { name: /Retry/ });
  assert.match(container.querySelector('.empty-state')?.textContent ?? '', /billing down/);
  listShouldFail = false;
  fireEvent.click(retry);

  await screen.findByText('INV-001');
});

test('window focus refreshes the list (paid elsewhere stops showing unpaid)', async () => {
  const { screen, fireEvent } = rtl;
  resetState();
  renderInvoices();

  await screen.findByText('INV-001');
  const callsBefore = listCalls;
  invoiceStatus = 'paid';
  fireEvent(window, new window.Event('focus'));

  await screen.findByText('Paid');
  assert.ok(listCalls > callsBefore, 'focus must refetch the list');
});
