import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Post, Put, Req } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { EmailSettingsService } from './email-settings.service';
import { renderTestEmail, resolveDashboardUrl, resolveLogo } from './email-template';
import { MailService } from './mail.service';
import {
  EmailSettingsResponseDto,
  TestEmailDto,
  TestEmailResponseDto,
  UpdateEmailSettingsDto,
} from './dto/email-settings.dto';

/**
 * SMTP sys_pref endpoints. Deployment-wide configuration (no session dimension), so
 * every handler carries the same ADMIN + unscoped-key fence as GET /settings. The
 * stored password is write-only: responses expose passwordSet/passwordLast4 only.
 */
@ApiTags('settings')
@Controller('settings/email')
export class EmailSettingsController {
  constructor(
    private readonly emailSettingsService: EmailSettingsService,
    private readonly mailService: MailService,
    private readonly auditService: AuditService,
  ) {}

  private auditContext(req: Request): { ipAddress?: string; method?: string; path?: string } {
    return {
      ipAddress: (req as Request & { clientIp?: string }).clientIp ?? undefined,
      method: req.method,
      path: req.path,
    };
  }

  @Get()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Get effective email (SMTP) settings; env-overridden fields are marked' })
  @ApiResponse({
    status: 200,
    description: 'Effective settings (password never returned)',
    type: EmailSettingsResponseDto,
  })
  async get(): Promise<EmailSettingsResponseDto> {
    return EmailSettingsResponseDto.fromEffective(await this.emailSettingsService.getEffective());
  }

  @Put()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Update email (SMTP) settings (partial upsert; password write-only)' })
  @ApiResponse({ status: 200, description: 'Saved effective settings', type: EmailSettingsResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid field, or enabled without a host' })
  async update(@Body() dto: UpdateEmailSettingsDto, @Req() req: Request): Promise<EmailSettingsResponseDto> {
    const effective = await this.emailSettingsService.upsert(dto);
    await this.auditService.logInfo(AuditAction.EMAIL_SETTINGS_UPDATED, {
      ...this.auditContext(req),
      // Field NAMES only — values (above all the password) never enter the audit trail.
      metadata: { fields: Object.keys(dto), enabled: effective.enabled },
    });
    return EmailSettingsResponseDto.fromEffective(effective);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Send a test email through the configured SMTP server' })
  @ApiResponse({ status: 200, description: 'Test email accepted by the SMTP server', type: TestEmailResponseDto })
  @ApiResponse({ status: 400, description: 'Email disabled or not configured', type: TestEmailResponseDto })
  @ApiResponse({ status: 502, description: 'SMTP send failed', type: TestEmailResponseDto })
  async test(@Body() dto: TestEmailDto, @Req() req: Request): Promise<TestEmailResponseDto> {
    const rendered = renderTestEmail({
      sentAtIso: new Date().toISOString(),
      dashboardUrl: resolveDashboardUrl(),
      logoCid: resolveLogo()?.cid ?? null,
    });
    const result = await this.mailService.send(dto.to, rendered.subject, rendered.text, { html: rendered.html });

    if (!result.ok) {
      await this.auditService.logWarn(AuditAction.EMAIL_TEST_FAILED, {
        ...this.auditContext(req),
        metadata: { failureKind: result.failureKind },
        errorMessage: result.message,
      });
      const status = result.failureKind === 'send_failed' ? HttpStatus.BAD_GATEWAY : HttpStatus.BAD_REQUEST;
      throw new HttpException({ ok: false, message: result.message }, status);
    }

    await this.auditService.logInfo(AuditAction.EMAIL_TEST_SENT, {
      ...this.auditContext(req),
      metadata: {},
    });
    return { ok: true, message: result.message };
  }
}
