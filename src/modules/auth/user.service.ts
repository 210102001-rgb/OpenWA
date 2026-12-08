import {
  Injectable,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ThrottlerException } from '@nestjs/throttler';
import { Repository } from 'typeorm';
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'crypto';
import { join } from 'path';
import { User } from './entities/user.entity';
import { CreateUserDto, UpdateUserDto, LoginDto, ChangeOwnPasswordDto } from './dto/user.dto';
import { ApiKeyRole } from './entities/api-key.entity';
import { AuthService } from './auth.service';
import { resolveJwtSecret } from './jwt-secret';
import { hashPassword, verifyPassword } from './password-hash';
import { writeSecretFile } from '../../common/utils/secret-file';
import { ipMatches } from '../../common/utils/ip';
import { createLogger } from '../../common/services/logger.service';

/** Where the auto-generated first-admin password is parked when no env password was provided. */
export function adminPasswordFilePath(): string {
  return process.env.ADMIN_PASSWORD_FILE || join(process.cwd(), 'data', '.admin-password');
}

@Injectable()
export class UserService implements OnModuleInit {
  private readonly logger = createLogger('UserService');
  private readonly jwtSecret: string;
  /** Access-token lifetime in seconds — JWT_TTL_HOURS env, clamped to 1h..30d, default 7 days. */
  private readonly jwtTtlSeconds: number;
  /** Per-username failed-login backoff: Map<username, { count, resetAtMs }>. In-memory per process. */
  private readonly loginFailures = new Map<string, { count: number; resetAtMs: number }>();
  private static readonly LOGIN_BACKOFF_LIMIT = 10;
  private static readonly LOGIN_BACKOFF_WINDOW_MS = 5 * 60 * 1000;
  private static readonly LOGIN_BACKOFF_MAX_ENTRIES = 5000;

  constructor(
    @InjectRepository(User, 'main')
    private readonly userRepository: Repository<User>,
    private readonly authService: AuthService,
  ) {
    // Stable HMAC secret: JWT_SECRET env > persisted data/.jwt-secret > generated once and saved.
    // Never purely ephemeral — a per-process secret would invalidate every session on restart.
    this.jwtSecret = resolveJwtSecret();

    const hours = Number(process.env.JWT_TTL_HOURS);
    this.jwtTtlSeconds =
      Number.isFinite(hours) && hours >= 1 && hours <= 24 * 30 ? Math.floor(hours) * 3600 : 86400 * 7;
  }

  async onModuleInit(): Promise<void> {
    // Seed default admin user if none exists
    const count = await this.userRepository.count();
    if (count === 0) {
      const defaultUsername = process.env.DEFAULT_ADMIN_USERNAME || 'admin';

      const { password, passwordSource } = this.resolveInitialAdminPassword();

      await this.createUser({
        username: defaultUsername,
        password,
        displayName: 'Default Admin',
        role: ApiKeyRole.ADMIN,
      });

      // The banner must never quote the actual password: logs are routinely shipped to aggregators
      // where anyone with read access could otherwise log in as admin. Env-sourced passwords are not
      // echoed either; generated ones live in the owner-only file whose path is printed instead.
      this.logger.log('');
      this.logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      this.logger.log('  👤 Default admin user seeded (username/password dashboard login):');
      this.logger.log(`     Username: ${defaultUsername}`);
      if (passwordSource === 'env') {
        this.logger.log('     Password: (set via DEFAULT_ADMIN_PASSWORD — value intentionally not echoed)');
      } else {
        this.logger.log(`     Password: written once to ${adminPasswordFilePath()}`);
        this.logger.log('               (owner-only file — delete it after storing the credential safely)');
      }
      this.logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      this.logger.log('');
    }
  }

  /**
   * Initial admin credential: DEFAULT_ADMIN_PASSWORD when provided, else a cryptographically random
   * one persisted to an owner-only file. The old fixed 'admin12345' fallback is gone — every deploy
   * shipped the same well-known admin password, and the banner quoted it in full.
   */
  private resolveInitialAdminPassword(): { password: string; passwordSource: 'env' | 'generated' } {
    const fromEnv = process.env.DEFAULT_ADMIN_PASSWORD;
    if (fromEnv && fromEnv.length >= 6) {
      return { password: fromEnv, passwordSource: 'env' };
    }

    const generated = randomBytes(18).toString('base64url');
    try {
      writeSecretFile(adminPasswordFilePath(), generated);
    } catch {
      // Read-only FS: still seed with the random value, but the operator then needs DEFAULT_ADMIN_PASSWORD
      // to ever learn it. Say so loudly rather than seeding an unknowable account silently.
      this.logger.warn(
        `Could not write ${adminPasswordFilePath()} — set DEFAULT_ADMIN_PASSWORD and re-seed, or provide a writable data dir`,
      );
    }
    return { password: generated, passwordSource: 'generated' };
  }

