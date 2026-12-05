import { actorFromApiKey } from './actor-context';
import { ApiKey, ApiKeyRole } from './entities/api-key.entity';

function key(overrides: Partial<ApiKey> = {}): ApiKey {
  return {
    id: 'key-1',
    userId: 'user-1',
    role: ApiKeyRole.OPERATOR,
    allowedSessions: null,
    ...overrides,
  } as ApiKey;
}

describe('actorFromApiKey', () => {
  it('uses the bound user id as owner for user-bound keys', () => {
    expect(actorFromApiKey(key())).toEqual({ ownerId: 'user-1', isAdmin: false, allowedSessions: null });
  });

  it('falls back to the key id for standalone keys (two keys never share an owner)', () => {
    expect(actorFromApiKey(key({ userId: null })).ownerId).toBe('key-1');
    expect(actorFromApiKey(key({ userId: undefined })).ownerId).toBe('key-1');
  });

  it('marks ADMIN keys as admin (unscoped)', () => {
    expect(actorFromApiKey(key({ role: ApiKeyRole.ADMIN })).isAdmin).toBe(true);
  });

  it('carries the session allowlist through, defaulting to null', () => {
    expect(actorFromApiKey(key({ allowedSessions: ['s1'] })).allowedSessions).toEqual(['s1']);
    expect(actorFromApiKey(key({ allowedSessions: undefined })).allowedSessions).toBeNull();
  });
});
