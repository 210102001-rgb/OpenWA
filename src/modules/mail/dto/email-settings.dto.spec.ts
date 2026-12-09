import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TestEmailDto, UpdateEmailSettingsDto } from './email-settings.dto';

async function errorsFor(dto: object, property: string): Promise<string[]> {
  const errors = await validate(dto);
  return errors.filter(error => error.property === property).flatMap(error => Object.values(error.constraints ?? {}));
}

const update = (body: Record<string, unknown>) => plainToInstance(UpdateEmailSettingsDto, body);

describe('UpdateEmailSettingsDto validation', () => {
  it('accepts a full valid payload and an empty partial', async () => {
    const full = update({
      enabled: true,
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      username: 'alerts@example.com',
      password: 'secret',
      fromName: 'OpenWA',
      fromAddress: 'alerts@example.com',
      alertCooldownMinutes: 30,
    });
    await expect(validate(full)).resolves.toEqual([]);
    await expect(validate(update({}))).resolves.toEqual([]);
  });

  it('rejects out-of-range ports', async () => {
    expect((await errorsFor(update({ port: 0 }), 'port')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ port: 65536 }), 'port')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ port: 58.5 }), 'port')).length).toBeGreaterThan(0);
    await expect(errorsFor(update({ port: 1 }), 'port')).resolves.toEqual([]);
    await expect(errorsFor(update({ port: 65535 }), 'port')).resolves.toEqual([]);
  });

  it('rejects a malformed fromAddress but accepts null (clear)', async () => {
    expect((await errorsFor(update({ fromAddress: 'not-an-email' }), 'fromAddress')).length).toBeGreaterThan(0);
    await expect(errorsFor(update({ fromAddress: null }), 'fromAddress')).resolves.toEqual([]);
    await expect(errorsFor(update({ fromAddress: 'ok@example.com' }), 'fromAddress')).resolves.toEqual([]);
  });

  it('rejects blank strings (400) on host, password, and friends; null clears', async () => {
    expect((await errorsFor(update({ password: '' }), 'password')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ password: '   ' }), 'password')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ host: '' }), 'host')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ username: ' ' }), 'username')).length).toBeGreaterThan(0);
    await expect(errorsFor(update({ password: null }), 'password')).resolves.toEqual([]);
    await expect(errorsFor(update({ host: null }), 'host')).resolves.toEqual([]);
  });

  it('bounds alertCooldownMinutes to 0-1440', async () => {
    expect((await errorsFor(update({ alertCooldownMinutes: -1 }), 'alertCooldownMinutes')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ alertCooldownMinutes: 1441 }), 'alertCooldownMinutes')).length).toBeGreaterThan(0);
    await expect(errorsFor(update({ alertCooldownMinutes: 0 }), 'alertCooldownMinutes')).resolves.toEqual([]);
    await expect(errorsFor(update({ alertCooldownMinutes: 1440 }), 'alertCooldownMinutes')).resolves.toEqual([]);
  });

  it('accepts an HTTPS logoUrl and null (clear), rejects http, junk, and blanks', async () => {
    await expect(
      errorsFor(update({ logoUrl: 'https://cdn.example.com/goffi-beacon-logo.png' }), 'logoUrl'),
    ).resolves.toEqual([]);
    await expect(errorsFor(update({ logoUrl: null }), 'logoUrl')).resolves.toEqual([]);
    expect((await errorsFor(update({ logoUrl: 'http://cdn.example.com/logo.png' }), 'logoUrl')).length).toBeGreaterThan(
      0,
    );
    expect((await errorsFor(update({ logoUrl: 'cdn.example.com/logo.png' }), 'logoUrl')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ logoUrl: 'not a url' }), 'logoUrl')).length).toBeGreaterThan(0);
    expect((await errorsFor(update({ logoUrl: '   ' }), 'logoUrl')).length).toBeGreaterThan(0);
    expect(
      (await errorsFor(update({ logoUrl: `https://example.com/${'a'.repeat(1024)}` }), 'logoUrl')).length,
    ).toBeGreaterThan(0);
  });

  it('rejects ambiguous boolean spellings instead of coercing them', async () => {
    expect((await errorsFor(update({ enabled: 'yes' }), 'enabled')).length).toBeGreaterThan(0);
    await expect(errorsFor(update({ enabled: 'true' }), 'enabled')).resolves.toEqual([]);
  });
});

describe('TestEmailDto validation', () => {
  it('requires a well-formed recipient', async () => {
    await expect(validate(plainToInstance(TestEmailDto, { to: 'admin@example.com' }))).resolves.toEqual([]);
    expect((await errorsFor(plainToInstance(TestEmailDto, { to: 'nope' }), 'to')).length).toBeGreaterThan(0);
    expect((await errorsFor(plainToInstance(TestEmailDto, { to: '' }), 'to')).length).toBeGreaterThan(0);
    expect((await errorsFor(plainToInstance(TestEmailDto, {}), 'to')).length).toBeGreaterThan(0);
  });
});
