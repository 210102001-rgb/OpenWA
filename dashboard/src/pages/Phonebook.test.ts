// Render smoke tests for the Phonebook page (same jsdom + recorded-fetch harness as
// Sessions.test.ts). Pins the Fonnte contact table shape, the pipe-line add-contact payload,
// the XLSX import → Send handoff, and the WA Group → Send handoff.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  {
    id: 'sess-2',
    name: 'Backup Device',
    status: 'ready',
    engineLoaded: true,
    phone: '628222222222',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sess-3',
    name: 'Offline Device',
    status: 'disconnected',
    engineLoaded: false,
    phone: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

let waImportConflict = false;
// Stage-2 audit controls: contacts/participants load failures.
let contactsFail = false;
let groupInfoFail = false;

interface ContactFixture {
  id: string;
  name: string;
  phone: string;
  variables: Record<string, string>;
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
}

let contacts: ContactFixture[] = [];

function resetContacts(): void {
  contacts = [
    {
      id: 'contact-1',
      name: 'Budi',
      phone: '6281234567890',
      variables: { var1: 'Jakarta' },
      groupId: 'group-1',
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
  formFileName?: string;
  formGroupId?: string;
}

const fetchCalls: FetchCall[] = [];
const downloads: string[] = [];

function resetFetchCalls(): void {
  fetchCalls.length = 0;
  downloads.length = 0;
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
    let formFileName: string | undefined;
    let formGroupId: string | undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    } else if (init?.body instanceof FormData) {
      const file = init.body.get('file');
      formFileName = file instanceof File ? file.name : undefined;
      const group = init.body.get('groupId');
      formGroupId = typeof group === 'string' ? group : undefined;
    }
    fetchCalls.push({ method, path, body, formFileName, formGroupId });

    if (method === 'GET' && pathname === '/api/sessions') return Promise.resolve(jsonResponse(SESSIONS));

    if (method === 'GET' && pathname === '/api/phonebook/groups') {
      return Promise.resolve(
        jsonResponse([
          {
            id: 'group-1',
            name: 'VIP',
            contactCount: contacts.filter(contact => contact.groupId === 'group-1').length,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      );
    }

    if (method === 'GET' && pathname === '/api/phonebook/contacts') {
      if (contactsFail) return Promise.resolve(jsonResponse({ message: 'contacts boom' }, 500));
      const groupId = query.get('groupId');
      const search = (query.get('search') ?? '').toLowerCase();
      const filtered = contacts.filter(
        contact =>
          (!groupId || contact.groupId === groupId) &&
          (!search || contact.name.toLowerCase().includes(search) || contact.phone.includes(search)),
      );
      const limit = Number(query.get('limit') ?? filtered.length);
      const offset = Number(query.get('offset') ?? 0);
      return Promise.resolve(jsonResponse({ data: filtered.slice(offset, offset + limit), total: filtered.length }));
    }

    if (method === 'POST' && pathname === '/api/phonebook/contacts') {
      const payload = body as { contacts?: { phone: string; name?: string; variables?: Record<string, string> }[] };
      const incoming = payload.contacts ?? [];
      for (const contact of incoming) {
        contacts.push({
          id: `contact-${contacts.length + 1}`,
          name: contact.name ?? '',
          phone: contact.phone,
          variables: contact.variables ?? {},
          groupId: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        });
      }
      return Promise.resolve(jsonResponse({ created: incoming.length, skipped: 0, errors: [] }));
    }

    if (method === 'POST' && pathname === '/api/phonebook/contacts/import') {
      contacts.push({
        id: `contact-${contacts.length + 1}`,
        name: 'Imported',
        phone: '6281234567999',
        variables: {},
        groupId: formGroupId ?? null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
      return Promise.resolve(jsonResponse({ created: 1, skipped: 0, errors: [] }));
    }

    if (method === 'POST' && pathname === '/api/phonebook/import-from-whatsapp') {
      const sessionId = (body as { sessionId?: string } | undefined)?.sessionId;
      if (waImportConflict) {
        return Promise.resolve(
          jsonResponse(
            {
              message: `Session '${sessionId}' is not connected (status: disconnected); connect it before importing WhatsApp contacts`,
            },
            409,
          ),
        );
      }
      const imported =
        sessionId === 'sess-2'
          ? {
              name: 'Backup WA',
              phone: '6288888888888',
              sessionName: 'Backup Device',
              created: 1,
              skipped: 0,
              total: 1,
            }
          : {
              name: 'WA Imported',
              phone: '6287777777777',
              sessionName: 'Main Device',
              created: 1,
              skipped: 2,
              total: 3,
            };
      contacts.push({
        id: `contact-${contacts.length + 1}`,
        name: imported.name,
        phone: imported.phone,
        variables: { waSource: imported.sessionName },
        groupId: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
      return Promise.resolve(
        jsonResponse({
          created: imported.created,
          skipped: imported.skipped,
          total: imported.total,
          sessionName: imported.sessionName,
        }),
      );
    }

    if (method === 'GET' && pathname === '/api/phonebook/import-template') {
      return Promise.resolve(
        new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        }),
      );
    }

    if (method === 'GET' && pathname === '/api/phonebook/contacts/export') {
      return Promise.resolve(
        new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        }),
      );
    }

    if (method === 'GET' && pathname === '/api/sessions/sess-1/groups') {
      return Promise.resolve(jsonResponse([{ id: '120363000000000000@g.us', name: 'Grup WA' }]));
    }

    const groupInfoMatch = pathname.match(/^\/api\/sessions\/sess-1\/groups\/([^/]+)$/);
    if (method === 'GET' && groupInfoMatch) {
      if (groupInfoFail) return Promise.resolve(jsonResponse({ message: 'group info boom' }, 500));
      return Promise.resolve(
        jsonResponse({
          id: decodeURIComponent(groupInfoMatch[1]),
          name: 'Grup WA',
          participants: [{ id: '6281@c.us' }, { id: '6282@c.us' }, { id: '6283@c.us' }],
        }),
      );
    }

    const contactDeleteMatch = pathname.match(/^\/api\/phonebook\/contacts\/([^/]+)$/);
    if (method === 'DELETE' && contactDeleteMatch) {
      contacts = contacts.filter(contact => contact.id !== contactDeleteMatch[1]);
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    return Promise.resolve(jsonResponse({ message: `unstubbed ${method} ${path}` }, 404));
  };
}

type RTL = typeof import('@testing-library/react');
type RouterModule = typeof import('react-router-dom');
type PhonebookModule = typeof import('./Phonebook.tsx');
type RoleModule = typeof import('../components/RoleProvider.tsx');
type ToastModule = typeof import('../components/Toast.tsx');

let rtl: RTL;
let MemoryRouter: RouterModule['MemoryRouter'];
let Routes: RouterModule['Routes'];
let Route: RouterModule['Route'];
let useLocation: RouterModule['useLocation'];
let Phonebook: PhonebookModule['Phonebook'];
let RoleProvider: RoleModule['RoleProvider'];
let ToastProvider: ToastModule['ToastProvider'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;
let queryClient: QueryClient | undefined;

function SendProbe() {
  const location = useLocation();
  return createElement('div', null, `Send probe ${location.search}`);
}

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  installFetchStub();
  window.localStorage.setItem('openwa_user_role', 'admin');
  // jsdom has no blob URL registry or download navigation; record the anchor instead.
  URL.createObjectURL = () => 'blob:fake';
  URL.revokeObjectURL = () => undefined;
  window.HTMLAnchorElement.prototype.click = function click() {
    downloads.push(this.download);
  };
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  // Parallel test files share few CPUs in CI-like sandboxes; the default 1s async timeout flakes
  // on first data renders, so give findBy/waitFor more room.
  rtl.configure({ asyncUtilTimeout: 5000 });
  ({ MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom'));
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Phonebook } = await import('./Phonebook.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  queryClient?.clear();
  queryClient = undefined;
  contactsFail = false;
  groupInfoFail = false;
});

function renderPhonebook(): { container: HTMLElement } {
  resetContacts();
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
            { initialEntries: ['/phonebook'] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/phonebook', element: createElement(Phonebook) }),
              createElement(Route, { path: '/send', element: createElement(SendProbe) }),
            ),
          ),
        ),
      ),
    ),
  );
}

