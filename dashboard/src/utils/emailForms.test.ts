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
  EMAIL_PROVIDER_PRESETS,
  applyEmailProvider,
  buildEmailSettingsPayload,
  buildEmailTestPayload,
  detectEmailProvider,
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

test('logoUrl round-trips through the form, clears with null, and must be HTTPS', () => {
  const withLogo = { ...SETTINGS, logoUrl: 'https://cdn.example.com/beacon.png' };
  const form = emailSettingsFormFromSettings(withLogo);
  assert.equal(form.logoUrl, 'https://cdn.example.com/beacon.png');
  assert.equal(buildEmailSettingsPayload(form).logoUrl, 'https://cdn.example.com/beacon.png');
  assert.equal(validateEmailSettingsForm(form), null);

  // Emptied clears server-side with null (never a blank string).
  const cleared = buildEmailSettingsPayload({ ...form, logoUrl: '  ' });
  assert.equal(cleared.logoUrl, null);
  assert.equal(validateEmailSettingsForm({ ...form, logoUrl: '' }), null);

  // http / malformed values are refused client-side with the logoUrlInvalid key.
  assert.deepEqual(validateEmailSettingsForm({ ...form, logoUrl: 'http://cdn.example.com/beacon.png' }), {
    key: 'logoUrlInvalid',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, logoUrl: 'cdn.example.com/beacon.png' }), {
    key: 'logoUrlInvalid',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, logoUrl: 'bukan url' }), { key: 'logoUrlInvalid' });

  // A gateway predating the field (no logoUrl in the response) hydrates as empty.
  assert.equal(emailSettingsFormFromSettings(SETTINGS).logoUrl, '');
  assert.equal(buildEmailSettingsPayload(emailSettingsFormFromSettings(SETTINGS)).logoUrl, null);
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

// ── Provider presets (simple mode) ────────────────────────────────────

test('presets carry the providers\u2019 published SMTP endpoints', () => {
  assert.deepEqual(EMAIL_PROVIDER_PRESETS.gmail, {
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    appPasswordUrl: 'https://myaccount.google.com/apppasswords',
  });
  assert.equal(EMAIL_PROVIDER_PRESETS.outlook.host, 'smtp.office365.com');
  assert.equal(EMAIL_PROVIDER_PRESETS.outlook.port, 587);
  assert.equal(EMAIL_PROVIDER_PRESETS.outlook.secure, false);
  assert.equal(EMAIL_PROVIDER_PRESETS.yahoo.host, 'smtp.mail.yahoo.com');
  assert.equal(EMAIL_PROVIDER_PRESETS.yahoo.port, 465);
  assert.equal(EMAIL_PROVIDER_PRESETS.yahoo.secure, true);
});

test('detectEmailProvider recognizes a stored preset and falls back to manual', () => {
  assert.equal(detectEmailProvider({ host: 'smtp.gmail.com', port: 587, secure: false }), 'gmail');
  assert.equal(detectEmailProvider({ host: ' SMTP.Office365.com ', port: 587, secure: false }), 'outlook');
  assert.equal(detectEmailProvider({ host: 'smtp.mail.yahoo.com', port: 465, secure: true }), 'yahoo');
  // Same host on a different port/TLS mode is a hand-tuned config, not the preset.
  assert.equal(detectEmailProvider({ host: 'smtp.gmail.com', port: 465, secure: true }), 'manual');
  assert.equal(detectEmailProvider({ host: 'smtp.example.com', port: 587, secure: false }), 'manual');
  assert.equal(detectEmailProvider({ host: null, port: 587, secure: false }), 'manual');
});

test('a Gmail-stored config hydrates into simple mode with the sender address', () => {
  const form = emailSettingsFormFromSettings({
    ...SETTINGS,
    host: 'smtp.gmail.com',
    username: 'toko@gmail.com',
    fromAddress: 'toko@gmail.com',
  });
  assert.equal(form.provider, 'gmail');
  assert.equal(form.senderEmail, 'toko@gmail.com');
});

test('the simple-mode payload derives transport, username and From from the preset + sender', () => {
  const manual = emailSettingsFormFromSettings(SETTINGS);
  const simple = applyEmailProvider({ ...manual, senderEmail: ' toko@gmail.com ', fromName: '' }, 'gmail');
  const payload = buildEmailSettingsPayload({ ...simple, password: 'abcd efgh ijkl mnop' });
  assert.equal(payload.host, 'smtp.gmail.com');
  assert.equal(payload.port, 587);
  assert.equal(payload.secure, false);
  assert.equal(payload.username, 'toko@gmail.com');
  assert.equal(payload.fromAddress, 'toko@gmail.com');
  // Empty From name falls back to OpenWA in simple mode.
  assert.equal(payload.fromName, 'OpenWA');
  assert.equal(payload.password, 'abcd efgh ijkl mnop');
});

