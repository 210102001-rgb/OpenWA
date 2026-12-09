import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { DeviceSettingsService } from './device-settings.service';
import {
  CreateQuickReplyDto,
  QuickReplyResponseDto,
  SessionSettingsResponseDto,
  UpdateQuickReplyDto,
  UpdateSessionSettingsDto,
} from './dto/session-settings.dto';

@ApiTags('sessions')
@Controller('sessions/:sessionId/settings')
export class SessionSettingsController {
  constructor(private readonly deviceSettings: DeviceSettingsService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get the device settings for a session (defaults when never configured)',
    description:
      'Returns the session’s device settings (autoread, autoreply behaviour, webhook toggles, inbox ' +
      'persistence, default reply, owner notifications). Settings are created lazily: a session that ' +
      'never updated them reports the defaults. Requires OPERATOR or ADMIN; a session-scoped ' +
      'credential can only reach sessions on its allowlist.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'The session settings.', type: SessionSettingsResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such session.', type: ApiErrorResponseDto })
  async getSettings(@Param('sessionId') sessionId: string): Promise<SessionSettingsResponseDto> {
    return SessionSettingsResponseDto.fromEntity(await this.deviceSettings.getSettingsForApi(sessionId));
  }

  @Patch()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update the device settings for a session',
    description:
      'Partially updates the session’s device settings; omitted fields keep their stored values. The ' +
      'merged result is validated as a whole: enabling the default reply requires `defaultReplyText`, ' +
      'and enabling owner notifications requires a valid `ownerPhone` (normalized on save). Requires ' +
      'OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiBody({
    type: UpdateSessionSettingsDto,
    examples: {
      enableAutoreplyFallback: {
        summary: 'Enable the default-reply fallback',
        value: { defaultReplyEnabled: true, defaultReplyText: 'Halo {{name}}, terima kasih sudah menghubungi kami.' },
      },
      silentInbox: {
        summary: 'Read silently without persisting history',
        value: { autoread: true, silentRead: true, inboxEnabled: false },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated settings.', type: SessionSettingsResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, or an invalid combination (default reply enabled without text, owner notifications enabled without a valid ownerPhone).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such session.', type: ApiErrorResponseDto })
  async updateSettings(
    @Param('sessionId') sessionId: string,
    @Body() dto: UpdateSessionSettingsDto,
  ): Promise<SessionSettingsResponseDto> {
    return SessionSettingsResponseDto.fromEntity(await this.deviceSettings.updateSettings(sessionId, dto));
  }
}

@ApiTags('sessions')
@Controller('sessions/:sessionId/quick-replies')
export class QuickReplyController {
  constructor(private readonly deviceSettings: DeviceSettingsService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List the session’s quick replies',
    description:
      'Lists the canned replies saved for this session, oldest first. Quick replies are referenced by ' +
      'autoreply rules and expanded with `{{name}}`/`{{sender}}` placeholders at send time. ' +
      'Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Quick replies in creation order.', type: [QuickReplyResponseDto] })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such session.', type: ApiErrorResponseDto })
  async list(@Param('sessionId') sessionId: string): Promise<QuickReplyResponseDto[]> {
    return (await this.deviceSettings.listQuickReplies(sessionId)).map(qr => QuickReplyResponseDto.fromEntity(qr));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a quick reply',
    description:
      'Adds a canned reply to the session. The label must be unique within the session and a session ' +
      'holds at most 100 quick replies. The body supports `{{name}}`/`{{sender}}` placeholders ' +
      '(legacy `{name}`/`{sender}` also works). Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiBody({
    type: CreateQuickReplyDto,
    examples: {
      priceReply: {
        summary: 'Price list reply',
        value: { label: 'Harga', text: 'Halo {{name}}, berikut daftar harganya…' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Quick reply created.', type: QuickReplyResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, duplicate label, or the per-session quick-reply limit (100) reached.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such session.', type: ApiErrorResponseDto })
  async create(
    @Param('sessionId') sessionId: string,
    @Body() dto: CreateQuickReplyDto,
  ): Promise<QuickReplyResponseDto> {
    return QuickReplyResponseDto.fromEntity(await this.deviceSettings.createQuickReply(sessionId, dto.label, dto.text));
  }

  @Get(':quickReplyId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one quick reply',
    description: 'Returns one quick reply belonging to this session. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID', example: '5b8f2c1a-7d3e-4a9b-9c1f-2e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'The quick reply.', type: QuickReplyResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No such quick reply in this session (also when the session does not exist).',
    type: ApiErrorResponseDto,
  })
  async findOne(
    @Param('sessionId') sessionId: string,
    @Param('quickReplyId') quickReplyId: string,
  ): Promise<QuickReplyResponseDto> {
    return QuickReplyResponseDto.fromEntity(await this.deviceSettings.findQuickReply(sessionId, quickReplyId));
  }

  @ApiBody({
    type: UpdateQuickReplyDto,
    examples: {
      example: { summary: 'Update quick-reply text', value: { text: 'Halo {{name}}, berikut daftar harganya…' } },
    },
  })
  @Patch(':quickReplyId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a quick reply',
    description:
      'Partially updates a quick reply’s label and/or body; omitted fields keep their stored values. ' +
      'The label must stay unique within the session. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID', example: '5b8f2c1a-7d3e-4a9b-9c1f-2e6d5a4c3b2a' })
  @ApiResponse({ status: 200, description: 'Updated quick reply.', type: QuickReplyResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, or another quick reply in this session already uses the label.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No such quick reply in this session (also when the session does not exist).',
    type: ApiErrorResponseDto,
  })
  async update(
    @Param('sessionId') sessionId: string,
    @Param('quickReplyId') quickReplyId: string,
    @Body() dto: UpdateQuickReplyDto,
  ): Promise<QuickReplyResponseDto> {
    return QuickReplyResponseDto.fromEntity(await this.deviceSettings.updateQuickReply(sessionId, quickReplyId, dto));
  }

  @Delete(':quickReplyId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a quick reply',
    description:
      'Removes a quick reply from the session. Autoreply rules still referencing it fall back to their ' +
      'own reply text. Requires OPERATOR or ADMIN.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID (UUID)', example: '8f3c2b1a-9d4e-4c7a-8b2f-1e6d5a4c3b2a' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID', example: '5b8f2c1a-7d3e-4a9b-9c1f-2e6d5a4c3b2a' })
  @ApiResponse({ status: 204, description: 'Quick reply deleted.' })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: requires OPERATOR or ADMIN.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No such quick reply in this session (also when the session does not exist).',
    type: ApiErrorResponseDto,
  })
  async remove(@Param('sessionId') sessionId: string, @Param('quickReplyId') quickReplyId: string): Promise<void> {
    await this.deviceSettings.removeQuickReply(sessionId, quickReplyId);
  }
}
