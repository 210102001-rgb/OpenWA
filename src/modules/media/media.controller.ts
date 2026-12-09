import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags, ApiParam, ApiBody } from '@nestjs/swagger';
import { MediaConversionService } from './media-conversion.service';
import { ConvertMediaDto } from './dto/convert-media.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

/**
 * Server-side transcoding, scoped to a session.
 *
 * Conversion itself needs no session — it never touches WhatsApp. The session dimension is kept
 * because this project's API keys can be restricted to specific sessions, and the guard resolves
 * that restriction from route parameters: a deployment-global route would have to be marked
 * unscoped, which would shut session-restricted keys out of a feature they need in order to send.
 */
@ApiTags('media')
@Controller('sessions/:sessionId/media')
export class MediaController {
  constructor(private readonly mediaConversion: MediaConversionService) {}

  @Get('convert')
  @ApiOperation({
    summary: 'Whether server-side media conversion is available',
    description:
      'Conversion itself never touches WhatsApp, but the route is session-scoped so session-restricted ' +
      'API keys can reach it. Poll this before offering convert-then-send in a client.',
  })
  @ApiParam({
    name: 'sessionId',
    description: 'Session ID (scopes the API key check; conversion needs no live session)',
    example: 'my-session',
  })
  @ApiResponse({
    status: 200,
    description:
      'Reports whether conversion is switched on AND the ffmpeg binary can be run, so a client can ' +
      'decide between converting here and converting before it sends.',
    schema: { type: 'object', properties: { available: { type: 'boolean', example: true } } },
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  async conversionStatus(): Promise<{ available: boolean }> {
    return { available: await this.mediaConversion.isAvailable() };
  }

  // 200, not 201: this creates no resource, it answers with a representation of what was sent.
  @Post('convert/voice')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Convert audio into a WhatsApp voice note (Ogg/Opus)',
    description:
      'Transcodes the supplied audio (URL or base64) to Ogg/Opus with ffmpeg and returns the bytes as base64 with their mimetype and length — post them to send-audio with ptt=true (or send-voice status). Creates no resource; the session only scopes the API key.',
  })
  @ApiParam({
    name: 'sessionId',
    description: 'Session ID (scopes the API key check; conversion needs no live session)',
    example: 'my-session',
  })
  @ApiBody({
    type: ConvertMediaDto,
    examples: {
      fromUrl: { summary: 'Convert media fetched from a URL', value: { url: 'https://example.com/note.m4a' } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Converted bytes, ready to post to send-audio with ptt=true. WhatsApp only renders a playable ' +
      'mic bubble for Ogg/Opus; other formats arrive as an audio file that will not play.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Neither url nor base64 given, base64 decoded to no bytes, the URL could not be fetched (SSRF-guarded), or ffmpeg refused the input (its stderr detail is included).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 413,
    description: 'The supplied media is above the media size cap.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 503,
    description:
      'Conversion is disabled, the ffmpeg binary is not runnable, or the conversion queue is saturated — retry shortly.',
    type: ApiErrorResponseDto,
  })
  async convertVoice(@Body() dto: ConvertMediaDto) {
    return this.mediaConversion.convertToVoice(dto);
  }

  @Post('convert/video')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Convert video into a WhatsApp-compatible MP4',
    description:
      'Transcodes the supplied video (URL or base64) to baseline H.264 + AAC MP4 (long edge bounded at 1280, fast-start index) and returns the bytes as base64 with their mimetype and length — post them to send-video. Creates no resource; the session only scopes the API key.',
  })
  @ApiParam({
    name: 'sessionId',
    description: 'Session ID (scopes the API key check; conversion needs no live session)',
    example: 'my-session',
  })
  @ApiBody({
    type: ConvertMediaDto,
    examples: {
      fromUrl: { summary: 'Convert media fetched from a URL', value: { url: 'https://example.com/clip.mov' } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Converted bytes: baseline H.264 with AAC audio, long edge bounded at 1280, index moved to the ' +
      'front so the recipient can start playing before the whole file arrives.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Neither url nor base64 given, base64 decoded to no bytes, the URL could not be fetched (SSRF-guarded), or ffmpeg refused the input (its stderr detail is included).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 413,
    description: 'The supplied media is above the media size cap.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 503,
    description:
      'Conversion is disabled, the ffmpeg binary is not runnable, or the conversion queue is saturated — retry shortly.',
    type: ApiErrorResponseDto,
  })
  async convertVideo(@Body() dto: ConvertMediaDto) {
    return this.mediaConversion.convertToVideo(dto);
  }
}