test('switching to manual keeps the preset-filled fields editable as-is', () => {
  const simple = applyEmailProvider(emailSettingsFormFromSettings(SETTINGS), 'yahoo');
  const manual = applyEmailProvider(simple, 'manual');
  assert.equal(manual.provider, 'manual');
  assert.equal(manual.host, 'smtp.mail.yahoo.com');
  assert.equal(manual.port, '465');
  assert.equal(manual.secure, true);
});

test('simple-mode validation requires a valid sender and an app password while enabled', () => {
  const form = applyEmailProvider(emailSettingsFormFromSettings(SETTINGS), 'gmail');
  assert.deepEqual(validateEmailSettingsForm({ ...form, senderEmail: '' }, { passwordSet: true }), {
    key: 'senderEmailRequired',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, senderEmail: 'bukan-email' }, { passwordSet: true }), {
    key: 'senderEmailInvalid',
  });
  // Enabled with nothing stored and nothing typed: the app password is required.
  assert.deepEqual(validateEmailSettingsForm({ ...form, senderEmail: 'toko@gmail.com' }, { passwordSet: false }), {
    key: 'appPasswordRequired',
  });
  // A stored password satisfies it; a typed one does too.
  assert.equal(validateEmailSettingsForm({ ...form, senderEmail: 'toko@gmail.com' }, { passwordSet: true }), null);
  assert.equal(
    validateEmailSettingsForm({ ...form, senderEmail: 'toko@gmail.com', password: 'app-pass' }, { passwordSet: false }),
    null,
  );
  // Disabled: a half-filled simple config may be saved.
  assert.equal(validateEmailSettingsForm({ ...form, enabled: false, senderEmail: '' }, { passwordSet: false }), null);
});

// ── Test send ─────────────────────────────────────────────────────────

test('the test payload trims the recipient and rejects missing or malformed ones', () => {
  assert.deepEqual(buildEmailTestPayload(' budi@example.com '), { to: 'budi@example.com' });
  assert.deepEqual(buildEmailTestPayload(''), { errorKey: 'testRecipientRequired' });
  assert.deepEqual(buildEmailTestPayload('   '), { errorKey: 'testRecipientRequired' });
  assert.deepEqual(buildEmailTestPayload('bukan-email'), { errorKey: 'testRecipientInvalid' });
});

test('failure-rate alert settings round-trip through the form and payload', () => {
  const form = emailSettingsFormFromSettings({
    ...SETTINGS,
    failureAlertEnabled: true,
    failureAlertThresholdPercent: 35,
    failureAlertWindowMinutes: 30,
    failureAlertMinAttempts: 25,
    failureAlertCooldownMinutes: 90,
  });
  assert.equal(form.failureAlertEnabled, true);
  assert.equal(form.failureAlertThresholdPercent, '35');

  const payload = buildEmailSettingsPayload(form);
  assert.equal(payload.failureAlertEnabled, true);
  assert.equal(payload.failureAlertThresholdPercent, 35);
  assert.equal(payload.failureAlertWindowMinutes, 30);
  assert.equal(payload.failureAlertMinAttempts, 25);
  assert.equal(payload.failureAlertCooldownMinutes, 90);

  // Defaults when the gateway predates the fields.
  const legacy = emailSettingsFormFromSettings(SETTINGS);
  assert.equal(legacy.failureAlertEnabled, false);
  assert.equal(legacy.failureAlertThresholdPercent, '20');
});

test('failure-rate alert ranges are validated against the backend DTO bounds', () => {
  const form = emailSettingsFormFromSettings(SETTINGS);
  assert.deepEqual(validateEmailSettingsForm({ ...form, failureAlertThresholdPercent: '0' }), {
    key: 'failureAlertRange',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, failureAlertThresholdPercent: '101' }), {
    key: 'failureAlertRange',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, failureAlertWindowMinutes: '4' }), {
    key: 'failureAlertRange',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, failureAlertMinAttempts: '0' }), {
    key: 'failureAlertRange',
  });
  assert.deepEqual(validateEmailSettingsForm({ ...form, failureAlertCooldownMinutes: '1441' }), {
    key: 'failureAlertRange',
  });
  assert.equal(
    validateEmailSettingsForm({
      ...form,
      failureAlertThresholdPercent: '100',
      failureAlertWindowMinutes: '1440',
      failureAlertMinAttempts: '10000',
      failureAlertCooldownMinutes: '0',
    }),
    null,
  );
});
