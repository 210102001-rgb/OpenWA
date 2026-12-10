import { FRIENDLY_ERROR_CODES, resolveFriendlyError } from './friendly-errors';

describe('resolveFriendlyError', () => {
  it.each([
    [409, 'Session is not connected. The WhatsApp client is not ready.', 'SESSION_NOT_READY'],
    [400, 'Session not started', 'SESSION_NOT_READY'],
    [400, 'QR code not ready yet', 'QR_EXPIRED'],
    [400, 'Pairing timed out, please retry', 'QR_EXPIRED'],
    [500, 'Authentication timed out waiting for WhatsApp Web runtime readiness', 'AUTH_TIMEOUT'],
    [
      400,
      'WhatsApp could not resolve the recipient 628123@c.us. Either the number is not on WhatsApp',
      'RECIPIENT_NOT_ON_WHATSAPP',
    ],
    [400, 'Error: No LID for user', 'RECIPIENT_NOT_ON_WHATSAPP'],
    [429, 'ThrottlerException: Too Many Requests', 'RATE_LIMITED'],
    [429, 'Send pacing daily cap reached', 'RATE_LIMITED'],
    [400, 'Invalid login: 535-5.7.8 Username and Password not accepted', 'SMTP_AUTH_FAILED'],
    [500, 'EAUTH: authentication failed', 'SMTP_AUTH_FAILED'],
    [500, 'Greeting never received', 'SMTP_UNREACHABLE'],
    [502, 'connect ECONNREFUSED 127.0.0.1:587', 'SMTP_UNREACHABLE'],
    [502, 'getaddrinfo ENOTFOUND smtp.example.com', 'SMTP_UNREACHABLE'],
    [400, 'Email notifications are not enabled', 'SMTP_NOT_CONFIGURED'],
    [400, 'SMTP host is not configured', 'SMTP_NOT_CONFIGURED'],
    [400, 'host is required when email is enabled', 'SMTP_NOT_CONFIGURED'],
    [400, 'Destination address is not allowed', 'SSRF_BLOCKED'],
    [403, 'API key is not allowed for session abc', 'SESSION_FORBIDDEN'],
    [401, 'Access to session denied', 'SESSION_FORBIDDEN'],
    [403, 'Insufficient permissions. Required: admin', 'PERMISSION_DENIED'],
    [400, 'chatId must be a valid phone number', 'INVALID_CHAT_ID'],
    [400, 'Invalid phone number format', 'INVALID_CHAT_ID'],
    [413, 'Base64 media exceeds the maximum allowed size of 52428800 bytes', 'MEDIA_TOO_LARGE'],
    [413, 'Payload Too Large', 'MEDIA_TOO_LARGE'],
    [404, 'Session not found', 'SESSION_NOT_FOUND'],
    [400, 'Session already authenticated', 'SESSION_ALREADY_CONNECTED'],
    [400, 'name should not be empty', 'VALIDATION_FAILED'],
  ])('maps %i "%s" to %s', (status, message, code) => {
    const resolved = resolveFriendlyError(status, message);
    expect(resolved?.code).toBe(code);
    expect(resolved?.friendlyMessage.length).toBeGreaterThan(0);
    expect(resolved?.hint.length).toBeGreaterThan(0);
  });

  it('joins validation message arrays before matching', () => {
    expect(resolveFriendlyError(400, ['chatId must be a string', 'chatId should not be empty'])?.code).toBe(
      'INVALID_CHAT_ID',
    );
    expect(resolveFriendlyError(400, ['name should not be empty'])?.code).toBe('VALIDATION_FAILED');
  });

  it('returns null for unknown errors so they pass through untouched', () => {
    expect(resolveFriendlyError(500, 'Internal server error')).toBeNull();
    expect(resolveFriendlyError(404, 'Template not found')).toBeNull();
    expect(resolveFriendlyError(409, 'Group name already exists')).toBeNull();
    expect(resolveFriendlyError(400, '')).toBeNull();
    expect(resolveFriendlyError(400, undefined)).toBeNull();
  });

  it('respects status constraints (a 500 with a 400-only phrase stays unknown)', () => {
    expect(resolveFriendlyError(500, 'name should not be empty')).toBeNull();
    expect(resolveFriendlyError(200, 'Session is not connected')).toBeNull();
  });

  it('exposes a stable, duplicate-free code list', () => {
    expect(new Set(FRIENDLY_ERROR_CODES).size).toBe(FRIENDLY_ERROR_CODES.length);
    expect(FRIENDLY_ERROR_CODES).toContain('SESSION_NOT_READY');
  });
});
