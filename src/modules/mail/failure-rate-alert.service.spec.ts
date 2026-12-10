import { FailureRateAlertService, exceedsFailureThreshold } from './failure-rate-alert.service';
import { EffectiveEmailSettings } from './email-settings.service';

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
    failureAlertEnabled: true,
    failureAlertThresholdPercent: 20,
    failureAlertWindowMinutes: 60,
    failureAlertMinAttempts: 10,
    failureAlertCooldownMinutes: 60,
    envOverrides: [],
    ...overrides,
  };
}

describe('exceedsFailureThreshold', () => {
  it('requires both the percentage threshold and the minimum volume', () => {
    expect(exceedsFailureThreshold({ attempts: 10, failurePercent: 20 }, 20, 10)).toBe(true);
    expect(exceedsFailureThreshold({ attempts: 9, failurePercent: 100 }, 20, 10)).toBe(false); // 1 failure never alerts
    expect(exceedsFailureThreshold({ attempts: 100, failurePercent: 19.9 }, 20, 10)).toBe(false);
  });
});

describe('FailureRateAlertService.evaluate', () => {
  const mailService = { send: jest.fn() };
  const settingsService = { getEffective: jest.fn() };
  const disconnectAlert = { resolveAlertRecipients: jest.fn() };
  const sessionRepository = { findOne: jest.fn() };
  const auditService = { logInfo: jest.fn(), logWarn: jest.fn() };
  let rates: Array<{ sessionId: string; attempts: string; failed: string }>;
  let coolingDown: boolean;
  let stamped: Array<[string, string]>;
  let service: FailureRateAlertService;

  beforeEach(() => {
    jest.clearAllMocks();
    rates = [];
    coolingDown = false;
    stamped = [];
    mailService.send.mockResolvedValue({ ok: true, message: 'sent' });
    settingsService.getEffective.mockResolvedValue(makeSettings());
    disconnectAlert.resolveAlertRecipients.mockResolvedValue(['operator@example.com']);
    sessionRepository.findOne.mockResolvedValue({ id: 's1', name: 'toko-utama', phone: '6281234567890' });

    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(() => Promise.resolve(rates)),
    };
    const messageRepository = { createQueryBuilder: jest.fn(() => qb) };
    const alertState = {
      isCoolingDown: jest.fn(() => Promise.resolve(coolingDown)),
      stampAlert: jest.fn((sessionId: string, kind: string) => {
        stamped.push([sessionId, kind]);
        coolingDown = true;
        return Promise.resolve(undefined);
      }),
    };
    service = new FailureRateAlertService(
      mailService as never,
      settingsService as never,
      disconnectAlert as never,
      messageRepository as never,
      sessionRepository as never,
      alertState as never,
      auditService as never,
    );
  });

  it('stays silent below the threshold', async () => {
    rates = [{ sessionId: 's1', attempts: '100', failed: '10' }]; // 10% < 20%
    await service.evaluate();
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('stays silent below the minimum volume even at 100% failure', async () => {
    rates = [{ sessionId: 's1', attempts: '3', failed: '3' }];
    await service.evaluate();
    expect(mailService.send).not.toHaveBeenCalled();
  });

  it('alerts once above the threshold and stamps the persisted cooldown', async () => {
    rates = [{ sessionId: 's1', attempts: '20', failed: '10' }]; // 50%
    await service.evaluate();

    expect(mailService.send).toHaveBeenCalledTimes(1);
    const [to, subject, text] = mailService.send.mock.calls[0] as [string, string, string];
    expect(to).toBe('operator@example.com');
    expect(subject).toContain('toko-utama');
    expect(text).toContain('50.0%');
    expect(stamped).toEqual([['s1', 'failure_rate_cooldown']]);
    expect(auditService.logInfo).toHaveBeenCalled();

    // Second tick inside the cooldown: no repeat mail.
    await service.evaluate();
    expect(mailService.send).toHaveBeenCalledTimes(1);
  });

  it('does nothing while the alert is disarmed or email is disabled', async () => {
    rates = [{ sessionId: 's1', attempts: '20', failed: '20' }];
    settingsService.getEffective.mockResolvedValue(makeSettings({ failureAlertEnabled: false }));
    await service.evaluate();
    settingsService.getEffective.mockResolvedValue(makeSettings({ enabled: false }));
    await service.evaluate();
    expect(mailService.send).not.toHaveBeenCalled();
  });
});