  // Password hashing via scrypt
  /**
   * Thin delegates to the pure password-hash module so tests can spy on the service methods while
   * the crypto logic itself stays importable without casts. See password-hash.ts for the formats.
   */
  private hashPassword(password: string): string {
    return hashPassword(password);
  }

  private verifyPassword(password: string, storedHash: string): boolean {
    return verifyPassword(password, storedHash);
  }

  // Pure JWT implementation using node crypto
  private base64Url(str: string | Buffer): string {
    const base64 = typeof str === 'string' ? Buffer.from(str).toString('base64') : str.toString('base64');
    return base64.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }

  private base64UrlDecode(str: string): string {
    let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    return Buffer.from(base64, 'base64').toString();
  }

  private signJwt(
    payload: { sub: string; username: string; role: ApiKeyRole; allowedSessions: string[] | null },
    expirySeconds = this.jwtTtlSeconds,
  ): string {
    const header = { alg: 'HS256', typ: 'JWT' };
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + expirySeconds;
    const fullPayload = { ...payload, iat, exp };

    const encodedHeader = this.base64Url(JSON.stringify(header));
    const encodedPayload = this.base64Url(JSON.stringify(fullPayload));

    const signatureInput = `${encodedHeader}.${encodedPayload}`;
    const signature = createHmac('sha256', this.jwtSecret).update(signatureInput).digest();
    const encodedSignature = this.base64Url(signature);

    return `${signatureInput}.${encodedSignature}`;
  }

  verifyJwt(token: string): {
    sub: string;
    username: string;
    role: ApiKeyRole;
    allowedSessions: string[] | null;
    iat: number;
    exp: number;
  } {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Invalid token format');
    }

    const [encodedHeader, encodedPayload, signature] = parts;
    const signatureInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSignature = createHmac('sha256', this.jwtSecret).update(signatureInput).digest();
    // Raw bytes (base64url → binary), NOT a UTF-8 re-encoding — an HMAC digest is arbitrary binary.
    const providedSignature = Buffer.from(signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    // Constant-time compare: a plain string !== leaks byte-position timing on the HMAC. The secret
    // makes forgery impractical anyway, but the check is free and removes the oracle entirely.
    if (
      providedSignature.length !== expectedSignature.length ||
      !timingSafeEqual(providedSignature, expectedSignature)
    ) {
      throw new UnauthorizedException('Invalid token signature');
    }

    const payload = JSON.parse(this.base64UrlDecode(encodedPayload)) as {
      sub: string;
      username: string;
      role: ApiKeyRole;
      allowedSessions: string[] | null;
      iat: number;
      exp: number;
    };
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Token has expired');
    }

