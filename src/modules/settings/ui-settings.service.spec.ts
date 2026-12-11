import { BadRequestException } from '@nestjs/common';
import { UI_MODULE_KEYS, UiSettingsService } from './ui-settings.service';
import { UiSettings } from './entities/ui-settings.entity';

describe('UiSettingsService', () => {
  let stored: UiSettings | null;
  let service: UiSettingsService;
  const savedEnv = process.env.UI_ENABLED_MODULES;

  const repository = {
    findOne: jest.fn(() => Promise.resolve(stored)),
    create: jest.fn((row: Partial<UiSettings>) => row as UiSettings),
    save: jest.fn((row: UiSettings) => {
      stored = { ...row, createdAt: new Date(), updatedAt: new Date() };
      return Promise.resolve(stored);
    }),
  };

  afterAll(() => {
    if (savedEnv === undefined) delete process.env.UI_ENABLED_MODULES;
    else process.env.UI_ENABLED_MODULES = savedEnv;
  });

  beforeEach(() => {
    stored = null;
    jest.clearAllMocks();
    repository.findOne.mockImplementation(() => Promise.resolve(stored));
    repository.create.mockImplementation((row: Partial<UiSettings>) => row as UiSettings);
    repository.save.mockImplementation((row: UiSettings) => {
      stored = { ...row, createdAt: new Date(), updatedAt: new Date() };
      return Promise.resolve(stored);
    });
    delete process.env.UI_ENABLED_MODULES;
    service = new UiSettingsService(repository as never);
  });

  it('defaults to all modules enabled (null) before the first save', async () => {
    expect(await service.getEffective()).toEqual({ enabledModules: null, envOverride: false });
  });

  it('stores the enabled list, deduplicated', async () => {
    const effective = await service.upsert({ enabledModules: ['sessions', 'send', 'send', 'emailSettings'] });
    expect(effective).toEqual({ enabledModules: ['sessions', 'send', 'emailSettings'], envOverride: false });
    expect(stored?.enabledModules).toEqual(['sessions', 'send', 'emailSettings']);
  });

  it('omitting the field keeps the stored list; null clears it back to all-enabled', async () => {
    await service.upsert({ enabledModules: ['send'] });
    expect((await service.upsert({})).enabledModules).toEqual(['send']);
    expect((await service.upsert({ enabledModules: null })).enabledModules).toBeNull();
    expect(stored?.enabledModules).toBeNull();
  });

  it('accepts an empty list (only the always-on dashboard home remains)', async () => {
    expect((await service.upsert({ enabledModules: [] })).enabledModules).toEqual([]);
  });

  it('rejects unknown module keys with 400 and saves nothing', async () => {
    await expect(service.upsert({ enabledModules: ['send', 'bogus', 'also-bogus'] })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.upsert({ enabledModules: ['bogus'] })).rejects.toThrow(/unknown module keys: bogus/);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('env override wins over the stored list and is reported', async () => {
    await service.upsert({ enabledModules: ['send'] });
    process.env.UI_ENABLED_MODULES = 'sessions, send ,emailSettings';

    expect(await service.getEffective()).toEqual({
      enabledModules: ['sessions', 'send', 'emailSettings'],
      envOverride: true,
    });

    // Stored edits still save underneath the override and reappear once it is removed.
    await service.upsert({ enabledModules: ['logs'] });
    expect((await service.getEffective()).enabledModules).toEqual(['sessions', 'send', 'emailSettings']);
    delete process.env.UI_ENABLED_MODULES;
    expect(await service.getEffective()).toEqual({ enabledModules: ['logs'], envOverride: false });
  });

  it('blank or unknown-only env values count as unset', async () => {
    await service.upsert({ enabledModules: ['send'] });

    process.env.UI_ENABLED_MODULES = '   ';
    expect(await service.getEffective()).toEqual({ enabledModules: ['send'], envOverride: false });

    process.env.UI_ENABLED_MODULES = 'bogus,also-bogus';
    expect(await service.getEffective()).toEqual({ enabledModules: ['send'], envOverride: false });
  });

  it('env override drops unknown keys but keeps known ones', async () => {
    process.env.UI_ENABLED_MODULES = 'send,bogus,logs,send';
    expect(await service.getEffective()).toEqual({ enabledModules: ['send', 'logs'], envOverride: true });
  });

  it('exposes every dashboard nav key', () => {
    expect(UI_MODULE_KEYS).toEqual([
      'dashboard',
      'onboarding',
      'sessions',
      'webhooks',
      'templates',
      'users',
      'send',
      'phonebook',
      'autoreply',
      'submission',
      'followUp',
      'rotator',
      'flow',
      'ai',
      'messageHistory',
      'invoices',
      'packages',
      'infrastructure',
      'emailSettings',
      'plugins',
      'logs',
    ]);
  });
});
