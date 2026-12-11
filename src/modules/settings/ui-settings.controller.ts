import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { UiSettingsService } from './ui-settings.service';
import { UiSettingsResponseDto, UpdateUiSettingsDto } from './dto/ui-settings.dto';

/**
 * Dashboard module-visibility endpoints. The read is open to any authenticated
 * role — the dashboard needs it before first render for every role, and the
 * payload (which menus exist) carries no session-scoped data. The write is
 * deployment-wide configuration, so it carries the same ADMIN + unscoped-key
 * fence as the email settings.
 */
@ApiTags('settings')
@Controller('settings/ui')
export class UiSettingsController {
  constructor(
    private readonly uiSettingsService: UiSettingsService,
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
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: 'Get effective dashboard module visibility',
    description:
      'Returns which dashboard menus are enabled: the stored list merged with the ' +
      '`UI_ENABLED_MODULES` environment override (the env value wins and is reported via ' +
      '`envOverride: true`). `enabledModules: null` means every module is enabled. The dashboard ' +
      'home is core and always shown regardless of the list. Any authenticated role may read this — ' +
      'the dashboard needs it before first render.',
  })
  @ApiResponse({ status: 200, description: 'Effective module visibility', type: UiSettingsResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Missing, invalid, revoked, or expired credential, or the credential is not allowed from this client IP or for this session.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 403,
    description: 'Insufficient permissions: the credential role is below VIEWER.',
    type: ApiErrorResponseDto,
  })
  async get(): Promise<UiSettingsResponseDto> {
    return UiSettingsResponseDto.fromEffective(await this.uiSettingsService.getEffective());
  }

  @Put()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update dashboard module visibility',
    description:
      'Replaces the stored enabled-module list: an array of nav keys to show, or `null` to show ' +
      'every module again. Omitting the field keeps the stored list. Unknown keys are rejected with ' +
      '400. When `UI_ENABLED_MODULES` is set in the environment the stored list is still saved but ' +
      'stays shadowed until the variable is removed. The response is the effective visibility. ' +
      'Requires an unscoped ADMIN credential.',
  })
  @ApiBody({
    type: UpdateUiSettingsDto,
    examples: {
      hideFonnteMenus: {
        summary: 'Show only the core menus',
        value: {
          enabledModules: [
            'dashboard',
            'onboarding',
            'sessions',
            'webhooks',
            'templates',
            'users',
            'send',
            'messageHistory',
            'invoices',
            'packages',
            'infrastructure',
            'emailSettings',
            'plugins',
            'logs',
          ],
        },
      },
      showAll: { summary: 'Show every module again', value: { enabledModules: null } },
    },
  })
  @ApiResponse({ status: 200, description: 'Saved effective module visibility', type: UiSettingsResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed, or the list contains unknown module keys.',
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
    description:
      'Insufficient permissions: requires an ADMIN credential with no session scope; session-scoped keys are rejected on this route.',
    type: ApiErrorResponseDto,
  })
  async update(@Body() dto: UpdateUiSettingsDto, @Req() req: Request): Promise<UiSettingsResponseDto> {
    const effective = await this.uiSettingsService.upsert(dto);
    await this.auditService.logInfo(AuditAction.UI_SETTINGS_UPDATED, {
      ...this.auditContext(req),
      metadata: { enabledModules: effective.enabledModules, envOverride: effective.envOverride },
    });
    return UiSettingsResponseDto.fromEffective(effective);
  }
}