    return payload;
  }

  /**
   * Create a user and auto-generate its bound API key (role + allowedSessions mirror the user).
   * The raw key is returned ONCE so the operator can hand it to the customer; only its hash is stored.
   */
  /** Normalize a notification email for storage/comparison: trimmed + lowercased, null when unset. */
  private normalizeEmail(email: string | null | undefined): string | null {
    if (email === undefined || email === null) return null;
    const normalized = email.trim().toLowerCase();
    return normalized === '' ? null : normalized;
  }

  /**
   * Email uniqueness is case-insensitive: addresses are stored lowercased, so a plain
   * equality lookup on the normalized value is the case-insensitive check. The unique
   * index (IDX_users_email) is the race backstop; this pre-check produces the clear 409.
   */
  private async assertEmailAvailable(email: string | null, excludeUserId?: string): Promise<void> {
    if (!email) return;
    const existing = await this.userRepository.findOne({ where: { email } });
    if (existing && existing.id !== excludeUserId) {
      throw new ConflictException(`Email '${email}' is already used by another user`);
    }
  }

  async createUser(dto: CreateUserDto): Promise<{ user: User; apiKey: string }> {
    const existing = await this.userRepository.findOne({
      where: { username: dto.username.toLowerCase() },
    });
    if (existing) {
      throw new ConflictException(`User with username '${dto.username}' already exists`);
    }

    const email = this.normalizeEmail(dto.email);
    await this.assertEmailAvailable(email);

    const user = this.userRepository.create({
      username: dto.username.toLowerCase(),
      passwordHash: this.hashPassword(dto.password),
      displayName: dto.displayName || null,
      email,
      role: dto.role || ApiKeyRole.OPERATOR,
      allowedSessions: dto.allowedSessions || null,
      allowedIps: dto.allowedIps || null,
      // Stamp from the APP clock, not the DB default: validateUserToken compares token iat (app
      // clock) against this value, so a DB clock even ~1s ahead of the app would reject every
      // freshly-issued token at birth.
      credentialsUpdatedAt: new Date(),
    });

    const saved = await this.userRepository.save(user);
    const { rawKey } = await this.authService.createUserApiKey(saved.id, {
      name: `user:${saved.username}`,
      role: saved.role,
      allowedSessions: saved.allowedSessions,
      allowedIps: saved.allowedIps,
    });

    return { user: saved, apiKey: rawKey };
  }

  async login(dto: LoginDto): Promise<{ accessToken: string; user: User }> {
    const username = dto.username.toLowerCase();

    // Per-username backoff complements the per-IP throttle: a distributed attack (many IPs, one
    // target account) defeats IP throttling but still trips this counter. Deliberately keyed on the
    // SUBMITTED name — including names that don't exist, so probing account names is throttled too.
    this.pruneLoginFailures();
    const failures = this.loginFailures.get(username);
    if (failures && failures.count >= UserService.LOGIN_BACKOFF_LIMIT && Date.now() < failures.resetAtMs) {
      throw new ThrottlerException('Too many failed login attempts for this account — try again later');
    }

    const user = await this.userRepository.findOne({
      where: { username },
    });

    if (!user || !user.isActive) {
      // Burn the same scrypt cost a real hash check would so response latency doesn't reveal
      // whether the username exists (user enumeration via timing).
      scryptSync(dto.password, 'openwa-enum-guard', 64);
      this.noteLoginFailure(username);
      throw new UnauthorizedException('Invalid username or password');
    }

    if (!this.verifyPassword(dto.password, user.passwordHash)) {
      this.noteLoginFailure(username);
      throw new UnauthorizedException('Invalid username or password');
    }

    this.loginFailures.delete(username);
    return { accessToken: this.issueAccessToken(user), user };
  }

  private noteLoginFailure(username: string): void {
    const now = Date.now();
    const entry = this.loginFailures.get(username);
    if (entry && now < entry.resetAtMs) {
      entry.count += 1;
    } else {
      this.loginFailures.set(username, { count: 1, resetAtMs: now + UserService.LOGIN_BACKOFF_WINDOW_MS });
    }
  }

  /** Drop expired counters and cap memory so an attacker flooding unique usernames can't grow the map. */
  private pruneLoginFailures(): void {
    const now = Date.now();
    for (const [key, entry] of this.loginFailures) {
      if (now >= entry.resetAtMs) this.loginFailures.delete(key);
    }
    while (this.loginFailures.size > UserService.LOGIN_BACKOFF_MAX_ENTRIES) {
      // Map preserves insertion order — evict the oldest counter first.
      const oldest = this.loginFailures.keys().next();
      if (oldest.done) break;
      this.loginFailures.delete(oldest.value);
    }
  }

  /** Sign a JWT for an already-resolved user. Exposed so the controller can re-sign after auditing. */
  issueAccessToken(user: User): string {
    const payload = {
      sub: user.id,
      username: user.username,
      role: user.role,
      allowedSessions: user.allowedSessions,
    };
    return this.signJwt(payload);
  }

  async validateUserToken(token: string, sessionId?: string, clientIp?: string): Promise<User> {
    const payload = this.verifyJwt(token);
    const user = await this.userRepository.findOne({ where: { id: payload.sub } });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User is inactive or no longer exists');
    }

    // A password change bumps credentialsUpdatedAt; any JWT minted before that instant is stale and
    // must be re-minted by logging in again — otherwise a stolen token survives the credential reset.
    // 1s slack absorbs iat/DB timestamp rounding across drivers.
    const issuedAtMs = payload.iat * 1000;
    if (user.credentialsUpdatedAt && issuedAtMs < user.credentialsUpdatedAt.getTime() - 1000) {
      throw new UnauthorizedException('Token revoked — credentials changed, please log in again');
    }

    // Optional per-user IP whitelist (mirrors ApiKey.allowedIps). Fail closed when configured but
    // the client IP could not be determined, exactly like validateApiKey does.
    if (user.allowedIps && user.allowedIps.length > 0) {
      if (!clientIp || !user.allowedIps.some(entry => ipMatches(clientIp, entry))) {
        throw new UnauthorizedException('Client IP is not allowed for this user');
      }
    }

    // Check session restriction
    if (user.allowedSessions && user.allowedSessions.length > 0 && sessionId) {
      if (!user.allowedSessions.includes(sessionId)) {
        throw new UnauthorizedException('User is not authorized for this session');
      }
    }

    return user;
  }

  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException(`User with id '${id}' not found`);
    }
    return user;
  }

  async update(id: string, dto: UpdateUserDto, actorUserId?: string | null): Promise<User> {
    const user = await this.findOne(id);

    const before = {
      username: user.username,
      role: user.role,
      allowedSessions: user.allowedSessions ? [...user.allowedSessions] : null,
      allowedIps: user.allowedIps ? [...user.allowedIps] : null,
      isActive: user.isActive,
    };

    // Self-lockout fence: the operator holding the only browser session must not be able to lock
    // themselves out of user management with one click (deactivate self, demote self, rename into
    // an existing account is still handled by the uniqueness check above).
    const isSelf = actorUserId !== undefined && actorUserId !== null && actorUserId === id;
    if (isSelf) {
      if (dto.isActive === false) {
        throw new BadRequestException('You cannot deactivate your own account');
      }
      if (dto.role && dto.role !== ApiKeyRole.ADMIN && before.role === ApiKeyRole.ADMIN) {
        throw new BadRequestException('You cannot demote your own admin role — ask another admin to do it');
      }
    }

    if (dto.username) {
      const existing = await this.userRepository.findOne({
        where: { username: dto.username.toLowerCase() },
      });
      if (existing && existing.id !== id) {
        throw new ConflictException(`Username '${dto.username}' is already taken`);
      }
      user.username = dto.username.toLowerCase();
    }

    if (dto.password) {
      user.passwordHash = this.hashPassword(dto.password);
      // Invalidate every JWT minted before this change (checked in validateUserToken via iat).
      user.credentialsUpdatedAt = new Date();
    }

    if (dto.displayName !== undefined) user.displayName = dto.displayName;
    if (dto.email !== undefined) {
      // null clears the address; a string is normalized before the uniqueness check so
      // re-saving one's own email (any casing) is not a conflict with oneself.
      const email = this.normalizeEmail(dto.email);
      await this.assertEmailAvailable(email, id);
      user.email = email;
    }
    if (dto.role) user.role = dto.role;
    if (dto.allowedSessions !== undefined) user.allowedSessions = dto.allowedSessions;
    if (dto.allowedIps !== undefined) user.allowedIps = dto.allowedIps;
    if (dto.isActive !== undefined) user.isActive = dto.isActive;

    // Last-usable-admin invariant for USER lifecycle (the bound API-key sync below deliberately
    // skips it): deactivating, demoting, or deleting the final active admin would lock every
    // operator out of /auth/users with no recovery path short of editing the DB by hand.
    await this.assertNotLastUsableAdmin(user, before, isSelf);

    const saved = await this.userRepository.save(user);

    // Keep the user's bound API key(s) in lockstep so a scope/role/deactivation change is enforced
    // on the key immediately (the dashboard hides API-key management, so the key would otherwise
    // silently keep its old, possibly wider scope).
    const roleChanged = dto.role !== undefined && dto.role !== before.role;
    const allowedChanged =
      dto.allowedSessions !== undefined &&
      JSON.stringify(dto.allowedSessions ? [...dto.allowedSessions].sort() : null) !==
        JSON.stringify(before.allowedSessions?.sort() ?? null);
    const ipsChanged =
      dto.allowedIps !== undefined &&
      JSON.stringify(dto.allowedIps ? [...dto.allowedIps].sort() : null) !==
        JSON.stringify(before.allowedIps?.sort() ?? null);
    const activeChanged = dto.isActive !== undefined && dto.isActive !== before.isActive;
    if (roleChanged || allowedChanged || ipsChanged || activeChanged) {
      await this.authService.syncUserApiKeyScope(id, {
        ...(roleChanged ? { role: saved.role } : {}),
        ...(allowedChanged ? { allowedSessions: saved.allowedSessions } : {}),
        ...(ipsChanged ? { allowedIps: saved.allowedIps } : {}),
        ...(activeChanged ? { isActive: saved.isActive } : {}),
      });
    }

    // Keep the `user:<username>` key naming in lockstep so listings/audit trails don't reference a
    // name that no longer exists. Only conventionally-named keys are touched (see renameUserApiKeys).
    const usernameChanged = saved.username !== before.username;
    if (usernameChanged) {
      await this.authService.renameUserApiKeys(id, `user:${before.username}`, `user:${saved.username}`);
    }

    return saved;
  }

  /**
   * Reject a change that would leave zero active ADMIN users behind. `target` carries the already-
   * applied fields; `before` preserves the original row state. Runs BEFORE save(), so the DB count
   * still includes the target row as an active admin.
   */
  private async assertNotLastUsableAdmin(
    target: User,
    before: { role: ApiKeyRole; isActive: boolean },
    isSelf: boolean,
  ): Promise<void> {
    if (isSelf) return; // self-demotion/deactivation is already rejected outright in update()

    const wasUsableAdmin = before.role === ApiKeyRole.ADMIN && before.isActive;
    const stillUsableAdmin = target.role === ApiKeyRole.ADMIN && target.isActive;
    if (!wasUsableAdmin || stillUsableAdmin) return;

    const remaining = await this.userRepository.count({
      where: { role: ApiKeyRole.ADMIN, isActive: true },
    });
    if (remaining <= 1) {
      throw new BadRequestException('Cannot remove or disable the last active admin user');
    }
  }

  async delete(id: string, actorUserId?: string | null): Promise<void> {
    const user = await this.findOne(id);

    if (actorUserId !== undefined && actorUserId !== null && actorUserId === id) {
      throw new BadRequestException('You cannot delete your own account');
    }
    if (user.role === ApiKeyRole.ADMIN && user.isActive) {
      const remaining = await this.userRepository.count({ where: [{ role: ApiKeyRole.ADMIN, isActive: true }] });
      if (remaining <= 1) {
        throw new BadRequestException('Cannot delete the last active admin user');
      }
    }

    // Remove the user's bound API key(s) first so the credential stops working the moment the
    // account is gone (live WebSockets authenticated with it are evicted).
    await this.authService.deleteUserApiKeys(user.id);
    await this.userRepository.remove(user);
  }

  /**
   * Self-service password change: requires the CURRENT password as proof of identity (unlike the
   * admin PUT /auth/users/:id reset, which is gated by role instead). Bumps credentialsUpdatedAt so
   * every previously-issued JWT dies instantly — including the caller's own, which is why a fresh
   * token is returned for the current session.
   */
  async changeOwnPassword(userId: string, dto: ChangeOwnPasswordDto): Promise<string> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account not found or inactive');
    }
    if (!this.verifyPassword(dto.currentPassword, user.passwordHash)) {
      // Same message for wrong-current and wrong-new policy issues? No — new-password policy errors
      // come from DTO validation; here only the current password can fail.
      throw new UnauthorizedException('Current password is incorrect');
    }

    user.passwordHash = this.hashPassword(dto.newPassword);
    user.credentialsUpdatedAt = new Date();
    const saved = await this.userRepository.save(user);
    return this.issueAccessToken(saved);
  }

  /**
   * "Log out everywhere": bumping credentialsUpdatedAt invalidates every JWT minted before now
   * (validateUserToken rejects iat < credentialsUpdatedAt). The bound API key keeps working by
   * design — revoking it is a separate, explicit action.
   */
  async revokeAllTokens(userId: string): Promise<void> {
    const result = await this.userRepository.update({ id: userId }, { credentialsUpdatedAt: new Date() });
    if (!result.affected) {
      throw new NotFoundException(`User ${userId} not found`);
    }
  }
}
