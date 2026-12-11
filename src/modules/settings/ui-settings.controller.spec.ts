import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { UiSettingsController } from './ui-settings.controller';
import { REQUIRED_ROLE_KEY, UNSCOPED_KEY } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { AuditAction } from '../audit/entities/audit-log.entity';

describe('UiSettingsController', () => {
  const service = {
    getEffective: jest.fn(),
    upsert: jest.fn(),
  };
  const audit = {
    logInfo: jest.fn(() => Promise.resolve()),
  };

  const controller = new UiSettingsController(service as never, audit as never);
  const req = { method: 'PUT', path: '/settings/ui' } as Request;

  beforeEach(() => {
    jest.clearAllMocks();
    audit.logInfo.mockImplementation(() => Promise.resolve());
  });

  it('GET returns the effective visibility', async () => {
    service.getEffective.mockResolvedValue({ enabledModules: ['send'], envOverride: false });
    await expect(controller.get()).resolves.toEqual({ enabledModules: ['send'], envOverride: false });
  });

  it('PUT saves through the service and audits the update', async () => {
    service.upsert.mockResolvedValue({ enabledModules: null, envOverride: false });

    await expect(controller.update({ enabledModules: null }, req)).resolves.toEqual({
      enabledModules: null,
      envOverride: false,
    });
    expect(service.upsert).toHaveBeenCalledWith({ enabledModules: null });
    expect(audit.logInfo).toHaveBeenCalledWith(
      AuditAction.UI_SETTINGS_UPDATED,
      expect.objectContaining({
        method: 'PUT',
        path: '/settings/ui',
        metadata: { enabledModules: null, envOverride: false },
      }),
    );
  });

  it('GET is readable by any authenticated role (VIEWER floor)', () => {
    const proto = UiSettingsController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    expect(new Reflector().get<ApiKeyRole | undefined>(REQUIRED_ROLE_KEY, proto.get)).toBe(ApiKeyRole.VIEWER);
  });

  it('PUT requires the ADMIN role and an unscoped key', () => {
    const proto = UiSettingsController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const reflector = new Reflector();
    expect(reflector.get<ApiKeyRole | undefined>(REQUIRED_ROLE_KEY, proto.update)).toBe(ApiKeyRole.ADMIN);
    expect(reflector.get<boolean | undefined>(UNSCOPED_KEY, proto.update)).toBe(true);
  });
});
