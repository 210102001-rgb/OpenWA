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
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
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
  @ApiOperation({ summary: 'Get the authenticated user profile (JWT sessions only)' })
  @ApiResponse({ status: 200, type: UserResponseDto })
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
    summary:
      'Change your own password (requires the current password; returns a fresh token — all older tokens are revoked)',
  })
  @ApiResponse({ status: 200, type: SessionTokenResponseDto })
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
    summary:
      'Revoke every JWT issued to your account before now (including this one) — log in again afterwards. The bound API key is unaffected.',
  })
  @ApiResponse({ status: 204 })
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
  @ApiOperation({ summary: 'Login with username and password' })
  @ApiResponse({ status: 200, type: LoginResponseDto })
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
  @ApiOperation({ summary: 'List all users (admin only)' })
  @ApiResponse({ status: 200, type: [UserResponseDto] })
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
  @ApiOperation({ summary: 'Create a new user with an auto-generated bound API key (admin only)' })
  @ApiResponse({ status: 201, type: UserResponseDto })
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
  @ApiOperation({ summary: "Get a user's bound API key metadata (admin only, plaintext never returned)" })
  @ApiResponse({ status: 200, type: UserApiKeyResponseDto })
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
  @ApiOperation({ summary: "Regenerate a user's bound API key; returns the new plaintext once (admin only)" })
  @ApiResponse({ status: 200, type: RotatedUserApiKeyDto })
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
  @ApiOperation({ summary: 'Get user details (admin only)' })
  @ApiResponse({ status: 200, type: UserResponseDto })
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

  @Put('users/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Update user (admin only)' })
  @ApiResponse({ status: 200, type: UserResponseDto })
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
  @ApiOperation({ summary: 'Delete user (admin only)' })
  @ApiResponse({ status: 204 })
  async delete(@Param('id') id: string, @Req() req: Request): Promise<void> {
    const target = await this.userService.findOne(id);
    await this.userService.delete(id, this.currentUserId(req));
    await this.auditService.logInfo(AuditAction.API_KEY_DELETED, {
      ...this.auditContext(req),
      metadata: { targetUserId: id, targetUsername: target?.username },
    });
  }
}
