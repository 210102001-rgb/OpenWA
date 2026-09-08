import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

/**
 * scrypt password hashing with the cost parameters EMBEDDED in the stored string
 * (`$scrypt$N=..<r=..$p=..$salt$hash`). Embedding is what makes future cost upgrades migratable:
 * verify reads the parameters from the row instead of from code, so raising the defaults later
 * keeps every existing hash verifiable. Legacy `salt:hash` rows (both hex, fixed 64-byte key)
 * keep verifying too, so old databases never break.
 */
export const SCRYPT_KEYLEN = 64;

export function resolveScryptParams(): { N: number; r: number; p: number } {
  const envN = Number(process.env.SCRYPT_N);
  // N must be a power of two per RFC 7914; the range below covers 16 MiB..2 GiB of memory use.
  const N = Number.isInteger(envN) && envN >= 16384 && envN <= 2 ** 21 && (envN & (envN - 1)) === 0 ? envN : 16384;
  return { N, r: 8, p: 1 };
}

export function hashPassword(password: string): string {
  const { N, r, p } = resolveScryptParams();
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, { N, r, p });
  return `$scrypt$N=${N}$r=${r}$p=${p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (storedHash.startsWith('$scrypt$')) {
      // $scrypt$N=<n>$r=<r>$p=<p>$<salthex>$<hashhex>
      const parts = storedHash.split('$');
      const nPart = parts.find(s => s.startsWith('N='));
      const rPart = parts.find(s => s.startsWith('r='));
      const pPart = parts.find(s => s.startsWith('p='));
      const tail = parts.slice(-2); // [saltHex, hashHex]
      if (!nPart || !rPart || !pPart || tail.length !== 2 || tail.some(s => s.length === 0)) return false;
      const salt = Buffer.from(tail[0], 'hex');
      const expected = Buffer.from(tail[1], 'hex');
      if (expected.length !== SCRYPT_KEYLEN) return false;
      const computed = scryptSync(password, salt, expected.length, {
        N: Number(nPart.slice(2)),
        r: Number(rPart.slice(2)),
        p: Number(pPart.slice(2)),
      });
      return timingSafeEqual(computed, expected);
    }
    // Legacy `salt:hash` (both hex) — pre-parameterised rows.
    const [salt, hash] = storedHash.split(':');
    if (!salt || !hash) return false;
    const computedHash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
    const expected = Buffer.from(hash, 'hex');
    // Length guard BEFORE timingSafeEqual: unequal lengths make it throw, which would turn a
    // malformed row into a 500 instead of a plain "invalid credentials".
    if (expected.length !== SCRYPT_KEYLEN) return false;
    return timingSafeEqual(expected, Buffer.from(computedHash, 'hex'));
  } catch {
    // Malformed params / bad hex must fail the check, not crash login.
    return false;
  }
}