test('renders the Fonnte contact table and adds contacts from pipe lines', async () => {
  const { screen, fireEvent, waitFor } = rtl;
  resetFetchCalls();
  renderPhonebook();

  await screen.findByText('Budi');
  for (const header of ['Name', 'Phone', 'Group', 'Variable', 'Action']) {
    screen.getByRole('columnheader', { name: header });
  }
  screen.getByText('var1: Jakarta');

  fireEvent.change(screen.getByPlaceholderText('081234567890|Budi|Jakarta'), {
    target: { value: '081234567892|Dewi|Surabaya' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

  await waitFor(() => {
    const call = findFetchCall('POST', '/api/phonebook/contacts');
    assert.ok(call, 'expected POST /api/phonebook/contacts');
    assert.deepEqual(call!.body, {
      contacts: [{ phone: '081234567892', name: 'Dewi', variables: { var1: 'Surabaya' } }],
      countryCode: '62',
    });
  });
  await screen.findByText('Dewi');
});

test('XLSX import with Import and Send hands off to the Send page group target', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('button', { name: /^Import$/ }));
  const dialog = await screen.findByRole('dialog');
  const fileInput = within(dialog).getByLabelText('File');
  assert.equal(fileInput.getAttribute('accept'), '.xlsx,.csv,.txt');

  fireEvent.click(within(dialog).getByRole('button', { name: /Download Template/ }));
  await waitFor(() => {
    assert.ok(findFetchCall('GET', '/api/phonebook/import-template?format=xlsx'));
    assert.deepEqual(downloads, ['phonebook-import-template.xlsx']);
  });

  const file = new File(['fake-xlsx'], 'contacts.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  fireEvent.change(fileInput, { target: { files: [file] } });
  fireEvent.change(within(dialog).getByLabelText('Group'), { target: { value: 'group-1' } });
  fireEvent.click(within(dialog).getByRole('radio', { name: /Import and Send/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: /^Import$/ }));

  await screen.findByText(/Send probe \?target=group&groupId=group-1/);
  const importCall = findFetchCall('POST', '/api/phonebook/contacts/import');
  assert.ok(importCall);
  assert.equal(importCall!.formFileName, 'contacts.xlsx');
  assert.equal(importCall!.formGroupId, 'group-1');
});

test('export downloads XLSX and the WA Group tab hands off to Send', async () => {
  const { screen, fireEvent, waitFor, within } = rtl;
  resetFetchCalls();
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
  await waitFor(() => {
    assert.ok(findFetchCall('GET', '/api/phonebook/contacts/export?format=xlsx'));
    assert.deepEqual(downloads, ['phonebook.xlsx']);
  });

  fireEvent.click(screen.getByRole('tab', { name: /WA Group/ }));
  const groupCell = await screen.findByText('Grup WA');
  const row = groupCell.closest('tr') as HTMLElement;
  await within(row).findByText('3');
  fireEvent.click(within(row).getByRole('button', { name: /Send/ }));

  await screen.findByText(/Send probe \?target=waGroup&sessionId=sess-1&groupId=/);
});

test('Import from WhatsApp imports only the chosen connected session and names it in the result', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  waImportConflict = false;
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('button', { name: /Import from WhatsApp/ }));
  const dialog = await screen.findByRole('dialog');

  // Only connected sessions are offered as the source.
  const sessionSelect = within(dialog).getByLabelText('Source session');
  const optionLabels = [...sessionSelect.querySelectorAll('option')].map(option => option.textContent);
  assert.deepEqual(optionLabels, ['Select Session', 'Main Device', 'Backup Device']);

  fireEvent.change(sessionSelect, { target: { value: 'sess-2' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /Import contacts/ }));

  await within(dialog).findByText(/Imported from Backup Device: 1 created, 0 skipped of 1 contacts\./);
  const call = findFetchCall('POST', '/api/phonebook/import-from-whatsapp');
  assert.ok(call, 'expected POST /api/phonebook/import-from-whatsapp');
  assert.deepEqual(call!.body, { sessionId: 'sess-2' });

  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Backup WA');
  assert.equal(screen.queryByText('WA Imported'), null);
});

