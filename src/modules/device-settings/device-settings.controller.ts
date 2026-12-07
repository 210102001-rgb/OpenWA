import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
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
  @ApiOperation({ summary: 'Get the device settings for a session (defaults when never configured)' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'The session settings.', type: SessionSettingsResponseDto })
  @ApiResponse({ status: 404, description: 'No such session.' })
  async getSettings(@Param('sessionId') sessionId: string): Promise<SessionSettingsResponseDto> {
    return SessionSettingsResponseDto.fromEntity(await this.deviceSettings.getSettingsForApi(sessionId));
  }

  @Patch()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update the device settings for a session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Updated settings.', type: SessionSettingsResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid combination (e.g. default reply enabled without text).' })
  @ApiResponse({ status: 404, description: 'No such session.' })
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
  @ApiOperation({ summary: 'List the session’s quick replies' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Quick replies in creation order.', type: [QuickReplyResponseDto] })
  @ApiResponse({ status: 404, description: 'No such session.' })
  async list(@Param('sessionId') sessionId: string): Promise<QuickReplyResponseDto[]> {
    return (await this.deviceSettings.listQuickReplies(sessionId)).map(qr => QuickReplyResponseDto.fromEntity(qr));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a quick reply' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 201, description: 'Quick reply created.', type: QuickReplyResponseDto })
  @ApiResponse({ status: 400, description: 'Duplicate label or per-session limit reached.' })
  @ApiResponse({ status: 404, description: 'No such session.' })
  async create(
    @Param('sessionId') sessionId: string,
    @Body() dto: CreateQuickReplyDto,
  ): Promise<QuickReplyResponseDto> {
    return QuickReplyResponseDto.fromEntity(await this.deviceSettings.createQuickReply(sessionId, dto.label, dto.text));
  }

  @Get(':quickReplyId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get one quick reply' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID' })
  @ApiResponse({ status: 200, description: 'The quick reply.', type: QuickReplyResponseDto })
  @ApiResponse({ status: 404, description: 'No such quick reply in this session.' })
  async findOne(
    @Param('sessionId') sessionId: string,
    @Param('quickReplyId') quickReplyId: string,
  ): Promise<QuickReplyResponseDto> {
    return QuickReplyResponseDto.fromEntity(await this.deviceSettings.findQuickReply(sessionId, quickReplyId));
  }

  @Patch(':quickReplyId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a quick reply' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID' })
  @ApiResponse({ status: 200, description: 'Updated quick reply.', type: QuickReplyResponseDto })
  @ApiResponse({ status: 404, description: 'No such quick reply in this session.' })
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
  @ApiOperation({ summary: 'Delete a quick reply' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'quickReplyId', description: 'Quick reply ID' })
  @ApiResponse({ status: 204, description: 'Quick reply deleted.' })
  @ApiResponse({ status: 404, description: 'No such quick reply in this session.' })
  async remove(@Param('sessionId') sessionId: string, @Param('quickReplyId') quickReplyId: string): Promise<void> {
    await this.deviceSettings.removeQuickReply(sessionId, quickReplyId);
  }
}
