import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Contact } from '../services/api.ts';
import {
  buildWaContactsTarget,
  buildWhatsAppImportPayload,
  deselectFilteredWaContacts,
  fetchAllWaContacts,
  filterWaContacts,
  isDialableWaContact,
  isSessionReady,
  selectAllFilteredWaContacts,
  selectableWaContacts,
  spreadsheetTemplateFilename,
  spreadsheetTemplatePath,
  toggleWaContactSelection,
  waContactDisplayName,
  WA_CONTACTS_PAGE_SIZE,
} from './waContacts.ts';

const contact = (overrides: Partial<Contact>): Contact => ({
  id: '6281234567890@c.us',
  number: '6281234567890',
  isMyContact: true,
  ...overrides,
});

test('display name prefers saved name, then pushName, then number', () => {
  assert.equal(waContactDisplayName(contact({ name: 'Budi', pushName: 'Bud' })), 'Budi');
  assert.equal(waContactDisplayName(contact({ pushName: 'Siti R' })), 'Siti R');
  assert.equal(waContactDisplayName(contact({})), '6281234567890');
  assert.equal(waContactDisplayName(contact({ name: '  ', number: undefined })), '6281234567890');
});

test('dialable check mirrors the backend 8–15 international-digit window', () => {
  assert.equal(isDialableWaContact(contact({})), true);
  assert.equal(isDialableWaContact(contact({ number: '14155551234' })), true);
  assert.equal(isDialableWaContact(contact({ number: '081234567890' })), true);
  // Baileys live shape: number empty, digits carried by the @c.us JID local part.
  assert.equal(isDialableWaContact(contact({ number: '' })), true);
  assert.equal(isDialableWaContact(contact({ number: undefined })), true);
  assert.equal(isDialableWaContact(contact({ id: '123456789@lid', number: '' })), false);
  assert.equal(isDialableWaContact(contact({ id: '123456789@lid', number: undefined })), false);
  assert.equal(isDialableWaContact(contact({ number: '12345' })), false);
  assert.equal(isDialableWaContact(contact({ number: '123456789012345678' })), false);
});

test('selectable set keeps address-book dialable contacts only, sorted by name', () => {
  const contacts = [
    contact({ id: '2@c.us', name: 'Siti', number: '6282198765432' }),
    contact({ id: '1@c.us', name: 'Agus', number: '6285712345678' }),
    contact({ id: '3@c.us', name: 'Stranger', number: '6289999999999', isMyContact: false }),
    contact({ id: '4@lid', name: 'LidOnly', number: '' }),
    contact({ id: '5@c.us', name: 'Legacy', number: '6281111111111', isMyContact: undefined }),
  ];
  assert.deepEqual(
    selectableWaContacts(contacts).map(c => c.id),
    ['1@c.us', '5@c.us', '2@c.us'],
  );
});

test('filter matches name and number, digit-wise for formatted queries', () => {
  const contacts = [
    contact({ id: '1@c.us', name: 'Budi Santoso', number: '6281234567890' }),
    contact({ id: '2@c.us', name: 'Siti Rahayu', number: '6282198765432' }),
  ];
  assert.deepEqual(
    filterWaContacts(contacts, 'siti').map(c => c.id),
    ['2@c.us'],
  );
  assert.deepEqual(
    filterWaContacts(contacts, '8123').map(c => c.id),
    ['1@c.us'],
  );
  assert.deepEqual(
    filterWaContacts(contacts, '+62 821').map(c => c.id),
    ['2@c.us'],
  );
  assert.deepEqual(filterWaContacts(contacts, '  '), contacts);
  assert.deepEqual(filterWaContacts(contacts, 'zzz'), []);
});

