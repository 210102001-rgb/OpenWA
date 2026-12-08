// Unit tests for the email form logic (emailForms.ts). Two contracts are
// pinned hard: the user-email field (empty means null — an empty string would
// 400 — and a malformed address never leaves the client) and the SMTP
// write-only password rules (a stored password is never read back into the
// form, an untouched field sends nothing, a typed password is sent once, an
// explicit clear sends null).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EmailSettings } from '../services/api.ts';
import {
  buildEmailSettingsPayload,
  buildEmailTestPayload,
  emailPasswordPlaceholder,
  emailSettingsFormFromSettings,
  isConflict,
  isValidEmail,
  userEmailPayloadValue,
  validateEmailSettingsForm,
  validateUserEmail,
} from './emailForms.ts';

const SETTINGS: EmailSettings = {
  enabled: true,
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  username: 'alerts@example.com',
  passwordSet: true,
  passwordLast4: 'wxyz',
  fromName: 'OpenWA Alerts',
  fromAddress: 'alerts@example.com',
  alertCooldownMinutes: 30,
};

// ── User email ────────────────────────────────────────────────────────

test('isValidEmail accepts ordinary addresses and rejects malformed ones', () => {
  assert.equal(isValidEmail('budi@example.com'), true);
  assert.equal(isValidEmail('  budi.santoso+alert@sub.example.co.id  '), true);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail('budi'), false);
  assert.equal(isValidEmail('budi@example'), false);
  assert.equal(isValidEmail('budi santoso@example.com'), false);
  assert.equal(isValidEmail('@example.com'), false);
  assert.equal(isValidEmail('budi@@example.com'), false);
  assert.equal(isValidEmail(`${'a'.repeat(65)}@example.com`), false);
});

test('the user email field is optional: empty validates and sends null, never an empty string', () => {
  assert.equal(validateUserEmail(''), null);
  assert.equal(validateUserEmail('   '), null);
  assert.equal(userEmailPayloadValue(''), null);
  assert.equal(userEmailPayloadValue('   '), null);
});

test('a typed user email is trimmed and validated', () => {
  assert.equal(validateUserEmail(' budi@example.com '), null);
  assert.equal(userEmailPayloadValue(' budi@example.com '), 'budi@example.com');
  assert.deepEqual(validateUserEmail('bukan-email'), 'emailInvalid');
});

test('isConflict recognizes the backend 409 shape', () => {
  assert.equal(isConflict(Object.assign(new Error('dup'), { status: 409 })), true);
  assert.equal(isConflict(Object.assign(new Error('bad'), { status: 400 })), false);
  assert.equal(isConflict(new Error('plain')), false);
  assert.equal(isConflict(null), false);
});

// ── SMTP settings ─────────────────────────────────────────────────────

test('the form never carries a stored password, even if a response smuggled one in', () => {
  const hostile = { ...SETTINGS, password: 'rahasia' } as EmailSettings;
  const form = emailSettingsFormFromSettings(hostile);
  assert.equal(form.password, '');
  assert.equal(form.clearPassword, false);
  assert.equal(emailPasswordPlaceholder(SETTINGS), '••••wxyz');
  assert.equal(emailPasswordPlaceholder({ passwordSet: false, passwordLast4: null }), '');
  assert.equal(emailPasswordPlaceholder({ passwordSet: true, passwordLast4: null }), '••••');
});

test('an untouched password field omits password from the payload', () => {
  const payload = buildEmailSettingsPayload(emailSettingsFormFromSettings(SETTINGS));
  assert.ok(!('password' in payload));
  assert.equal(payload.host, 'smtp.example.com');
  assert.equal(payload.port, 587);
  assert.equal(payload.secure, false);
  assert.equal(payload.alertCooldownMinutes, 30);
});

test('a typed password is sent verbatim; an explicit clear sends null', () => {
  const typed = buildEmailSettingsPayload({ ...emailSettingsFormFromSettings(SETTINGS), password: '  sandi baru  ' });
  assert.equal(typed.password, '  sandi baru  ');

  const cleared = buildEmailSettingsPayload({
    ...emailSettingsFormFromSettings(SETTINGS),
    clearPassword: true,
    password: 'sandi baru',
  });
  assert.equal(cleared.password, null);
});

test('text fields are trimmed in the payload, and emptied ones clear with null', () => {
  const payload = buildEmailSettingsPayload({
    ...emailSettingsFormFromSettings(SETTINGS),
    host: '  smtp.example.com ',
    username: ' alerts@example.com ',
    fromName: ' OpenWA ',
    fromAddress: ' alerts@example.com ',
  });
  assert.equal(payload.host, 'smtp.example.com');
  assert.equal(payload.username, 'alerts@example.com');
  assert.equal(payload.fromName, 'OpenWA');
  assert.equal(payload.fromAddress, 'alerts@example.com');

  // Blank strings are a backend 400; an emptied nullable field must send null.
  const cleared = buildEmailSettingsPayload({
    ...emailSettingsFormFromSettings(SETTINGS),
    host: '  ',
    username: '',
    fromName: '',
    fromAddress: '',
  });
  assert.equal(cleared.host, null);
  assert.equal(cleared.username, null);
  assert.equal(cleared.fromName, null);
  assert.equal(cleared.fromAddress, null);
});

test('validation requires the host only while enabled, and checks ranges', () => {
  const form = emailSettingsFormFromSettings(SETTINGS);
  assert.equal(validateEmailSettingsForm(form), null);

  assert.deepEqual(validateEmailSettingsForm({ ...form, host: ' ' }), { key: 'hostRequired' });
  // Disabled: a half-filled config may be saved.
  assert.equal(validateEmailSettingsForm({ ...form, enabled: false, host: '', fromAddress: '' }), null);
  // The sender address is optional (the backend falls back to the username).
  assert.equal(validateEmailSettingsForm({ ...form, fromAddress: '' }), null);

  assert.deepEqual(validateEmailSettingsForm({ ...form, fromAddress: 'bukan-email' }), {
    key: 'fromAddressInvalid',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, password: '   ' }), { key: 'passwordBlank' });
  assert.equal(validateEmailSettingsForm({ ...form, password: '  sandi  ' }), null);
  assert.deepEqual(validateEmailSettingsForm({ ...form, port: '0' }), { key: 'portRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, port: '65536' }), { key: 'portRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, port: '587.5' }), { key: 'portRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, port: '' }), { key: 'portRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, alertCooldownMinutes: '-5' }), { key: 'cooldownRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, alertCooldownMinutes: '1441' }), { key: 'cooldownRange' });
  assert.deepEqual(validateEmailSettingsForm({ ...form, alertCooldownMinutes: 'abc' }), { key: 'cooldownRange' });
  assert.equal(validateEmailSettingsForm({ ...form, alertCooldownMinutes: '0' }), null);
  assert.equal(validateEmailSettingsForm({ ...form, alertCooldownMinutes: '1440' }), null);
});

// ── Test send ─────────────────────────────────────────────────────────

test('the test payload trims the recipient and rejects missing or malformed ones', () => {
  assert.deepEqual(buildEmailTestPayload(' budi@example.com '), { to: 'budi@example.com' });
  assert.deepEqual(buildEmailTestPayload(''), { errorKey: 'testRecipientRequired' });
  assert.deepEqual(buildEmailTestPayload('   '), { errorKey: 'testRecipientRequired' });
  assert.deepEqual(buildEmailTestPayload('bukan-email'), { errorKey: 'testRecipientInvalid' });
});
