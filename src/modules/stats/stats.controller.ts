import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { StatsService } from './stats.service';
import { StatsQueryDto } from './dto/stats-query.dto';
import { ObservabilityQueryDto, SendObservabilityDto } from './dto/send-observability.dto';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('statistics')
@Controller('stats')
export class StatsController {
  constructor(private readonly statsService: StatsService) {}

  // Global, cross-session aggregates with no scope param. The ADMIN role gate alone does not keep a
  // session-restricted key out — role and session scope are independent — so these also require an
  // unrestricted key. (Per-session stats below stays scope-gated by its :sessionId route param.)
  @Get('overview')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get overall statistics',
    description:
      'Cross-session aggregates: session counts (active, total, by status) and message totals (sent, received, failed, plus today). Results are memoized briefly (30s by default), so numbers can lag writes by up to the cache TTL. Requires an unscoped admin key.',
  })
  @ApiResponse({ status: 200, description: 'Cross-session aggregate statistics (sessions, messages, etc.).' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async getOverview() {
    return this.statsService.getOverview();
  }

  @Get('messages')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get message statistics with time series',
    description:
      'Message aggregates for the requested period: a sent/received time series (hourly for 24h, daily for 7d/30d), counts by message type and by session, and the top chats. Results are memoized briefly (30s by default). Requires an unscoped admin key.',
  })
  @ApiQuery({
    name: 'period',
    required: false,
    enum: ['24h', '7d', '30d'],
    description: 'Aggregation window (default 24h)',
    example: '7d',
  })
  @ApiResponse({ status: 200, description: 'Message statistics with a time series for the requested period.' })
  @ApiResponse({ status: 400, description: 'period must be one of 24h, 7d, 30d', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async getMessageStats(@Query() query: StatsQueryDto) {
    return this.statsService.getMessageStats(query.period || '24h');
  }

  @Get('send-observability')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get send observability (per-session daily sends, latency, failure breakdown, session health)',
    description:
      'Send-pipeline observability for the last 7 or 30 days: sent/failed per session per day, engine-call ' +
      'latency percentiles (p50/p95 from recorded send durations; sends before duration recording contribute ' +
      'no samples), failed sends by category (stored error codes; legacy rows without one count as unknown), ' +
      'and per-session health (current status, uptime derived from the recorded connection time while ready, ' +
      'last disconnect reason, window failure rate). Results are memoized briefly (30s by default). Requires ' +
      'an unscoped admin key.',
  })
  @ApiQuery({
    name: 'period',
    required: false,
    enum: ['7d', '30d'],
    description: 'Aggregation window (default 7d)',
    example: '30d',
  })
  @ApiResponse({ status: 200, description: 'Send observability aggregates', type: SendObservabilityDto })
  @ApiResponse({ status: 400, description: 'period must be one of 7d, 30d', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async getSendObservability(@Query() query: ObservabilityQueryDto) {
    return this.statsService.getSendObservability(query.period || '7d');
  }

  @Get('sessions/:sessionId')
  @ApiOperation({
    summary: 'Get statistics for a specific session',
    description:
      'Per-session aggregates: message totals (sent, received, today, failed), top chats with last activity, and an hour-of-day activity profile. Session existence is re-checked on every call, so a deleted session 404s instead of serving stale memoized numbers.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Per-session statistics for the requested session.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'Session is outside the API key scope', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found', type: ApiErrorResponseDto })
  async getSessionStats(@Param('sessionId') sessionId: string) {
    return this.statsService.getSessionStats(sessionId);
  }
}
