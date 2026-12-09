import { Controller, Get, Post, Delete, Param, Body, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { StatusService } from './status.service';
import { SendTextStatusDto } from './dto/send-text-status.dto';
import { SendImageStatusDto, SendVideoStatusDto, SendVoiceStatusDto } from './dto/send-media-status.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

@ApiTags('status')
@Controller('sessions/:sessionId/status')
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all contact status updates',
    description:
      'Returns the status updates the gateway has stored for this session, grouped by contact. Reads come ' +
      'from the local status store (broadcasts ingested as they arrive, 24h TTL), not live from WhatsApp, ' +
      'so the session need not be connected and an unknown session id returns an empty list.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiResponse({ status: 200, description: 'Status updates visible to the session, grouped by contact.' })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  async getStatuses(@Param('sessionId') sessionId: string) {
    return { statuses: await this.statusService.getStatuses(sessionId) };
  }

  @Get(':contactId')
  @ApiOperation({
    summary: 'Get status updates from a specific contact',
    description:
      'Returns the stored status updates of one contact from the local status store (24h TTL). A contact with no stored updates returns an empty list.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({
    name: 'contactId',
    description: 'Contact chat ID whose statuses to return',
    example: '628123456789@c.us',
  })
  @ApiResponse({ status: 200, description: 'Status updates from the requested contact.' })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  async getContactStatus(@Param('sessionId') sessionId: string, @Param('contactId') contactId: string) {
    return { statuses: await this.statusService.getContactStatus(sessionId, contactId) };
  }

  // Two path segments (`:statusId/media`) never collides with the single-segment `:contactId`
  // route above regardless of declaration order — Nest/Express match on segment count.
  @Get(':statusId/media')
  @ApiOperation({
    summary: 'Stream a stored status media file',
    description:
      'Returns the stored image/video/voice bytes of a status update with an inert mimetype (anything ' +
      'outside image/video/audio is served as application/octet-stream). Status media expires with the ' +
      '24h store TTL.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({ name: 'statusId', description: 'Status update ID whose media to stream', example: '3EB0123456789ABCDEF' })
  @ApiResponse({ status: 200, description: 'The status image/video bytes.' })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No stored media (text status, omitted, or expired).',
    type: ApiErrorResponseDto,
  })
  async getStatusMedia(
    @Param('sessionId') sessionId: string,
    @Param('statusId') statusId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, mimetype } = await this.statusService.getStatusMedia(sessionId, statusId);
    res.set({ 'Content-Type': mimetype, 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(buffer);
  }

  @Post('send-text')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Post a text status',
    description:
      'Posts a text status (WhatsApp "My Status") from this session\'s account, with an optional background ' +
      'color and font. The post passes the pacing policy and the message:sending plugin gate. Status posts ' +
      "expire after 24 hours on WhatsApp's clock.",
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiBody({
    type: SendTextStatusDto,
    examples: {
      text: {
        summary: 'Text status with background color',
        value: { text: 'Out for delivery 📦', backgroundColor: '#25D366' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Text status posted. The recipients allow-list is honored on Baileys only; whatsapp-web.js broadcasts ' +
      "to the account's status-privacy audience.",
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed (including a malformed backgroundColor/font/recipient), or the post was blocked by a plugin.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 429,
    description: 'Send pacing limit reached for this session — retry later',
    type: ApiErrorResponseDto,
  })
  async sendTextStatus(@Param('sessionId') sessionId: string, @Body() dto: SendTextStatusDto) {
    return this.statusService.postTextStatus(sessionId, dto.text, {
      recipients: dto.recipients,
      backgroundColor: dto.backgroundColor,
      font: dto.font,
    });
  }

  @Post('send-image')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Post an image status',
    description:
      'Posts an image status from a URL (server-fetched, SSRF-guarded) or base64 data (mimetype required), with an optional caption. The post passes the pacing policy and the message:sending plugin gate; statuses expire after 24 hours.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiBody({
    type: SendImageStatusDto,
    examples: {
      fromUrl: {
        summary: 'Post from a media URL',
        value: { image: { url: 'https://example.com/banner.jpg' }, caption: 'New drop!' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Image status posted. The recipients allow-list is honored on Baileys only; whatsapp-web.js broadcasts ' +
      "to the account's status-privacy audience.",
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, neither url nor base64 provided, or the post was blocked by a plugin.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 413,
    description: 'Base64 media exceeds MEDIA_DOWNLOAD_MAX_BYTES.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Send pacing limit reached for this session — retry later',
    type: ApiErrorResponseDto,
  })
  async sendImageStatus(@Param('sessionId') sessionId: string, @Body() dto: SendImageStatusDto) {
    return this.statusService.postImageStatus(sessionId, dto.image, {
      recipients: dto.recipients,
      caption: dto.caption,
    });
  }

  @Post('send-video')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Post a video status',
    description:
      'Posts a video status from a URL (server-fetched, SSRF-guarded) or base64 data (mimetype required), with an optional caption. The post passes the pacing policy and the message:sending plugin gate; statuses expire after 24 hours.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiBody({
    type: SendVideoStatusDto,
    examples: {
      fromUrl: {
        summary: 'Post from a media URL',
        value: { video: { url: 'https://example.com/demo.mp4' }, caption: 'Demo' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Video status posted. The recipients allow-list is honored on Baileys only; whatsapp-web.js broadcasts ' +
      "to the account's status-privacy audience.",
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, neither url nor base64 provided, or the post was blocked by a plugin.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 413,
    description: 'Base64 media exceeds MEDIA_DOWNLOAD_MAX_BYTES.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Send pacing limit reached for this session — retry later',
    type: ApiErrorResponseDto,
  })
  async sendVideoStatus(@Param('sessionId') sessionId: string, @Body() dto: SendVideoStatusDto) {
    return this.statusService.postVideoStatus(sessionId, dto.video, {
      recipients: dto.recipients,
      caption: dto.caption,
    });
  }

  @Post('send-voice')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Post an audio status as a voice note',
    description:
      'Posts an audio status as a voice note from a URL or base64 data, with an optional background color behind the bubble (Baileys only). The post passes the pacing policy and the message:sending plugin gate; statuses expire after 24 hours.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiBody({
    type: SendVoiceStatusDto,
    examples: {
      fromUrl: {
        summary: 'Post from a media URL',
        value: { audio: { url: 'https://example.com/note.ogg', mimetype: 'audio/ogg; codecs=opus' } },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Voice status posted. WhatsApp plays a status voice note only as Ogg/Opus and neither engine ' +
      'transcodes, so convert first via POST /media/convert/voice. The recipients allow-list is honored ' +
      "on Baileys only; whatsapp-web.js broadcasts to the account's status-privacy audience.",
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, neither url nor base64 provided, or the post was blocked by a plugin.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 413,
    description: 'Base64 media exceeds MEDIA_DOWNLOAD_MAX_BYTES.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description: 'Send pacing limit reached for this session — retry later',
    type: ApiErrorResponseDto,
  })
  async sendVoiceStatus(@Param('sessionId') sessionId: string, @Body() dto: SendVoiceStatusDto) {
    return this.statusService.postVoiceStatus(sessionId, dto.audio, {
      recipients: dto.recipients,
      backgroundColor: dto.backgroundColor,
    });
  }

  @Delete(':statusId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Delete own status',
    description:
      "Deletes one of this account's own status posts before its 24h expiry, removing it from contacts' status feeds.",
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({ name: 'statusId', description: 'Status update ID to delete', example: '3EB0123456789ABCDEF' })
  @ApiResponse({ status: 200, description: 'Status deleted.' })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found or not connected', type: ApiErrorResponseDto })
  async deleteStatus(@Param('sessionId') sessionId: string, @Param('statusId') statusId: string) {
    await this.statusService.deleteStatus(sessionId, statusId);
    return { message: 'Status deleted successfully' };
  }
}
