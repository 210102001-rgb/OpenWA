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

/**
 * Mail-provider presets for the simple Email Settings mode: the admin picks a
 * provider and fills in only the sender address + an app password; host, port,
 * TLS mode, username and From address are derived from the preset at save time.
 * Like the AI provider presets, nothing provider-specific is stored server-side —
 * the saved host/port/secure fields are the source of truth, and the mode shown
 * on load is detected back from them (see detectEmailProvider).
 */
export type EmailProviderId = 'gmail' | 'outlook' | 'yahoo' | 'manual';

export interface EmailProviderPreset {
  host: string;
  port: number;
  secure: boolean;
  /** Provider page where the admin creates the app password the form asks for. */
  appPasswordUrl: string;
}

export const EMAIL_PROVIDER_PRESETS: Record<Exclude<EmailProviderId, 'manual'>, EmailProviderPreset> = {
  gmail: {
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    appPasswordUrl: 'https://myaccount.google.com/apppasswords',
  },
  outlook: {
    host: 'smtp.office365.com',
    port: 587,
    secure: false,
    appPasswordUrl: 'https://account.microsoft.com/security',
  },
  yahoo: {
    host: 'smtp.mail.yahoo.com',
    port: 465,
    secure: true,
    appPasswordUrl: 'https://login.yahoo.com/account/security',
  },
};

/** From name used in simple mode when the admin leaves the optional field empty. */
export const EMAIL_DEFAULT_FROM_NAME = 'OpenWA';

/**
 * Which mode a stored configuration belongs to: an exact host+port+secure match
 * with a preset means simple mode for that provider; anything else is manual.
 */
export function detectEmailProvider(settings: Pick<EmailSettings, 'host' | 'port' | 'secure'>): EmailProviderId {
  const host = (settings.host ?? '').trim().toLowerCase();
  for (const [id, preset] of Object.entries(EMAIL_PROVIDER_PRESETS) as [
    Exclude<EmailProviderId, 'manual'>,
    EmailProviderPreset,
  ][]) {
    if (host === preset.host && settings.port === preset.port && settings.secure === preset.secure) return id;
  }
  return 'manual';
}

export interface EmailSettingsFormState {
  /** Simple-mode provider, or 'manual' for the full SMTP form. */
  provider: EmailProviderId;
  /** Simple mode: the sender mailbox — becomes both SMTP username and From address. */
  senderEmail: string;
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
  /** Optional public HTTPS logo URL for rendered email (both modes). */
  logoUrl: string;
  /** Send failure-rate alert settings. */
  failureAlertEnabled: boolean;
  failureAlertThresholdPercent: string;
  failureAlertWindowMinutes: string;
  failureAlertMinAttempts: string;
  failureAlertCooldownMinutes: string;
}

export function emailSettingsFormFromSettings(settings: EmailSettings): EmailSettingsFormState {
  return {
    provider: detectEmailProvider(settings),
    senderEmail: settings.fromAddress ?? settings.username ?? '',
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
    logoUrl: settings.logoUrl ?? '',
    failureAlertEnabled: settings.failureAlertEnabled ?? false,
    failureAlertThresholdPercent: String(settings.failureAlertThresholdPercent ?? 20),
    failureAlertWindowMinutes: String(settings.failureAlertWindowMinutes ?? 60),
    failureAlertMinAttempts: String(settings.failureAlertMinAttempts ?? 10),
    failureAlertCooldownMinutes: String(settings.failureAlertCooldownMinutes ?? 60),
  };
}

/**
 * Switch provider: a preset overwrites host/port/secure and mirrors the sender
 * address into username + From address, so the manual fields and the simple
 * fields never disagree. Switching to manual keeps every field as-is.
 */
