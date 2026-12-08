// Pure form logic for the user-email field and the Email Settings (SMTP) page:
// email format validation, the user create/update email value (empty clears to
// null, never an empty string — the API 400s those), and the SMTP settings
// payload builder with its write-only password contract (a stored password is
// never read back into the form, an untouched field sends nothing, an explicit
// clear sends null). Kept out of the pages so both contracts are unit-testable.
import type { EmailSettings, EmailSettingsPayload } from '../services/api';

// ── Email address validation ──────────────────────────────────────────

// Deliberately a shape check, not full RFC 5322: one @, a dotted domain, no
// whitespace. The backend DTO is the authority; this only keeps the common
// typos from round-tripping.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  const at = trimmed.indexOf('@');
  if (at <= 0 || at > 64) return false;
  return EMAIL_PATTERN.test(trimmed);
}

/**
 * Validate the optional user-email field. Empty is valid — it means "no
 * email" and is sent as null. Returns an i18n key suffix under users.errors,
 * or null when the value may be sent.
 */
export function validateUserEmail(raw: string): 'emailInvalid' | null {
  if (raw.trim() === '') return null;
  return isValidEmail(raw) ? null : 'emailInvalid';
}

/** The email value for a user create/update body: trimmed, empty → null. */
export function userEmailPayloadValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/** True when an error is the backend's 409 (duplicate email/username). */
export function isConflict(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 409;
}

// ── SMTP settings form ────────────────────────────────────────────────

export interface EmailSettingsFormState {
  enabled: boolean;
  host: string;
  port: string;
  secure: boolean;
  username: string;
  /** The newly typed password; always starts empty — the stored one is never shown. */
  password: string;
  /** True after the admin pressed "remove password": the save sends password: null. */
  clearPassword: boolean;
  fromName: string;
  fromAddress: string;
  alertCooldownMinutes: string;
}

export function emailSettingsFormFromSettings(settings: EmailSettings): EmailSettingsFormState {
  return {
    enabled: settings.enabled,
    host: settings.host ?? '',
    port: String(settings.port ?? 587),
    secure: settings.secure,
    username: settings.username ?? '',
    password: '',
    clearPassword: false,
    fromName: settings.fromName ?? '',
    fromAddress: settings.fromAddress ?? '',
    alertCooldownMinutes: String(settings.alertCooldownMinutes ?? 0),
  };
}

/** Placeholder for the password field: bullets + last4 when one is stored, else ''. */
export function emailPasswordPlaceholder(settings: Pick<EmailSettings, 'passwordSet' | 'passwordLast4'>): string {
  if (!settings.passwordSet) return '';
  return `••••${settings.passwordLast4 ?? ''}`;
}

export interface EmailSettingsFormError {
  /** i18n key suffix under emailSettings.errors. */
  key: string;
}

function parseWholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isInteger(value) ? value : null;
}

/**
 * Validate the SMTP form before the PUT, mirroring the backend DTO: host is
 * required while alerts are enabled (a disabled config may be saved half
 * filled), the sender address is optional (the backend falls back to the
 * SMTP username) but must be a valid address when present, port is
 * 1–65535, cooldown 0–1440, and a typed password may not be spaces only
 * (blank strings are a backend 400, not a clear).
 */
export function validateEmailSettingsForm(form: EmailSettingsFormState): EmailSettingsFormError | null {
  if (form.enabled && form.host.trim() === '') return { key: 'hostRequired' };

  const port = parseWholeNumber(form.port);
  if (port === null || port < 1 || port > 65_535) return { key: 'portRange' };

  if (form.fromAddress.trim() !== '' && !isValidEmail(form.fromAddress)) return { key: 'fromAddressInvalid' };

  if (!form.clearPassword && form.password !== '' && form.password.trim() === '') return { key: 'passwordBlank' };

  const cooldown = parseWholeNumber(form.alertCooldownMinutes);
  if (cooldown === null || cooldown < 0 || cooldown > 1440) return { key: 'cooldownRange' };

  return null;
}

/** Trimmed text, or null when empty — the backend clears nullable fields with
 * null and rejects blank strings with 400. */
function nullableText(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Build the PUT body. Write-only password contract: a typed password is sent
 * verbatim (SMTP passwords may legitimately contain spaces), an explicit
 * clear sends null, an untouched field omits the key entirely so the stored
 * password survives the save. The nullable text fields send null when
 * emptied so clearing them in the form actually clears them server-side.
 */
export function buildEmailSettingsPayload(form: EmailSettingsFormState): EmailSettingsPayload {
  const payload: EmailSettingsPayload = {
    enabled: form.enabled,
    host: nullableText(form.host),
    port: Number(form.port),
    secure: form.secure,
    username: nullableText(form.username),
    fromName: nullableText(form.fromName),
    fromAddress: nullableText(form.fromAddress),
    alertCooldownMinutes: Number(form.alertCooldownMinutes),
  };
  if (form.clearPassword) payload.password = null;
  else if (form.password !== '') payload.password = form.password;
  return payload;
}

// ── Test-send panel ───────────────────────────────────────────────────

/** Build the POST /settings/email/test body; the recipient must be a valid address. */
export function buildEmailTestPayload(to: string): { to: string } | { errorKey: string } {
  if (to.trim() === '') return { errorKey: 'testRecipientRequired' };
  if (!isValidEmail(to)) return { errorKey: 'testRecipientInvalid' };
  return { to: to.trim() };
}
