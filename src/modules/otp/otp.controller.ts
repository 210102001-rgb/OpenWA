import { Controller, Post, Param, Body, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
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
  @ApiOperation({ summary: 'Generate a 6-digit OTP and send it to a phone via this session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, type: GenerateOtpResponseDto })
  @ApiResponse({ status: 400, description: 'Forbidden words, invalid phone, or session not active' })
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
  @ApiOperation({ summary: 'Verify a previously issued OTP for a phone' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, type: VerifyOtpResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid or expired OTP' })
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
  @ApiOperation({ summary: 'Send an arbitrary text message to a phone via this session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, type: SendOtpTextResponseDto })
  @ApiResponse({ status: 400, description: 'Forbidden words, invalid phone, or session not active' })
  async sendText(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendOtpTextDto,
    @Req() req: Request,
  ): Promise<SendOtpTextResponseDto> {
    return this.otpService.sendText(sessionId, dto, this.clientIp(req));
  }
}
