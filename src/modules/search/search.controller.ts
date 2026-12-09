import { Controller, Get, Query, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { RequireRole, CurrentApiKey } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { SearchService } from './search.service';
import { SearchQueryDto } from './dto/search-query.dto';
import type { SearchResults } from './search.types';

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Search messages across sessions (active search provider)',
    description:
      'Runs a full-text search over stored messages through the active search provider (built-in or plugin-supplied). The calling key session scope is authoritative: a session-scoped key only ever searches its allowed sessions, and the sessionId filter can narrow that set but never widen it. Pagination is bounded server-side regardless of provider.',
  })
  @ApiResponse({ status: 200, description: 'Search results from the active provider' })
  @ApiResponse({
    status: 400,
    description: 'Empty or whitespace-only "q", or a query value failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient', type: ApiErrorResponseDto })
  @ApiResponse({ status: 501, description: 'No search provider configured', type: ApiErrorResponseDto })
  @ApiQuery({ name: 'q', required: true, description: 'Search term (required, non-empty)', example: 'invoice' })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Restrict to a single session',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'chatId',
    required: false,
    description: 'Restrict to a single chat id',
    example: '628123456789@c.us',
  })
  @ApiQuery({
    name: 'direction',
    required: false,
    enum: ['incoming', 'outgoing'],
    description: 'Only incoming or outgoing messages',
    example: 'incoming',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    description: 'Message type filter (matched against the stored message type)',
    example: 'text',
  })
  @ApiQuery({ name: 'from', required: false, description: 'Sender filter', example: '628123456789@c.us' })
  @ApiQuery({
    name: 'dateFrom',
    required: false,
    type: Number,
    description: 'Epoch-ms lower bound (inclusive)',
    example: 1765200000000,
  })
  @ApiQuery({
    name: 'dateTo',
    required: false,
    type: Number,
    description: 'Epoch-ms upper bound (inclusive)',
    example: 1765286400000,
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Max hits to return', example: 20 })
  @ApiQuery({ name: 'offset', required: false, type: Number, description: 'Pagination offset', example: 0 })
  async search(@Query() dto: SearchQueryDto, @CurrentApiKey() apiKey?: ApiKey): Promise<SearchResults> {
    if (!dto.q || !dto.q.trim()) {
      throw new BadRequestException('Query parameter "q" is required and must be non-empty.');
    }
    // callerSessionIds comes ONLY from the authenticated key's allowedSessions — never from the
    // query/body — so a scoped key cannot broaden its reach. A null/empty allowlist (e.g. ADMIN)
    // resolves to undefined → searches all sessions, mirroring GET /webhooks. The DTO carries no
    // `sessionIds` field (the global ValidationPipe's forbidNonWhitelisted would reject it anyway),
    // and SearchService makes scope authoritative by overwriting sessionIds at the provider boundary.
    return this.searchService.search(dto, apiKey?.allowedSessions ?? undefined);
  }
}
