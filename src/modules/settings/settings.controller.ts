import { Controller, Get, Put, NotImplementedException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { ConfigService } from '@nestjs/config';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { isSwaggerEnabled } from '../../config/bootstrap-security';

interface Settings {
  general: {
    apiBaseUrl: string;
    autoReconnect: boolean;
    debugMode: boolean;
  };
  api: {
    rateLimit: number;
    rateLimitWindow: number;
    enableDocs: boolean;
  };
  notifications: {
    emailEnabled: boolean;
    notificationEmail: string;
    webhookAlerts: boolean;
  };
}

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  private settings: Settings;

  constructor(private readonly configService: ConfigService) {
    // Initialize with values from configuration (reads from .env)
    const port = this.configService.get<number>('port', 2785);

    this.settings = {
      general: {
        // The real advertised base URL (BASE_URL — the same value the startup banner and ingress URLs
        // use), not a hardcoded localhost guess that ignores the operator's configured host.
        apiBaseUrl: process.env.BASE_URL || `http://localhost:${port}`,
        // The engine auto-reconnects on a transient disconnect by default (there is no global off
        // switch; reconnection is bounded per-session by RECONNECT_MAX_ATTEMPTS). Reporting a hardcoded
        // `false` for a non-existent `engine.autoReconnect` key was actively misleading.
        autoReconnect: true,
        debugMode: this.configService.get<boolean>('database.logging', false),
      },
      api: {
        rateLimit: this.configService.get<number>('api.rateLimit.mediumLimit', 100),
        rateLimitWindow: this.configService.get<number>('api.rateLimit.mediumTtl', 60000),
        // Reflect the REAL ENABLE_SWAGGER gate (off by default in production), not a hardcoded `true`
        // — otherwise the panel reports docs enabled in production where they are actually disabled.
        enableDocs: isSwaggerEnabled(process.env.ENABLE_SWAGGER, process.env.NODE_ENV),
      },
      notifications: {
        emailEnabled: false,
        notificationEmail: '',
        webhookAlerts: true,
      },
    };
  }

  @Get()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get application settings',
    description:
      'Returns the deployment-wide settings derived from environment configuration at boot: the ' +
      'advertised API base URL, auto-reconnect and debug flags, the API rate-limit thresholds, whether ' +
      'these docs are enabled, and the notification defaults. The values describe the deployment, not ' +
      'any one session, so the read requires an unscoped ADMIN credential.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current settings',
    schema: {
      type: 'object',
      properties: {
        general: {
          type: 'object',
          properties: {
            apiBaseUrl: { type: 'string', example: 'http://localhost:2785' },
            autoReconnect: { type: 'boolean', example: true },
            debugMode: { type: 'boolean', example: false },
          },
        },
        api: {
          type: 'object',
          properties: {
            rateLimit: { type: 'number', example: 100 },
            rateLimitWindow: { type: 'number', example: 60000 },
            enableDocs: { type: 'boolean', example: true },
          },
        },
        notifications: {
          type: 'object',
          properties: {
            emailEnabled: { type: 'boolean', example: false },
            notificationEmail: { type: 'string', example: '' },
            webhookAlerts: { type: 'boolean', example: true },
          },
        },
      },
    },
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
  get(): Settings {
    // Settings expose environment-derived configuration (debug flag, reconnect policy, rate-limit
    // thresholds, base URL) that describes the deployment rather than any one session. Gate the read
    // at ADMIN and require an unrestricted key: the role check alone does not exclude a key confined
    // to specific sessions, which has no claim on deployment-wide configuration.
    return this.settings;
  }

  @Put()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Settings are read-only at runtime (environment-derived)',
    description:
      'Always answers 501: every settings field is derived from environment variables and consumed at ' +
      'boot, so a runtime write could not take effect. Change the corresponding environment variable ' +
      'and restart the service instead. SMTP notification settings are the exception — see ' +
      '`PUT /settings/email`.',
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
  @ApiResponse({
    status: 501,
    description: 'Settings are derived from environment configuration and cannot be changed at runtime.',
    type: ApiErrorResponseDto,
  })
  update(): never {
    // Every Settings field is derived from environment variables and consumed at boot /
    // decorator-evaluation time (ThrottlerModule.forRootAsync, port, webhook timeout, DB logging),
    // and ConfigService is immutable at runtime — so a runtime write cannot actually take effect.
    // The previous handler mutated an in-memory copy and returned 200 'updated' while persisting
    // nothing and applying nothing: a false success. Be honest instead of pretending it worked.
    throw new NotImplementedException(
      'Settings are derived from environment configuration and are read-only at runtime. ' +
        'Change the corresponding environment variable and restart the service.',
    );
  }
}
