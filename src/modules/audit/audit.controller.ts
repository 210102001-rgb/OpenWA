import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { AuditService, AuditQueryOptions, ApiCallQueryOptions } from './audit.service';
import { AuditLog, AuditAction, AuditSeverity } from './entities/audit-log.entity';
import { ApiCallLog } from './entities/api-call-log.entity';
import { RequireRole, CurrentApiKey } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'List audit logs with optional filters',
    description:
      'Returns security/administrative audit events newest first, with the total match count for paging. A session-scoped admin key only sees events for its allowed sessions; the sessionId filter can narrow that set but never widen it. Page size defaults to 50 and is capped at 200.',
  })
  @ApiQuery({
    name: 'action',
    required: false,
    enum: AuditAction,
    description: 'Only events of this action type',
    example: AuditAction.API_KEY_CREATED,
  })
  @ApiQuery({
    name: 'severity',
    required: false,
    enum: AuditSeverity,
    description: 'Only events at this severity',
    example: AuditSeverity.WARN,
  })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Only events tied to this session',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'apiKeyId',
    required: false,
    description: 'Only events attributed to this API key',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Page size (default 50, max 200)',
    example: 50,
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    type: Number,
    description: 'Number of records to skip (for paging)',
    example: 0,
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of audit logs',
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  async findAll(
    @CurrentApiKey() apiKey?: ApiKey,
    @Query('action') action?: AuditAction,
    @Query('severity') severity?: AuditSeverity,
    @Query('sessionId') sessionId?: string,
    @Query('apiKeyId') apiKeyId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<{ data: AuditLog[]; total: number }> {
    const options: AuditQueryOptions = {};
    if (action) options.action = action;
    if (severity) options.severity = severity;
    if (sessionId) options.sessionId = sessionId;
    if (apiKeyId) options.apiKeyId = apiKeyId;
    if (limit) options.limit = parseInt(limit, 10);
    if (offset) options.offset = parseInt(offset, 10);

    return this.auditService.findAll(options, apiKey?.allowedSessions);
  }

  @Get('api-calls')
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'List API call logs with optional filters',
    description:
      'Returns recorded HTTP API calls newest first, with the total match count for paging. A session-scoped admin key only sees calls tied to its allowed sessions; the sessionId filter can narrow that set but never widen it. Page size defaults to 50 and is capped at 200.',
  })
  @ApiQuery({ name: 'method', required: false, description: 'Only calls with this HTTP method', example: 'POST' })
  @ApiQuery({
    name: 'path',
    required: false,
    description: 'Only calls whose path matches this value',
    example: '/api/sessions',
  })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Only calls tied to this session',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'callerId',
    required: false,
    description: 'Only calls made by this caller (API key)',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'statusCode',
    required: false,
    type: Number,
    description: 'Only calls that returned this HTTP status',
    example: 200,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Page size (default 50, max 200)',
    example: 50,
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    type: Number,
    description: 'Number of records to skip (for paging)',
    example: 0,
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of API call logs',
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  async findAllApiCallLogs(
    @CurrentApiKey() apiKey?: ApiKey,
    @Query('method') method?: string,
    @Query('path') path?: string,
    @Query('sessionId') sessionId?: string,
    @Query('callerId') callerId?: string,
    @Query('statusCode') statusCode?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<{ data: ApiCallLog[]; total: number }> {
    const options: ApiCallQueryOptions = {};
    if (method) options.method = method;
    if (path) options.path = path;
    if (sessionId) options.sessionId = sessionId;
    if (callerId) options.callerId = callerId;
    if (statusCode) options.statusCode = parseInt(statusCode, 10);
    if (limit) options.limit = parseInt(limit, 10);
    if (offset) options.offset = parseInt(offset, 10);

    return this.auditService.findAllApiCallLogs(options, apiKey?.allowedSessions);
  }
}