test('Import from WhatsApp surfaces a not-connected refusal clearly', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  waImportConflict = true;
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('button', { name: /Import from WhatsApp/ }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Import contacts/ }));

  await within(dialog).findByText(/is not connected \(status: disconnected\)/);
  waImportConflict = false;
});

test('routes and nav expose the Phonebook page', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const appSource = readFileSync(join(here, '..', 'App.tsx'), 'utf8');
  const layoutSource = readFileSync(join(here, '..', 'components', 'Layout.tsx'), 'utf8');
  const phonebookSource = readFileSync(join(here, 'Phonebook.tsx'), 'utf8');

  assert.ok(appSource.includes('path="phonebook"'));
  assert.ok(layoutSource.includes("to: '/phonebook'"));
  assert.ok(phonebookSource.includes('accept=".xlsx,.csv,.txt"'));
  assert.ok(phonebookSource.includes('/send?target=group&groupId='));
  assert.ok(phonebookSource.includes('/send?target=waGroup&sessionId='));
});

test('the WA Group tab shows not-connected for an offline session without calling the groups endpoint', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('tab', { name: /WA Group/ }));
  await screen.findByText('Grup WA');

  fireEvent.change(screen.getByLabelText('Session'), { target: { value: 'sess-3' } });

  await screen.findByText(/not connected yet/);
  assert.ok(!screen.queryByText('No WhatsApp groups found'), 'the misleading empty state showed');
  const groupCalls = fetchCalls.filter(call => call.path.includes('/api/sessions/sess-3/groups'));
  assert.equal(groupCalls.length, 0, 'the groups endpoint was called for a disconnected session');
});

