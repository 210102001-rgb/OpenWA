import { ApiKey, ApiKeyRole } from './entities/api-key.entity';

/**
 * The authenticated actor behind a request, reduced to what owner-scoped resources need.
 * `ownerId` is the dashboard user id for JWT/user-bound keys; a standalone API key owns
 * resources under its own key id, so two keys never see each other's phonebook. Admins are
 * unscoped (they see every owner's rows), mirroring how templates scope by session and 404
 * on a miss instead of leaking existence.
 */
export interface ActorContext {
  ownerId: string;
  isAdmin: boolean;
  allowedSessions: string[] | null;
}

export function actorFromApiKey(apiKey: ApiKey): ActorContext {
  return {
    ownerId: apiKey.userId ?? apiKey.id,
    isAdmin: apiKey.role === ApiKeyRole.ADMIN,
    allowedSessions: apiKey.allowedSessions ?? null,
  };
}