test('selection toggles, selects all filtered, and deselects only the filtered set', () => {
  const filtered = [contact({ id: '1@c.us' }), contact({ id: '2@c.us', number: '6282198765432' })];
  assert.deepEqual(toggleWaContactSelection([], '1@c.us'), ['1@c.us']);
  assert.deepEqual(toggleWaContactSelection(['1@c.us'], '1@c.us'), []);
  assert.deepEqual(selectAllFilteredWaContacts(['9@c.us'], filtered), ['9@c.us', '1@c.us', '2@c.us']);
  assert.deepEqual(selectAllFilteredWaContacts(['1@c.us'], filtered), ['1@c.us', '2@c.us']);
  assert.deepEqual(deselectFilteredWaContacts(['1@c.us', '9@c.us'], filtered), ['9@c.us']);
});

test('payload builders bind exactly one session', () => {
  assert.deepEqual(buildWaContactsTarget('sess-1', ['1@c.us', '2@c.us']), {
    sessionId: 'sess-1',
    contactIds: ['1@c.us', '2@c.us'],
  });
  assert.deepEqual(buildWhatsAppImportPayload('sess-2'), { sessionId: 'sess-2' });
});

test('spreadsheet template path and filename follow the backend route', () => {
  assert.equal(spreadsheetTemplatePath('xlsx'), '/messages/send/spreadsheet-template?format=xlsx');
  assert.equal(spreadsheetTemplatePath('csv'), '/messages/send/spreadsheet-template?format=csv');
  assert.equal(spreadsheetTemplateFilename('xlsx'), 'send-spreadsheet-template.xlsx');
  assert.equal(spreadsheetTemplateFilename('csv'), 'send-spreadsheet-template.csv');
});

test('fetchAllWaContacts pages until a short page and only ever asks for its session', async () => {
  const calls: Array<{ sessionId: string; limit: number; offset: number }> = [];
  const fullPage = Array.from({ length: WA_CONTACTS_PAGE_SIZE }, (_, i) => contact({ id: `${i}@c.us` }));
  const fetcher = (sessionId: string, limit: number, offset: number) => {
    calls.push({ sessionId, limit, offset });
    return Promise.resolve(offset === 0 ? fullPage : [contact({ id: 'last@c.us' })]);
  };
  const all = await fetchAllWaContacts('sess-9', fetcher);
  assert.equal(all.length, WA_CONTACTS_PAGE_SIZE + 1);
  assert.deepEqual(calls, [
    { sessionId: 'sess-9', limit: WA_CONTACTS_PAGE_SIZE, offset: 0 },
    { sessionId: 'sess-9', limit: WA_CONTACTS_PAGE_SIZE, offset: WA_CONTACTS_PAGE_SIZE },
  ]);
});

test('fetchAllWaContacts stops when the server ignores offset and repeats the first page', async () => {
  const fullPage = Array.from({ length: WA_CONTACTS_PAGE_SIZE }, (_, i) => contact({ id: `${i}@c.us` }));
  let calls = 0;
  const fetcher = () => {
    calls += 1;
    // A server that ignores `offset` hands back the identical full page every time; without the
    // repeated-page break this walk would never terminate.
    return Promise.resolve(fullPage);
  };
  const all = await fetchAllWaContacts('sess-9', fetcher);
  assert.equal(calls, 2, 'the repeated page must end the walk');
  assert.equal(all.length, WA_CONTACTS_PAGE_SIZE, 'the repeated page must not be duplicated');
});

test('fetchAllWaContacts honours the maxItems ceiling', async () => {
  let nextId = 0;
  const fetcher = () =>
    Promise.resolve(Array.from({ length: WA_CONTACTS_PAGE_SIZE }, () => contact({ id: `${nextId++}@c.us` })));
  const all = await fetchAllWaContacts('sess-9', fetcher, WA_CONTACTS_PAGE_SIZE * 2 + 5);
  assert.equal(all.length, WA_CONTACTS_PAGE_SIZE * 2 + 5);
});

test('isSessionReady gates on the ready status only', () => {
  assert.equal(isSessionReady({ status: 'ready' } as never), true);
  assert.equal(isSessionReady({ status: 'disconnected' } as never), false);
  assert.equal(isSessionReady(undefined), false);
});
