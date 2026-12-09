import { Controller, Get, Post, Put, Delete, Body, Param, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { CreateApiKeyDto, UpdateApiKeyDto, ApiKeyResponseDto, ApiKeyCreatedResponseDto } from './dto';
import { RequireRole, CurrentApiKey, RequireUnscopedKey } from './decorators/auth.decorators';
import { type ApiKey, ApiKeyRole } from './entities/api-key.entity';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from './../audit/entities/audit-log.entity';

@ApiTags('auth')
@Controller('auth/api-keys')
// Key lifecycle routes have no session dimension, so a session-scoped ADMIN key could otherwise
// escape its confinement here (mint an unrestricted key, or clear another key's allowedSessions).
@RequireUnscopedKey()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
  ) {}

  // Build the request-context block for an API-key lifecycle audit entry: who did it (the admin key from
  // the guard), the resolved client IP, and the HTTP method/path.
  private auditContext(
    req: Request,
    actor?: ApiKey,
  ): { apiKey?: ApiKey; ipAddress?: string; method?: string; path?: string } {
    return {
      apiKey: actor,
      ipAddress: (req as Request & { clientIp?: string }).clientIp ?? undefined,
      method: req.method,
      path: req.path,
    };
  }

  @Post()
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'Create a new API key (admin only)',
    description:
      'Mints a new API key with the requested role and optional IP/session restrictions. The plaintext ' +
      'key is returned exactly once in the `apiKey` field — only its hash is stored, so it cannot be ' +
      'retrieved later. Requires an unscoped ADMIN credential; the creation is written to the audit log.',
  })
  @ApiBody({
    type: CreateApiKeyDto,
    examples: {
      operatorKey: {
        summary: 'Session-scoped operator key',
        value: {
          name: 'Production Bot',
          role: 'OPERATOR',
          allowedSessions: ['8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a'],
          allowedIps: ['192.168.1.1', '10.0.0.0/8'],
        },
      },
      minimalKey: { summary: 'Minimal key (defaults apply)', value: { name: 'Read-only dashboard' } },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'API key created; `apiKey` holds the plaintext key, shown only this once.',
    type: ApiKeyCreatedResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (one message per failed DTO constraint).',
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
  async create(
    @Body() dto: CreateApiKeyDto,
    @Req() req: Request,
    @CurrentApiKey() actor?: ApiKey,
  ): Promise<ApiKeyCreatedResponseDto> {
    const { apiKey, rawKey } = await this.authService.createApiKey(dto);
    await this.auditService.logInfo(AuditAction.API_KEY_CREATED, {
      ...this.auditContext(req, actor),
      metadata: { targetKeyId: apiKey.id, targetKeyName: apiKey.name, role: apiKey.role },
    });
    return {
      id: apiKey.id,
      name: apiKey.name,
      keyPrefix: apiKey.keyPrefix,
      role: apiKey.role,
      allowedIps: apiKey.allowedIps || undefined,
      allowedSessions: apiKey.allowedSessions || undefined,
      isActive: apiKey.isActive,
      expiresAt: apiKey.expiresAt || undefined,
      lastUsedAt: apiKey.lastUsedAt || undefined,
      usageCount: apiKey.usageCount,
      createdAt: apiKey.createdAt,
      apiKey: rawKey,
    };
  }

  @Get()
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'List all API keys (admin only)',
    description:
      'Returns every API key, newest metadata included (role, restrictions, expiry, usage). Plaintext ' +
      'keys are never returned — identify a key by its `keyPrefix`. Requires an unscoped ADMIN credential.',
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
    status: 200,
    description: 'All API keys (the plaintext key is never returned; only the keyPrefix).',
    type: [ApiKeyResponseDto],
  })
  async findAll(): Promise<ApiKeyResponseDto[]> {
    const keys = await this.authService.findAll();
    return keys.map(k => ({
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      role: k.role,
      allowedIps: k.allowedIps || undefined,
      allowedSessions: k.allowedSessions || undefined,
      isActive: k.isActive,
      expiresAt: k.expiresAt || undefined,
      lastUsedAt: k.lastUsedAt || undefined,
      usageCount: k.usageCount,
      createdAt: k.createdAt,
    }));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'Get API key details (admin only)',
    description:
      'Returns one API key by id, including its role, IP/session restrictions, expiry and usage counters. ' +
      'The plaintext key is never returned. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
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
  @ApiResponse({ status: 404, description: 'No API key with this id.', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 200,
    description: 'The API key (plaintext never returned; only the keyPrefix).',
    type: ApiKeyResponseDto,
  })
  async findOne(@Param('id') id: string): Promise<ApiKeyResponseDto> {
    const k = await this.authService.findOne(id);
    return {
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      role: k.role,
      allowedIps: k.allowedIps || undefined,
      allowedSessions: k.allowedSessions || undefined,
      isActive: k.isActive,
      expiresAt: k.expiresAt || undefined,
      lastUsedAt: k.lastUsedAt || undefined,
      usageCount: k.usageCount,
      createdAt: k.createdAt,
    };
  }

  @ApiBody({
    type: UpdateApiKeyDto,
    examples: {
      example: {
        summary: 'Rename and rescope a key',
        value: { name: 'Integration key', role: 'operator', allowedIps: ['203.0.113.10'] },
      },
    },
  })
  @Put(':id')
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'Update API key (admin only)',
    description:
      'Partially updates a key (name, role, allowed IPs/sessions, expiry); omitted fields keep their ' +
      'stored values. Changing role, restrictions or expiry evicts the key’s live event sockets so the ' +
      'new scope applies immediately. A change that would strip the last usable (active, unexpired, ' +
      'unscoped) ADMIN key is refused with 409. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (one message per failed DTO constraint).',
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
  @ApiResponse({ status: 404, description: 'No API key with this id.', type: ApiErrorResponseDto })
  @ApiResponse({ status: 200, description: 'The updated API key.', type: ApiKeyResponseDto })
  @ApiResponse({
    status: 409,
    description: 'The change would remove the last usable admin key.',
    type: ApiErrorResponseDto,
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateApiKeyDto,
    @Req() req: Request,
    @CurrentApiKey() actor?: ApiKey,
  ): Promise<ApiKeyResponseDto> {
    const before = await this.authService.findOne(id);
    const k = await this.authService.update(id, dto);
    const authzSnapshot = (key: ApiKey) => ({
      role: key.role,
      allowedIps: key.allowedIps,
      allowedSessions: key.allowedSessions,
      expiresAt: key.expiresAt,
    });
    await this.auditService.logInfo(AuditAction.API_KEY_UPDATED, {
      ...this.auditContext(req, actor),
      metadata: {
        targetKeyId: k.id,
        targetKeyName: k.name,
        before: authzSnapshot(before),
        after: authzSnapshot(k),
      },
    });
    return {
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      role: k.role,
      allowedIps: k.allowedIps || undefined,
      allowedSessions: k.allowedSessions || undefined,
      isActive: k.isActive,
      expiresAt: k.expiresAt || undefined,
      lastUsedAt: k.lastUsedAt || undefined,
      usageCount: k.usageCount,
      createdAt: k.createdAt,
    };
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete API key (admin only)',
    description:
      'Permanently deletes a key and evicts its live event sockets. Deleting the last usable (active, ' +
      'unexpired, unscoped) ADMIN key is refused with 409 so key management cannot lock itself out. ' +
      'Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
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
  @ApiResponse({ status: 404, description: 'No API key with this id.', type: ApiErrorResponseDto })
  @ApiResponse({ status: 204, description: 'API key deleted' })
  @ApiResponse({ status: 409, description: 'The key is the last usable admin key.', type: ApiErrorResponseDto })
  async delete(@Param('id') id: string, @Req() req: Request, @CurrentApiKey() actor?: ApiKey): Promise<void> {
    const target = await this.authService.findOne(id);
    await this.authService.delete(id);
    await this.auditService.logInfo(AuditAction.API_KEY_DELETED, {
      ...this.auditContext(req, actor),
      metadata: { targetKeyId: id, targetKeyName: target?.name },
    });
  }

  @Post(':id/revoke')
  @RequireRole(ApiKeyRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Revoke API key (admin only)',
    description:
      'Deactivates a key (`isActive` becomes false) without deleting its record, and evicts its live ' +
      'event sockets. The key fails validation from its next request on. Revoking the last usable ' +
      'ADMIN key is refused with 409. Requires an unscoped ADMIN credential.',
  })
  @ApiParam({ name: 'id', description: 'API key ID', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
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
  @ApiResponse({ status: 404, description: 'No API key with this id.', type: ApiErrorResponseDto })
  @ApiResponse({ status: 200, description: 'The revoked API key (isActive now false).', type: ApiKeyResponseDto })
  @ApiResponse({ status: 409, description: 'The key is the last usable admin key.', type: ApiErrorResponseDto })
  async revoke(
    @Param('id') id: string,
    @Req() req: Request,
    @CurrentApiKey() actor?: ApiKey,
  ): Promise<ApiKeyResponseDto> {
    const k = await this.authService.revoke(id);
    await this.auditService.logInfo(AuditAction.API_KEY_REVOKED, {
      ...this.auditContext(req, actor),
      metadata: { targetKeyId: k.id, targetKeyName: k.name },
    });
    return {
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      role: k.role,
      allowedIps: k.allowedIps || undefined,
      allowedSessions: k.allowedSessions || undefined,
      isActive: k.isActive,
      expiresAt: k.expiresAt || undefined,
      lastUsedAt: k.lastUsedAt || undefined,
      usageCount: k.usageCount,
      createdAt: k.createdAt,
    };
  }
}
