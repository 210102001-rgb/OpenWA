import { ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';

/**
 * Minimum accepted password length for NEW credentials (create/update). Read at validation time so
 * operators can tighten the policy via env without a redeploy. Login deliberately does NOT use this
 * constraint: a legacy account with a shorter password must still be able to authenticate (and then
 * change it) instead of being permanently locked out by a policy that postdates its hash.
 */
export function resolveMinPasswordLength(): number {
  const raw = Number(process.env.PASSWORD_MIN_LENGTH);
  if (Number.isInteger(raw) && raw >= 6 && raw <= 128) return raw;
  return 8;
}

/** Small denylist of ubiquitous passwords — cheap, catches the ones length rules alone don't. */
const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  'passw0rd',
  'admin12345',
  'admin123',
  'admin888',
  'qwerty123',
  'qwertyuiop',
  'iloveyou',
  'letmein123',
  'welcome123',
  'abc12345',
  '111111',
  '121212',
  '123123',
  '12345678',
  '123456789',
  '1234567890',
]);

export function isPasswordAllowed(password: unknown): { ok: boolean; reason?: string } {
  if (typeof password !== 'string') return { ok: false, reason: 'password must be a string' };
  const min = resolveMinPasswordLength();
  if (password.length < min) {
    return { ok: false, reason: `password must be at least ${min} characters long` };
  }
  const lowered = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lowered)) {
    return { ok: false, reason: 'password is too common — choose something less predictable' };
  }
  return { ok: true };
}

@ValidatorConstraint({ name: 'passwordPolicy', async: false })
export class PasswordPolicyConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isPasswordAllowed(value).ok;
  }
  defaultMessage(): string {
    return `password must be at least ${resolveMinPasswordLength()} characters long and not a commonly-used password`;
  }
}
