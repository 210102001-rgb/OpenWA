// Render test for the realtime-lost banner (BUG-1.3): it must tell the operator live updates
// stopped and offer a working Reconnect action — the recovery path useWebSocket always exposed
// but no page consumed.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { installJsdomGlobals as installJsdomGlobalsFn } from '../test-helpers/jsdom.ts';

type RTL = typeof import('@testing-library/react');
type BannerModule = typeof import('./ConnectionBanner.tsx');

let rtl: RTL;
let ConnectionBanner: BannerModule['ConnectionBanner'];
let installJsdomGlobals: typeof installJsdomGlobalsFn;

before(async () => {
  ({ installJsdomGlobals } = await import('../test-helpers/jsdom.ts'));
  await installJsdomGlobals();
  await import('../i18n/index.ts');
  rtl = await import('@testing-library/react');
  ({ ConnectionBanner } = await import('./ConnectionBanner.tsx'));
});

afterEach(() => {
  rtl.cleanup();
});

test('the banner announces the lost realtime connection and reconnects on click', () => {
  let reconnects = 0;
  rtl.render(createElement(ConnectionBanner, { onReconnect: () => (reconnects += 1) }));

  const alert = rtl.screen.getByRole('alert');
  assert.match(alert.textContent ?? '', /Realtime connection lost/);

  rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Reconnect' }));
  assert.equal(reconnects, 1);
});
