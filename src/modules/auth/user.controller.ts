import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Req,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { UserService } from './user.service';
import { AuthService } from './auth.service';
import {
  CreateUserDto,
  UpdateUserDto,
  UserResponseDto,
  LoginDto,
  LoginResponseDto,
  UserApiKeyResponseDto,
  RotatedUserApiKeyDto,
  ChangeOwnPasswordDto,
  SessionTokenResponseDto,
} from './dto/user.dto';
import { RequireRole, Public, RequireUnscopedKey } from './decorators/auth.decorators';
import { ApiKeyRole } from './entities/api-key.entity';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';

@ApiTags('users')
@Controller('auth')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
  ) {}

  private auditContext(req: Request): { ipAddress?: string; method?: string; path?: string } {
    return {
      ipAddress: (req as Request & { clientIp?: string }).clientIp ?? undefined,
      method: req.method,
      path: req.path,
    };
  }

  /** The dashboard user behind this request, when the caller authenticated with a JWT (null for raw API keys). */
  private currentUserId(req: Request): string | null {
    const actor = (req as Request & { apiKey?: { userId?: string | null } }).apiKey;
    return actor?.userId ?? null;
  }

  /** Self-service endpoints only make sense for a human/JWT identity — standalone API keys have none. */
  private requireUserContext(req: Request): string {
    const userId = this.currentUserId(req);
    if (!userId) {
      throw new ForbiddenException('This endpoint requires a user session (login), not a raw API key');
    }
    return userId;
  }

  @Get('me')
  @ApiOperation({
    summary: 'Get the authenticated user profile (JWT sessions only)',
    description:
      'Returns the dashboard user behind the current JWT. Raw API keys have no user profile and are ' +
      'refused with 403; log in via `POST /auth/login` first.',
  })
  @ApiResponse({ status: 200, description: 'The authenticated user.', type: UserResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'The caller authenticated with a raw API key; this endpoint requires a user session (login).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'The user behind this token no longer exists.', type: ApiErrorResponseDto })
  async getMe(@Req() req: Request): Promise<UserResponseDto> {
    const u = await this.userService.findOne(this.requireUserContext(req));
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName || undefined,
      email: u.email ?? null,
      role: u.role,
      allowedSessions: u.allowedSessions || undefined,
      allowedIps: u.allowedIps || undefined,
      isActive: u.isActive,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  @Post('me/password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ short: { ttl: 60000, limit: 5 }, long: { ttl: 3600000, limit: 20 } })
  @ApiOperation({
    summary: 'Change your own password (JWT sessions only)',
    description:
      'Changes the caller’s own password after proving identity with the current password. The new ' +
      'password must satisfy the password policy. Every JWT issued before the change is revoked ' +
      'immediately, so the response carries a fresh `accessToken` for the current session. Rate-limited ' +
      'per IP. Raw API keys are refused with 403.',
  })
  @ApiResponse({
    status: 200,
    description: 'Password changed; use the returned fresh token.',
    type: SessionTokenResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, e.g. the new password does not satisfy the password policy.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing/invalid credential, the account is inactive, or the current password is incorrect.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'The caller authenticated with a raw API key; this endpoint requires a user session (login).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many password-change attempts from this IP; try again later.',
    type: ApiErrorResponseDto,
  })
  @ApiBody({
    type: ChangeOwnPasswordDto,
    examples: {
      example: {
        summary: 'Change password',
        value: { currentPassword: 'old-password', newPassword: 'new-secure-password' },
      },
    },
  })
  async changeOwnPassword(@Body() dto: ChangeOwnPasswordDto, @Req() req: Request): Promise<SessionTokenResponseDto> {
    const userId = this.requireUserContext(req);
    const accessToken = await this.userService.changeOwnPassword(userId, dto);
    await this.auditService.logInfo(AuditAction.USER_CREDENTIALS_CHANGED, {
      ...this.auditContext(req),
      metadata: { targetUserId: userId, action: 'self_password_changed' },
    });
    return { accessToken };
  }

  @Post('me/logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ short: { ttl: 60000, limit: 5 }, long: { ttl: 3600000, limit: 20 } })
  @ApiOperation({
    summary: 'Log out everywhere (revoke all your JWTs)',
    description:
      'Revokes every JWT issued to the caller’s account before now, including the token used for this ' +
      'request — log in again afterwards. The user’s bound API key keeps working; revoking it is a ' +
      'separate action. Rate-limited per IP. Raw API keys are refused with 403.',
  })
  @ApiResponse({ status: 204, description: 'All tokens revoked; log in again to continue.' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'The caller authenticated with a raw API key; this endpoint requires a user session (login).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'The user behind this token no longer exists.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 429,
    description: 'Too many logout attempts from this IP; try again later.',
    type: ApiErrorResponseDto,
  })
  async logoutAll(@Req() req: Request): Promise<void> {
    const userId = this.requireUserContext(req);
    await this.userService.revokeAllTokens(userId);
    await this.auditService.logInfo(AuditAction.USER_CREDENTIALS_CHANGED, {
      ...this.auditContext(req),
      metadata: { targetUserId: userId, action: 'self_logout_all' },
    });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  // Dedicated brute-force budget, far tighter than the global defaults (which only bound abuse in
  // aggregate). 8 tries/min and 60/hour per IP: a human mistyping is fine, online guessing is not.
  @Throttle({ short: { ttl: 60000, limit: 8 }, long: { ttl: 3600000, limit: 60 } })
  @ApiOperation({
    summary: 'Login with username and password',
    description:
      'Public endpoint (no API key required): exchanges a username and password for a JWT ' +
      '`accessToken` that carries the user’s role and session scope. Send the token as ' +
      '`Authorization: Bearer <token>` on later requests. Failed logins are audited and throttled both ' +
      'per IP and per submitted username; an unknown username, an inactive account and a wrong password ' +
      'all answer the same 401 so accounts cannot be enumerated.',
  })
  @ApiBody({
    type: LoginDto,
    examples: {
      adminLogin: { summary: 'Dashboard login', value: { username: 'admin', password: 'password123' } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Login succeeded; `accessToken` is the JWT to send on later requests.',
    type: LoginResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (one message per failed DTO constraint).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid username or password (also returned for unknown or inactive accounts).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many failed login attempts for this IP or account; try again later.',
    type: ApiErrorResponseDto,
  })
  async login(@Body() dto: LoginDto, @Req() req: Request): Promise<LoginResponseDto> {
    let user;
    try {
      ({ user } = await this.userService.login(dto));
    } catch (err) {
      await this.auditService.logWarn(AuditAction.USER_LOGIN_FAILED, {
        ...this.auditContext(req),
        metadata: { username: dto.username.toLowerCase(), action: 'user_login_failed' },
      });
      throw err;
    }

    await this.auditService.logInfo(AuditAction.USER_LOGIN, {
      ...this.auditContext(req),
      metadata: { username: user.username, action: 'user_login_success' },
    });

    return {
      accessToken: this.userService.issueAccessToken(user),
      role: user.role,
      allowedSessions: user.allowedSessions || undefined,
      username: user.username,
      displayName: user.displayName || undefined,
      email: user.email ?? null,
    };
  }

  @Get('users')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'List all users (admin only)',
    description:
      'Returns every dashboard user, newest first, with role, session/IP restrictions and active flag. ' +
      'Passwords and bound-key plaintext are never returned. Requires an unscoped ADMIN credential.',
  })
  @ApiResponse({ status: 200, description: 'All users.', type: [UserResponseDto] })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  async findAll(): Promise<UserResponseDto[]> {
    const users = await this.userService.findAll();
    return users.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName || undefined,
      email: u.email ?? null,
      role: u.role,
      allowedSessions: u.allowedSessions || undefined,
      allowedIps: u.allowedIps || undefined,
      isActive: u.isActive,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    }));
  }

  @Post('users')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Create a new user with an auto-generated bound API key (admin only)',
    description:
      'Creates a dashboard user and mints its bound API key in the same call; the key mirrors the ' +
      'user’s role and restrictions and stays in lockstep with later user updates. The plaintext key is ' +
      'returned once in the `apiKey` field. Usernames are stored lowercased; the optional notification ' +
      'email must be unique across users (case-insensitive). Requires an unscoped ADMIN credential.',
  })
  @ApiBody({
    type: CreateUserDto,
    examples: {
      operatorUser: {
        summary: 'Session-scoped operator',
        value: {
          username: 'operator1',
          password: 'securepass',
          displayName: 'John Doe',
          email: 'operator@example.com',
          role: 'OPERATOR',
          allowedSessions: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
        },
      },
      minimalUser: { summary: 'Minimal user (defaults apply)', value: { username: 'viewer1', password: 'securepass' } },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'User created; `apiKey` holds the bound key’s plaintext, shown only this once.',
    type: UserResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, e.g. the password does not satisfy the password policy or the email is malformed.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'The username already exists, or the email is already used by another user.',
    type: ApiErrorResponseDto,
  })
  async create(@Body() dto: CreateUserDto, @Req() req: Request): Promise<UserResponseDto> {
    const { user, apiKey } = await this.userService.createUser(dto);
    await this.auditService.logInfo(AuditAction.API_KEY_CREATED, {
      ...this.auditContext(req),
      metadata: { targetUserId: user.id, targetUsername: user.username, role: user.role },
    });
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName || undefined,
      email: user.email ?? null,
      role: user.role,
      allowedSessions: user.allowedSessions || undefined,
      allowedIps: user.allowedIps || undefined,
      isActive: user.isActive,
      apiKey,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  @Get('users/:id/api-key')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: "Get a user's bound API key metadata (admin only, plaintext never returned)",
    description:
      'Returns the metadata of the user’s bound API key (prefix, role, restrictions, active flag), or ' +
      '`null` when the user has no bound key. The plaintext is never returned. Requires an unscoped ' +
      'ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 200,
    description: 'The bound key’s metadata, or null when the user has none.',
    type: UserApiKeyResponseDto,
    nullable: true,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No user with this id.', type: ApiErrorResponseDto })
  async getUserApiKey(@Param('id') id: string): Promise<UserApiKeyResponseDto | null> {
    await this.userService.findOne(id);
    const [key] = await this.authService.findApiKeysForUser(id);
    if (!key) return null;
    return {
      id: key.id,
      keyPrefix: key.keyPrefix,
      role: key.role,
      allowedSessions: key.allowedSessions || undefined,
      allowedIps: key.allowedIps || undefined,
      isActive: key.isActive,
      createdAt: key.createdAt,
    };
  }

  @Post('users/:id/api-key/rotate')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: "Regenerate a user's bound API key; returns the new plaintext once (admin only)",
    description:
      'Replaces the user’s bound API key: every existing bound key is removed (its live sockets are ' +
      'evicted) and one fresh key with the same role and restrictions is issued. The new plaintext is ' +
      'returned once in `apiKey`. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 200,
    description: 'Key rotated; `apiKey` holds the new plaintext, shown only this once.',
    type: RotatedUserApiKeyDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No user with this id.', type: ApiErrorResponseDto })
  async rotateUserApiKey(@Param('id') id: string, @Req() req: Request): Promise<RotatedUserApiKeyDto> {
    const user = await this.userService.findOne(id);
    const { apiKey: key, rawKey } = await this.authService.rotateUserApiKey(user.id, `user:${user.username}`);
    await this.auditService.logInfo(AuditAction.API_KEY_REVOKED, {
      ...this.auditContext(req),
      metadata: { targetUserId: user.id, targetUsername: user.username, action: 'user_api_key_rotated' },
    });
    return {
      id: key.id,
      keyPrefix: key.keyPrefix,
      apiKey: rawKey,
      role: key.role,
      allowedSessions: key.allowedSessions || undefined,
      allowedIps: key.allowedIps || undefined,
      isActive: key.isActive,
      createdAt: key.createdAt,
    };
  }

  @Get('users/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get user details (admin only)',
    description:
      'Returns one dashboard user by id, with role, session/IP restrictions and active flag. The ' +
      'password and bound-key plaintext are never returned. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'The user.', type: UserResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No user with this id.', type: ApiErrorResponseDto })
  async findOne(@Param('id') id: string): Promise<UserResponseDto> {
    const u = await this.userService.findOne(id);
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName || undefined,
      email: u.email ?? null,
      role: u.role,
      allowedSessions: u.allowedSessions || undefined,
      allowedIps: u.allowedIps || undefined,
      isActive: u.isActive,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  @ApiBody({
    type: UpdateUserDto,
    examples: { example: { summary: 'Update display name', value: { displayName: 'Budi Santoso' } } },
  })
  @Put('users/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update user (admin only)',
    description:
      'Partially updates a user (username, password, display name, email, role, restrictions, active ' +
      'flag); omitted fields keep their stored values and `email: null` clears the address. Role, ' +
      'restriction and active-flag changes are synced to the bound API key immediately, and a password ' +
      'change revokes the user’s outstanding JWTs. Self-lockout is fenced: an admin cannot deactivate ' +
      'or demote their own account, and removing the last active admin is refused. Requires an ' +
      'unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'The updated user.', type: UserResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, or a fenced change: deactivating/demoting your own account, or removing the last active admin user.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No user with this id.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'The username is already taken, or the email is already used by another user.',
    type: ApiErrorResponseDto,
  })
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto, @Req() req: Request): Promise<UserResponseDto> {
    const u = await this.userService.update(id, dto, this.currentUserId(req));
    await this.auditService.logInfo(AuditAction.API_KEY_UPDATED, {
      ...this.auditContext(req),
      metadata: { targetUserId: u.id, targetUsername: u.username },
    });
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName || undefined,
      email: u.email ?? null,
      role: u.role,
      allowedSessions: u.allowedSessions || undefined,
      allowedIps: u.allowedIps || undefined,
      isActive: u.isActive,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  @Delete('users/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete user (admin only)',
    description:
      'Deletes a user and removes its bound API key(s) first, so the credential stops working the ' +
      'moment the account is gone. Deleting your own account or the last active admin user is refused ' +
      'with 400. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'User ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 204, description: 'User deleted.' })
  @ApiResponse({
    status: 400,
    description: 'You cannot delete your own account, or the user is the last active admin user.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential (API key or JWT), or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No user with this id.', type: ApiErrorResponseDto })
  async delete(@Param('id') id: string, @Req() req: Request): Promise<void> {
    const target = await this.userService.findOne(id);
    await this.userService.delete(id, this.currentUserId(req));
    await this.auditService.logInfo(AuditAction.API_KEY_DELETED, {
      ...this.auditContext(req),
      metadata: { targetUserId: id, targetUsername: target?.username },
    });
  }
}
