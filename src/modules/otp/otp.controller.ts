import { Controller, Post, Param, Body, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import type { Request } from 'express';
import { OtpService } from './otp.service';
import {
  GenerateOtpDto,
  VerifyOtpDto,
  SendOtpTextDto,
  GenerateOtpResponseDto,
  VerifyOtpResponseDto,
  SendOtpTextResponseDto,
} from './dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { Throttle } from '@nestjs/throttler';

@ApiTags('otp')
@Controller('sessions/:sessionId/otp')
export class OtpController {
  constructor(private readonly otpService: OtpService) {}

  private clientIp(req: Request): string | undefined {
    return (req as Request & { clientIp?: string }).clientIp ?? undefined;
  }

  @Post('generate')
  @RequireRole(ApiKeyRole.OPERATOR)
  // Tighter per-IP budget than the defaults: generating OTP broadcasts is what this endpoint is
  // for, so keep the ceiling low enough to thwart bulk spraying without breaking a legit caller.
  @Throttle({ short: { ttl: 1000, limit: 3 }, medium: { ttl: 60000, limit: 30 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Generate a 6-digit OTP and send it to a phone via this session',
    description:
      'Generates a 6-digit code, substitutes it (bolded) for every ??? run in the message template, and sends the result as a WhatsApp message from this session. Only the newest code per phone stays valid: issuing a new one supersedes any still-pending code. The code expires after OTP_TTL_MINUTES (5 minutes by default, capped at 60). Rate-limited per IP (3/second, 30/minute).',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: GenerateOtpDto,
    examples: {
      generate: {
        summary: 'Send an OTP',
        value: {
          phone: '628123456789',
          message: 'Kode OTP Anda adalah ???. Berlaku 5 menit.',
          requestId: 'order-12345',
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'OTP issued and sent', type: GenerateOtpResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Message contains forbidden words, the phone number is invalid, the session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'requestId has already been used for this session (anti-replay)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description:
      'Rate limit exceeded, or send pacing refused the send (daily cap or open circuit breaker; pacing refusals carry a body code)',
    type: ApiErrorResponseDto,
  })
  async generate(
    @Param('sessionId') sessionId: string,
    @Body() dto: GenerateOtpDto,
    @Req() req: Request,
  ): Promise<GenerateOtpResponseDto> {
    return this.otpService.generate(sessionId, dto, this.clientIp(req));
  }

  @Post('verify')
  @RequireRole(ApiKeyRole.OPERATOR)
  @Throttle({ short: { ttl: 1000, limit: 5 }, medium: { ttl: 60000, limit: 60 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify a previously issued OTP for a phone',
    description:
      'Checks the code against the pending OTP for that phone on this session. A correct, unexpired code is consumed exactly once and returns valid=true; a wrong, superseded, already-spent, or expired code is a 400 rather than valid=false. Rate-limited per IP (5/second, 60/minute).',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: VerifyOtpDto,
    examples: { verify: { summary: 'Verify a code', value: { phone: '628123456789', otp: '493102' } } },
  })
  @ApiResponse({ status: 200, description: 'OTP verified', type: VerifyOtpResponseDto })
  @ApiResponse({
    status: 400,
    description: 'OTP is invalid, superseded, already spent, or expired — or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'requestId has already been used for this session (anti-replay)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded for this endpoint', type: ApiErrorResponseDto })
  async verify(
    @Param('sessionId') sessionId: string,
    @Body() dto: VerifyOtpDto,
    @Req() req: Request,
  ): Promise<VerifyOtpResponseDto> {
    return this.otpService.verify(sessionId, dto, this.clientIp(req));
  }

  @Post('send')
  @RequireRole(ApiKeyRole.OPERATOR)
  @Throttle({ short: { ttl: 1000, limit: 3 }, medium: { ttl: 60000, limit: 30 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send an arbitrary text message to a phone via this session',
    description:
      'Sends a plain text WhatsApp message to a phone number through this session (the OTP gateway plain-send companion). The text passes the same forbidden-word screen as OTP generation. Rate-limited per IP (3/second, 30/minute).',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: SendOtpTextDto,
    examples: { send: { summary: 'Send a text', value: { phone: '628123456789', message: 'Hello from OpenWA!' } } },
  })
  @ApiResponse({ status: 200, description: 'Message sent', type: SendOtpTextResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Message contains forbidden words, the phone number is invalid, the session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'requestId has already been used for this session (anti-replay)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 429,
    description:
      'Rate limit exceeded, or send pacing refused the send (daily cap or open circuit breaker; pacing refusals carry a body code)',
    type: ApiErrorResponseDto,
  })
  async sendText(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendOtpTextDto,
    @Req() req: Request,
  ): Promise<SendOtpTextResponseDto> {
    return this.otpService.sendText(sessionId, dto, this.clientIp(req));
  }
}
