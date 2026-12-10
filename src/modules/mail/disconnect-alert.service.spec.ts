import { DisconnectAlertService } from './disconnect-alert.service';
import { EffectiveEmailSettings } from './email-settings.service';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { User } from '../auth/entities/user.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';

const SESSION_ID = 'session-1';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'operator1',
    passwordHash: 'x',
    displayName: null,
    email: 'operator@example.com',
    role: ApiKeyRole.OPERATOR,
    allowedSessions: [SESSION_ID],
    allowedIps: null,
    isActive: true,
    credentialsUpdatedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: SESSION_ID,
    name: 'toko-utama',
    status: SessionStatus.DISCONNECTED,
    phone: '6281234567890',
    pushName: 'Toko',
    lastDisconnectReason: 'logged out',
    ...overrides,
  } as Session;
}

function makeSettings(overrides: Partial<EffectiveEmailSettings> = {}): EffectiveEmailSettings {
  return {
    enabled: true,
    host: 'smtp.example.com',
    port: 587,
    secure: false,
    username: 'alerts@example.com',
    password: 'secret',
    fromName: 'OpenWA',
    fromAddress: 'alerts@example.com',
    alertCooldownMinutes: 15,
    logoUrl: null,
    failureAlertEnabled: false,
    failureAlertThresholdPercent: 20,
    failureAlertWindowMinutes: 60,
    failureAlertMinAttempts: 10,
    failureAlertCooldownMinutes: 60,
    envOverrides: [],
    ...overrides,
  };
}