test('a failed contacts load shows a retryable error instead of the empty state', async () => {
  const { screen, fireEvent } = rtl;
  resetFetchCalls();
  contactsFail = true;
  renderPhonebook();

  await screen.findByText('Could not load this data.');
  contactsFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Budi');
});

test('a failed group-participants load shows an error with Retry instead of a permanent dash', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  groupInfoFail = true;
  renderPhonebook();

  await screen.findByText('Budi');
  fireEvent.click(screen.getByRole('tab', { name: /WA Group/ }));
  const groupCell = await screen.findByText('Grup WA');
  const row = groupCell.closest('tr') as HTMLElement;

  await within(row).findByText('Could not load participants');
  groupInfoFail = false;
  fireEvent.click(within(row).getByRole('button', { name: 'Retry' }));
  await within(row).findByText('3');
});

test('deleting the last contact of the last page clamps back to the previous page', async () => {
  const { screen, fireEvent, within } = rtl;
  resetFetchCalls();
  renderPhonebook();
  await screen.findByText('Budi');

  contacts = Array.from({ length: 41 }, (_, i) => ({
    id: `contact-${i + 1}`,
    name: `Contact ${String(i + 1).padStart(2, '0')}`,
    phone: `6281000000${String(i).padStart(2, '0')}`,
    variables: {},
    groupId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'Contact' } });
  await screen.findByText('Contact 01');

  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  await screen.findByText('Contact 21');
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  const lastRow = (await screen.findByText('Contact 41')).closest('tr') as HTMLElement;
  await screen.findByText('Page 3');

  fireEvent.click(within(lastRow).getByRole('button', { name: /Delete/ }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /^Delete$/ }));

  // Total shrank to 40 (2 pages): the page must clamp to 2 with rows visible, not sit on an
  // empty page 3.
  await screen.findByText('Page 2');
  await screen.findByText('Contact 21');
});
