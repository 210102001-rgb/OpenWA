import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserDto, UpdateUserDto } from './user.dto';

// The global ValidationPipe runs class-validator over these DTOs (app-validation.ts), so
// validating the plainToInstance output here mirrors the 400 a bad email earns over HTTP.
async function emailErrors(dto: object): Promise<string[]> {
  const errors = await validate(dto);
  return errors.filter(error => error.property === 'email').flatMap(error => Object.values(error.constraints ?? {}));
}

describe('user email DTO validation', () => {
  const create = (email?: unknown) =>
    plainToInstance(CreateUserDto, { username: 'operator1', password: 'password123', email });
  const update = (email?: unknown) => plainToInstance(UpdateUserDto, { email });

  it('accepts a well-formed email on create and update', async () => {
    await expect(emailErrors(create('operator@example.com'))).resolves.toEqual([]);
    await expect(emailErrors(update('operator@example.com'))).resolves.toEqual([]);
  });

  it('accepts null (clear / leave unset) and omission', async () => {
    await expect(emailErrors(create(null))).resolves.toEqual([]);
    await expect(emailErrors(update(null))).resolves.toEqual([]);
    await expect(emailErrors(create(undefined))).resolves.toEqual([]);
    await expect(emailErrors(update(undefined))).resolves.toEqual([]);
  });

  it('rejects a blank string with a validation error (400), never treats it as unset', async () => {
    expect((await emailErrors(create(''))).length).toBeGreaterThan(0);
    expect((await emailErrors(create('   '))).length).toBeGreaterThan(0);
    expect((await emailErrors(update(''))).length).toBeGreaterThan(0);
    expect((await emailErrors(update('  '))).length).toBeGreaterThan(0);
  });

  it('rejects malformed addresses', async () => {
    expect((await emailErrors(create('not-an-email'))).length).toBeGreaterThan(0);
    expect((await emailErrors(update('missing-at.example.com'))).length).toBeGreaterThan(0);
    expect((await emailErrors(update('two@@example.com'))).length).toBeGreaterThan(0);
  });
});
