import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortJid } from './formatJid.ts';

test('shortJid strips phone/chat suffixes for display', () => {
  assert.equal(shortJid('628123456789@c.us'), '08123456789');
  assert.equal(shortJid('628123456789@s.whatsapp.net'), '08123456789');
  assert.equal(shortJid('14155552671@c.us'), '+1 415 555 2671');
  assert.equal(shortJid('120363000000@g.us'), '120363000000');
});

test('shortJid keeps ambiguous or non-phone ids intact', () => {
  assert.equal(shortJid('123456789@lid'), '123456789@lid');
  assert.equal(shortJid('status@broadcast'), 'status@broadcast');
  assert.equal(shortJid('channel@newsletter'), 'channel@newsletter');
  assert.equal(shortJid('me'), 'me');
  assert.equal(shortJid('not-a-jid'), 'not-a-jid');
  assert.equal(shortJid(''), '');
});