export function applyEmailProvider(form: EmailSettingsFormState, provider: EmailProviderId): EmailSettingsFormState {
  if (provider === 'manual') return { ...form, provider };
  const preset = EMAIL_PROVIDER_PRESETS[provider];
  const sender = form.senderEmail.trim();
  return {
    ...form,
    provider,
    host: preset.host,
    port: String(preset.port),
    secure: preset.secure,
    username: sender,
    fromAddress: sender,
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

/** True for an absolute https URL (the only shape a hosted email logo may take). */
export function isHttpsLogoUrl(value: string): boolean {
  try {
    return new URL(value.trim()).protocol === 'https:';
  } catch {
    return false;
  }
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
export function validateEmailSettingsForm(
  form: EmailSettingsFormState,
  options?: { passwordSet?: boolean },
): EmailSettingsFormError | null {
  if (form.provider !== 'manual') {
    // Simple mode: the sender address is the username and the From address, so
    // it must be a real mailbox; the app password is required while enabled
    // unless one is already stored (provider SMTP always needs auth).
    if (form.enabled && form.senderEmail.trim() === '') return { key: 'senderEmailRequired' };
    if (form.senderEmail.trim() !== '' && !isValidEmail(form.senderEmail)) return { key: 'senderEmailInvalid' };
    if (form.enabled && !options?.passwordSet && !form.clearPassword && form.password === '') {
      return { key: 'appPasswordRequired' };
    }
  } else {
    if (form.enabled && form.host.trim() === '') return { key: 'hostRequired' };

    const port = parseWholeNumber(form.port);
    if (port === null || port < 1 || port > 65_535) return { key: 'portRange' };

    if (form.fromAddress.trim() !== '' && !isValidEmail(form.fromAddress)) return { key: 'fromAddressInvalid' };
  }

  if (!form.clearPassword && form.password !== '' && form.password.trim() === '') return { key: 'passwordBlank' };

  // Optional hosted logo: empty means "use the dashboard/CID fallback"; a
  // filled value must be an absolute HTTPS URL (the backend DTO enforces
  // the same rule — http images are blocked as mixed content by webmail).
  if (form.logoUrl.trim() !== '' && !isHttpsLogoUrl(form.logoUrl)) return { key: 'logoUrlInvalid' };

  const cooldown = parseWholeNumber(form.alertCooldownMinutes);
  if (cooldown === null || cooldown < 0 || cooldown > 1440) return { key: 'cooldownRange' };

  // Failure-rate alert ranges mirror the backend DTO (threshold 1–100, window
  // 5–1440, min attempts 1–10000, cooldown 0–1440); validated even while the
  // alert is off so a stored value can never be out of range when armed.
  const threshold = parseWholeNumber(form.failureAlertThresholdPercent);
  if (threshold === null || threshold < 1 || threshold > 100) return { key: 'failureAlertRange' };
  const windowMinutes = parseWholeNumber(form.failureAlertWindowMinutes);
  if (windowMinutes === null || windowMinutes < 5 || windowMinutes > 1440) return { key: 'failureAlertRange' };
  const minAttempts = parseWholeNumber(form.failureAlertMinAttempts);
  if (minAttempts === null || minAttempts < 1 || minAttempts > 10_000) return { key: 'failureAlertRange' };
  const failureCooldown = parseWholeNumber(form.failureAlertCooldownMinutes);
  if (failureCooldown === null || failureCooldown < 0 || failureCooldown > 1440) return { key: 'failureAlertRange' };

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
  // Simple mode derives the transport fields from the preset and the sender
  // address, so what is stored is exactly what the preset promises even if the
  // (hidden) manual fields drifted. An empty From name falls back to OpenWA.
  const simple = form.provider !== 'manual' ? EMAIL_PROVIDER_PRESETS[form.provider] : null;
  const payload: EmailSettingsPayload = simple
    ? {
        enabled: form.enabled,
        host: simple.host,
        port: simple.port,
        secure: simple.secure,
        username: nullableText(form.senderEmail),
        fromName: nullableText(form.fromName) ?? EMAIL_DEFAULT_FROM_NAME,
        fromAddress: nullableText(form.senderEmail),
        alertCooldownMinutes: Number(form.alertCooldownMinutes),
        logoUrl: nullableText(form.logoUrl),
        failureAlertEnabled: form.failureAlertEnabled,
        failureAlertThresholdPercent: Number(form.failureAlertThresholdPercent),
        failureAlertWindowMinutes: Number(form.failureAlertWindowMinutes),
        failureAlertMinAttempts: Number(form.failureAlertMinAttempts),
        failureAlertCooldownMinutes: Number(form.failureAlertCooldownMinutes),
      }
    : {
        enabled: form.enabled,
        host: nullableText(form.host),
        port: Number(form.port),
        secure: form.secure,
        username: nullableText(form.username),
        fromName: nullableText(form.fromName),
        fromAddress: nullableText(form.fromAddress),
        alertCooldownMinutes: Number(form.alertCooldownMinutes),
        logoUrl: nullableText(form.logoUrl),
        failureAlertEnabled: form.failureAlertEnabled,
        failureAlertThresholdPercent: Number(form.failureAlertThresholdPercent),
        failureAlertWindowMinutes: Number(form.failureAlertWindowMinutes),
        failureAlertMinAttempts: Number(form.failureAlertMinAttempts),
        failureAlertCooldownMinutes: Number(form.failureAlertCooldownMinutes),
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
