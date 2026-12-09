import { BadRequestException } from '@nestjs/common';
import { EmailSettingsService } from './email-settings.service';
import { EmailSettings } from './entities/email-settings.entity';
import { EmailSettingsResponseDto } from './dto/email-settings.dto';

const ENV_KEYS = [
  'EMAIL_ENABLED',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM_NAME',
  'SMTP_FROM_ADDRESS',
  'EMAIL_LOGO_URL',
];

describe('EmailSettingsService', () => {
  let stored: EmailSettings | null;
  let service: EmailSettingsService;
  const savedEnv: Record<string, string | undefined> = {};

  const repository = {
    findOne: jest.fn(() => Promise.resolve(stored)),
    create: jest.fn((row: Partial<EmailSettings>) => row as EmailSettings),
    save: jest.fn((row: EmailSettings) => {
      stored = { ...row, createdAt: new Date(), updatedAt: new Date() };
      return Promise.resolve(stored);
    }),
  };

  beforeAll(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => {
    stored = null;
    jest.clearAllMocks();
    repository.findOne.mockImplementation(() => Promise.resolve(stored));
    repository.create.mockImplementation((row: Partial<EmailSettings>) => row as EmailSettings);
    repository.save.mockImplementation((row: EmailSettings) => {
      stored = { ...row, createdAt: new Date(), updatedAt: new Date() };
      return Promise.resolve(stored);
    });
    for (const key of ENV_KEYS) delete process.env[key];
    service = new EmailSettingsService(repository as never);
  });

  it('returns disabled defaults before the first save', async () => {
    const effective = await service.getEffective();
    expect(effective).toMatchObject({
      enabled: false,
      host: null,
      port: 587,
      secure: false,
      username: null,
      password: null,
      fromName: null,
      fromAddress: null,
      alertCooldownMinutes: 15,
      envOverrides: [],
    });
  });

  it('partial upsert keeps untouched fields and trims strings', async () => {
    await service.upsert({ host: '  smtp.example.com ', port: 465, secure: true, enabled: true });
    const effective = await service.upsert({ fromName: ' OpenWA ' });

    expect(effective.host).toBe('smtp.example.com');
    expect(effective.port).toBe(465);
    expect(effective.secure).toBe(true);
    expect(effective.enabled).toBe(true);
    expect(effective.fromName).toBe('OpenWA');
  });

  it('password is write-only: omit keeps, null clears, view exposes only set + last4', async () => {
    await service.upsert({ password: 'super-secret-42' });
    let view = EmailSettingsResponseDto.fromEffective(await service.getEffective());
    expect(view.passwordSet).toBe(true);
    expect(view.passwordLast4).toBe('t-42');
    expect(JSON.stringify(view)).not.toContain('super-secret-42');
    expect(view).not.toHaveProperty('password');

    // Omit: unchanged.
    await service.upsert({ fromName: 'OpenWA' });
    view = EmailSettingsResponseDto.fromEffective(await service.getEffective());
    expect(view.passwordSet).toBe(true);
    expect(view.passwordLast4).toBe('t-42');

    // Null: cleared.
    await service.upsert({ password: null });
    view = EmailSettingsResponseDto.fromEffective(await service.getEffective());
    expect(view.passwordSet).toBe(false);
    expect(view.passwordLast4).toBeNull();
  });

  it('logoUrl defaults to null, upserts trimmed, clears with null, and EMAIL_LOGO_URL overrides', async () => {
    expect((await service.getEffective()).logoUrl).toBeNull();

    const saved = await service.upsert({ logoUrl: '  https://cdn.example.com/beacon.png ' });
    expect(saved.logoUrl).toBe('https://cdn.example.com/beacon.png');

    // Omit: unchanged. Null: cleared.
    expect((await service.upsert({ fromName: 'OpenWA' })).logoUrl).toBe('https://cdn.example.com/beacon.png');
    expect((await service.upsert({ logoUrl: null })).logoUrl).toBeNull();

    process.env.EMAIL_LOGO_URL = 'https://env.example.com/beacon.png';
    const overridden = await service.getEffective();
    expect(overridden.logoUrl).toBe('https://env.example.com/beacon.png');
    expect(overridden.envOverrides).toContain('logoUrl');
  });

  it('refuses to enable without a host (stored or env)', async () => {
    await expect(service.upsert({ enabled: true })).rejects.toThrow(BadRequestException);
    await expect(service.upsert({ enabled: true })).rejects.toThrow(/host is required/);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('enables when the host comes from the environment', async () => {
    process.env.SMTP_HOST = 'env-smtp.example.com';
    const effective = await service.upsert({ enabled: true });
    expect(effective.host).toBe('env-smtp.example.com');
    expect(effective.envOverrides).toContain('host');
  });

  it('env overrides win over stored values and are marked', async () => {
    await service.upsert({
      enabled: true,
      host: 'db-smtp.example.com',
      port: 587,
      username: 'db-user',
      password: 'db-pass-1234',
      fromAddress: 'db@example.com',
    });

    process.env.SMTP_HOST = 'env-smtp.example.com';
    process.env.SMTP_PORT = '2525';
    process.env.SMTP_PASS = 'env-pass-9876';
    process.env.EMAIL_ENABLED = 'false';

    const effective = await service.getEffective();
    expect(effective.host).toBe('env-smtp.example.com');
    expect(effective.port).toBe(2525);
    expect(effective.password).toBe('env-pass-9876');
    expect(effective.enabled).toBe(false);
    expect(effective.username).toBe('db-user'); // not overridden
    expect(effective.envOverrides).toEqual(expect.arrayContaining(['host', 'port', 'password', 'enabled']));
    expect(effective.envOverrides).not.toContain('username');

    const view = EmailSettingsResponseDto.fromEffective(effective);
    expect(view.passwordLast4).toBe('9876');
    expect(JSON.stringify(view)).not.toContain('env-pass-9876');
  });

  it('blank or unparseable env values count as unset', async () => {
    await service.upsert({ host: 'db-smtp.example.com', port: 587, enabled: true });
    process.env.SMTP_HOST = '   ';
    process.env.SMTP_PORT = 'not-a-port';
    process.env.SMTP_SECURE = 'yes';

    const effective = await service.getEffective();
    expect(effective.host).toBe('db-smtp.example.com');
    expect(effective.port).toBe(587);
    expect(effective.secure).toBe(false);
    expect(effective.envOverrides).toEqual([]);
  });

  it('stored values survive under an env override and reappear when it is removed', async () => {
    await service.upsert({ host: 'db-smtp.example.com', enabled: true });
    process.env.SMTP_HOST = 'env-smtp.example.com';
    await service.upsert({ host: 'new-db-smtp.example.com' });
    expect((await service.getEffective()).host).toBe('env-smtp.example.com');

    delete process.env.SMTP_HOST;
    expect((await service.getEffective()).host).toBe('new-db-smtp.example.com');
  });
});