describe('DisconnectAlertService', () => {
  const mailService = { send: jest.fn() };
  const settingsService = { getEffective: jest.fn() };
  const userRepository = { find: jest.fn() };
  const sessionRepository = { findOne: jest.fn() };
  const auditService = { logInfo: jest.fn(), logWarn: jest.fn() };
  let service: DisconnectAlertService;

  beforeEach(() => {
    jest.clearAllMocks();
    mailService.send.mockResolvedValue({ ok: true, message: 'sent' });
    settingsService.getEffective.mockResolvedValue(makeSettings());
    userRepository.find.mockResolvedValue([makeUser()]);
    sessionRepository.findOne.mockResolvedValue(makeSession());
    service = new DisconnectAlertService(
      mailService as never,
      settingsService as never,
      userRepository as never,
      sessionRepository as never,
      auditService as never,
    );
  });

  it('emails the scoped owner on ready -> disconnected with session details', async () => {
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);

    expect(mailService.send).toHaveBeenCalledTimes(1);
    const [to, subject, text, options] = mailService.send.mock.calls[0] as [string, string, string, { html?: string }];
    expect(to).toBe('operator@example.com');
    expect(subject).toBe('[Goffi Beacon] Sesi toko-utama terputus');
    expect(options.html).toContain('Goffi Beacon');
    expect(options.html).toContain('#0085b5');
    expect(text).toContain('toko-utama');
    expect(text).toContain('081234567890');
    expect(text).toContain('disconnected');
    expect(text).toContain('logged out');
    expect(text).toContain('UTC');
    expect(text).toContain('Sessions');
    expect(auditService.logInfo).toHaveBeenCalled();
  });

  it('renders the hosted logo URL from settings in the alert HTML (no cid)', async () => {
    settingsService.getEffective.mockResolvedValue(
      makeSettings({ logoUrl: 'https://cdn.example.com/goffi-beacon-logo.png' }),
    );
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    const [, , , options] = mailService.send.mock.calls[0] as [string, string, string, { html?: string }];
    expect(options.html).toContain('src="https://cdn.example.com/goffi-beacon-logo.png"');
    expect(options.html).not.toContain('cid:');
  });

  it('uses the failed subject and status on a FAILED transition', async () => {
    await service.maybeAlert(SESSION_ID, SessionStatus.FAILED);
    const [, subject, text] = mailService.send.mock.calls[0] as [string, string, string];
    expect(subject).toBe('[Goffi Beacon] Sesi toko-utama gagal');
    expect(text).toContain('failed');
  });

  it('ignores transitions into non-down statuses', async () => {
    await service.maybeAlert(SESSION_ID, SessionStatus.READY);
    await service.maybeAlert(SESSION_ID, SessionStatus.QR_READY);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('cooldown suppresses a second alert inside the window', async () => {
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(1);
  });

  it('cooldown of 0 disables suppression', async () => {
    settingsService.getEffective.mockResolvedValue(makeSettings({ alertCooldownMinutes: 0 }));
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(2);
  });

  it('cooldown is per session, not global', async () => {
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    userRepository.find.mockResolvedValue([makeUser({ allowedSessions: ['session-2'] })]);
    sessionRepository.findOne.mockResolvedValue(makeSession({ id: 'session-2', name: 'cabang' }));
    await service.maybeAlert('session-2', SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(2);
  });

  it('does not send when email is disabled', async () => {
    settingsService.getEffective.mockResolvedValue(makeSettings({ enabled: false }));
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('does not send when the owner has no email and no admin fallback exists', async () => {
    userRepository.find.mockResolvedValue([makeUser({ email: null })]);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('falls back to active admins with an email when no scoped owner has one', async () => {
    // The repository query filters isActive=true, so only active users come back.
    userRepository.find.mockResolvedValue([
      makeUser({ id: 'op', email: null }),
      makeUser({
        id: 'adm',
        username: 'admin',
        email: 'admin@example.com',
        role: ApiKeyRole.ADMIN,
        allowedSessions: null,
      }),
      makeUser({ id: 'op2', email: 'other@example.com', allowedSessions: ['another-session'] }),
    ]);

    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(1);
    const sendCalls = mailService.send.mock.calls as unknown as Array<[string, string, string, { html?: string }]>;
    expect(sendCalls[0][0]).toBe('admin@example.com');
    expect(sendCalls[0][3].html).toContain('Goffi Beacon');
  });

  it('prefers scoped owners over the admin fallback', async () => {
    userRepository.find.mockResolvedValue([
      makeUser(),
      makeUser({ id: 'adm', email: 'admin@example.com', role: ApiKeyRole.ADMIN, allowedSessions: null }),
    ]);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(1);
    const sendCalls = mailService.send.mock.calls as unknown as Array<[string, string, string, { html?: string }]>;
    expect(sendCalls[0][0]).toBe('operator@example.com');
    expect(sendCalls[0][3].html).toContain('Goffi Beacon');
  });

  it('an intentional stop suppresses the alert, and the mark is one-shot', async () => {
    service.markIntentional(SESSION_ID);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();

    // Mark consumed: the NEXT unexpected disconnect alerts again.
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).toHaveBeenCalledTimes(1);
  });

  it('a persisted cooldown from before a restart still suppresses (fresh service, DB anchor)', async () => {
    const alertState = {
      consumeIntentionalMark: jest.fn().mockResolvedValue(false),
      lastAlertAt: jest.fn().mockResolvedValue(Date.now() - 60_000), // alerted 1 min ago, cooldown is 15
      stampAlert: jest.fn().mockResolvedValue(undefined),
      markIntentional: jest.fn().mockResolvedValue(undefined),
    };
    const restarted = new DisconnectAlertService(
      mailService as never,
      settingsService as never,
      userRepository as never,
      sessionRepository as never,
      auditService as never,
      alertState as never,
    );
    await restarted.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('a persisted intentional mark from before a restart still suppresses', async () => {
    const alertState = {
      consumeIntentionalMark: jest.fn().mockResolvedValue(true),
      lastAlertAt: jest.fn().mockResolvedValue(undefined),
      stampAlert: jest.fn().mockResolvedValue(undefined),
      markIntentional: jest.fn().mockResolvedValue(undefined),
    };
    const restarted = new DisconnectAlertService(
      mailService as never,
      settingsService as never,
      userRepository as never,
      sessionRepository as never,
      auditService as never,
      alertState as never,
    );
    await restarted.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('an expired intentional mark no longer suppresses', async () => {
    jest.useFakeTimers();
    try {
      service.markIntentional(SESSION_ID);
      jest.advanceTimersByTime(6 * 60 * 1000);
      await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
      expect(mailService.send).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('SMTP failure is audited and never throws', async () => {
    mailService.send.mockResolvedValue({ ok: false, message: 'SMTP down', failureKind: 'send_failed' });
    await expect(service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED)).resolves.toBeUndefined();
    expect(auditService.logWarn).toHaveBeenCalled();
  });

  it('unexpected internal failures never throw', async () => {
    settingsService.getEffective.mockRejectedValue(new Error('boom'));
    await expect(service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED)).resolves.toBeUndefined();
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('skips when the session row is gone (deleted mid-flight)', async () => {
    sessionRepository.findOne.mockResolvedValue(null);
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('omits phone and reason lines when the session has neither', async () => {
    sessionRepository.findOne.mockResolvedValue(makeSession({ phone: null, lastDisconnectReason: null }));
    await service.maybeAlert(SESSION_ID, SessionStatus.DISCONNECTED);
    const [, , text] = mailService.send.mock.calls[0] as [string, string, string];
    expect(text).not.toContain('Nomor WhatsApp');
    expect(text).not.toContain('Alasan:');
  });
});
