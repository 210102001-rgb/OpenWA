import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EmailSettingsController } from './email-settings.controller';
import { EffectiveEmailSettings } from './email-settings.service';
import { REQUIRED_ROLE_KEY, UNSCOPED_KEY } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { AuditAction } from '../audit/entities/audit-log.entity';

function makeSettings(overrides: Partial<EffectiveEmailSettings> = {}): EffectiveEmailSettings {
  return {
    enabled: true,
    host: 'smtp.example.com',
    port: 587,
    secure: false,
    username: 'alerts@example.com',
    password: 'smtp-secret-42',
    fromName: 'OpenWA',
    fromAddress: 'alerts@example.com',
    alertCooldownMinutes: 15,
    logoUrl: null,
    failureAlertEnabled: false,
    failureAlertThresholdPercent: 20,
    failureAlertWindowMinutes: 60,
    failureAlertMinAttempts: 10,
    failureAlertCooldownMinutes: 60,
    envOverrides: ['host'],
    ...overrides,
  };
}

describe('EmailSettingsController', () => {
  const settingsService = { getEffective: jest.fn(), upsert: jest.fn() };
  const mailService = { send: jest.fn() };
  const auditService = { logInfo: jest.fn(), logWarn: jest.fn() };
  const req = { method: 'GET', path: '/api/settings/email' } as never;
  let controller: EmailSettingsController;

  beforeEach(() => {
    jest.clearAllMocks();
    settingsService.getEffective.mockResolvedValue(makeSettings());
    settingsService.upsert.mockResolvedValue(makeSettings());
    mailService.send.mockResolvedValue({ ok: true, message: 'Email sent to admin@example.com' });
    controller = new EmailSettingsController(settingsService as never, mailService as never, auditService as never);
  });

  it('GET returns the contract shape and never the password', async () => {
    const view = await controller.get();
    expect(view).toEqual({
      enabled: true,
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      username: 'alerts@example.com',
      passwordSet: true,
      passwordLast4: 't-42',
      fromName: 'OpenWA',
      fromAddress: 'alerts@example.com',
      alertCooldownMinutes: 15,
      logoUrl: null,
      failureAlertEnabled: false,
      failureAlertThresholdPercent: 20,
      failureAlertWindowMinutes: 60,
      failureAlertMinAttempts: 10,
      failureAlertCooldownMinutes: 60,
      envOverrides: ['host'],
    });
    expect(JSON.stringify(view)).not.toContain('smtp-secret-42');
  });

  it('PUT upserts and audits field names only (never values)', async () => {
    const dto = { host: 'smtp.example.com', password: 'brand-new-secret' };
    const view = await controller.update(dto, req);

    expect(settingsService.upsert).toHaveBeenCalledWith(dto);
    expect(view.passwordSet).toBe(true);
    expect(auditService.logInfo).toHaveBeenCalledWith(
      AuditAction.EMAIL_SETTINGS_UPDATED,
      expect.objectContaining({ metadata: { fields: ['host', 'password'], enabled: true } }),
    );
    expect(JSON.stringify(auditService.logInfo.mock.calls)).not.toContain('brand-new-secret');
  });

  it('POST test returns 200 {ok:true} on success', async () => {
    const result = await controller.test({ to: 'admin@example.com' }, req);
    expect(result).toEqual({ ok: true, message: 'Email sent to admin@example.com' });
    const sendCalls = mailService.send.mock.calls as unknown as Array<[string, string, string, { html?: string }]>;
    expect(sendCalls[0][0]).toBe('admin@example.com');
    expect(sendCalls[0][1]).toBe('[Goffi Beacon] Email tes');
    expect(sendCalls[0][2]).toContain('email tes');
    expect(sendCalls[0][3].html).toContain('Goffi Beacon');
    expect(auditService.logInfo).toHaveBeenCalledWith(AuditAction.EMAIL_TEST_SENT, expect.anything());
  });

  it('POST test renders the hosted logo URL from settings (no cid reference)', async () => {
    settingsService.getEffective.mockResolvedValue(
      makeSettings({ logoUrl: 'https://cdn.example.com/goffi-beacon-logo.png' }),
    );
    await controller.test({ to: 'admin@example.com' }, req);
    const sendCalls = mailService.send.mock.calls as unknown as Array<[string, string, string, { html?: string }]>;
    expect(sendCalls[0][3].html).toContain('src="https://cdn.example.com/goffi-beacon-logo.png"');
    expect(sendCalls[0][3].html).not.toContain('cid:');
  });

  it('POST test maps disabled/not-configured to 400 {ok:false}', async () => {
    mailService.send.mockResolvedValue({
      ok: false,
      message: 'Email notifications are not enabled',
      failureKind: 'disabled',
    });
    const error = await controller.test({ to: 'admin@example.com' }, req).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(400);
    expect((error as HttpException).getResponse()).toEqual({
      ok: false,
      message: 'Email notifications are not enabled',
    });
    expect(auditService.logWarn).toHaveBeenCalledWith(AuditAction.EMAIL_TEST_FAILED, expect.anything());
  });

  it('POST test maps SMTP failures to 502 {ok:false} without the password', async () => {
    mailService.send.mockResolvedValue({ ok: false, message: '535 auth failed', failureKind: 'send_failed' });
    const error = await controller.test({ to: 'admin@example.com' }, req).catch((e: unknown) => e);
    expect((error as HttpException).getStatus()).toBe(502);
    expect((error as HttpException).getResponse()).toEqual({ ok: false, message: '535 auth failed' });
  });

  it('every handler requires ADMIN + an unscoped key (global-route fence)', () => {
    const reflector = new Reflector();
    const proto = EmailSettingsController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const handler of ['get', 'update', 'test']) {
      expect(reflector.get<ApiKeyRole | undefined>(REQUIRED_ROLE_KEY, proto[handler])).toBe(ApiKeyRole.ADMIN);
      expect(reflector.get<boolean | undefined>(UNSCOPED_KEY, proto[handler])).toBe(true);
    }
  });
});
