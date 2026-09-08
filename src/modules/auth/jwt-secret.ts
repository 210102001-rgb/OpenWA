import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { writeSecretFile } from '../../common/utils/secret-file';

/**
 * Resolve the HMAC secret used to sign dashboard-user JWTs.
 *
 * Precedence: `JWT_SECRET` env > `JWT_SECRET_FILE` (or `data/.jwt-secret`) file > freshly generated
 * and persisted. Persisting is what matters: an ephemeral per-process secret silently invalidates
 * every session on restart and makes multi-replica deployments inconsistent (each node rejects
 * tokens minted by its peers), so a missing env var must degrade to a stable secret, not a random
 * one. The file is written owner-only (0600) like the bootstrap API key file.
 */
export function jwtSecretFilePath(): string {
  return process.env.JWT_SECRET_FILE || join(process.cwd(), 'data', '.jwt-secret');
}

export function resolveJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv) {
    if (fromEnv.length >= 32) return fromEnv;
    // An explicitly-configured-but-too-short secret is a misconfiguration: say so instead of
    // silently substituting a generated one the operator doesn't know about.
    console.warn(
      `[OpenWA] JWT_SECRET is shorter than 32 chars (${fromEnv.length}) — ignoring it; using the persisted/generated secret instead`,
    );
  }

  const file = jwtSecretFilePath();
  if (existsSync(file)) {
    try {
      const fromFile = readFileSync(file, 'utf-8').trim();
      if (fromFile.length >= 32) return fromFile;
    } catch {
      // fall through to generation below; the unreadable file is overwritten
    }
  }

  const generated = randomBytes(64).toString('hex');
  try {
    writeSecretFile(file, generated);
  } catch {
    // A read-only FS still gets a working (ephemeral) secret for this process rather than a crash;
    // the operator just sees sessions reset per restart until JWT_SECRET is configured.
  }
  return generated;
}
