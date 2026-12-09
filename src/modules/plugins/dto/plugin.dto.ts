import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsObject, IsString, IsUrl } from 'class-validator';
import type { PluginConfigSchema, PluginI18n } from '../../../core/plugins';
import { PluginType, PluginStatus } from '../../../core/plugins';

export class PluginDto {
  @ApiProperty({ description: 'Plugin ID', example: 'auto-reply' })
  id!: string;

  @ApiProperty({ description: 'Plugin name', example: 'Auto Reply' })
  name!: string;

  @ApiProperty({ description: 'Plugin version', example: '1.2.0' })
  version!: string;

  @ApiProperty({ enum: PluginType, description: 'Plugin type', example: PluginType.EXTENSION })
  type!: PluginType;

  @ApiPropertyOptional({
    description: 'Plugin description',
    example: 'Replies to incoming messages with a configurable greeting.',
  })
  description?: string;

  @ApiPropertyOptional({ description: 'Plugin author', example: 'OpenWA community' })
  author?: string;

  @ApiProperty({ enum: PluginStatus, description: 'Plugin status', example: PluginStatus.ENABLED })
  status!: PluginStatus;

  @ApiProperty({
    description: 'Plugin configuration (secret values redacted)',
    example: { greeting: 'Hello! How can I help?', enabled: true },
  })
  config!: Record<string, unknown>;

  @ApiProperty({ description: 'Whether this is a built-in plugin', example: false })
  builtIn!: boolean;

  @ApiProperty({ description: 'Features provided by this plugin', example: ['auto-reply'] })
  provides!: string[];

  @ApiProperty({ description: 'Whether this plugin can host provisioned ingress instances', example: false })
  ingressCapable!: boolean;

  @ApiProperty({ description: 'Whether the plugin is scoped to specific sessions (false = global)', example: true })
  sessionScoped!: boolean;

  @ApiProperty({ description: "Sessions this plugin is activated for; ['*'] = all numbers", example: ['*'] })
  activeSessions!: string[];

  @ApiPropertyOptional({ description: 'Configuration schema' })
  configSchema?: PluginConfigSchema;

  @ApiPropertyOptional({ description: 'Sandboxed-iframe config editor (entry HTML + optional height)' })
  configUi?: { entry: string; height?: number };

  @ApiPropertyOptional({ description: 'Localized dashboard text (name/description/config titles) per locale code' })
  i18n?: PluginI18n;

  @ApiPropertyOptional({
    description: 'Per-session config overrides, keyed by sessionId (secrets redacted)',
    example: { 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3': { greeting: 'Hello from the sales line!' } },
  })
  sessionConfig?: Record<string, Record<string, unknown>>;

  @ApiPropertyOptional({ description: 'When the plugin was loaded', example: '2026-12-09T03:00:00.000Z' })
  loadedAt?: string;

  @ApiPropertyOptional({ description: 'When the plugin was enabled', example: '2026-12-09T03:05:00.000Z' })
  enabledAt?: string;

  @ApiPropertyOptional({
    description: 'Error message if plugin is in error state',
    example: 'Failed to load plugin entry point',
  })
  error?: string;
}

export class PluginConfigDto {
  @ApiProperty({
    description: 'Plugin configuration object',
    example: { greeting: 'Hello! How can I help?', enabled: true },
  })
  @IsObject()
  config!: Record<string, unknown>;
}

export class PluginSessionsDto {
  @ApiProperty({
    description: "Sessions to activate the plugin for; ['*'] = all numbers, [] = none",
    example: ['*'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  sessions!: string[];
}

export class InstallFromUrlDto {
  @ApiProperty({
    description:
      'HTTPS URL of the plugin .zip to download and install. Plain http:// is rejected: the package is ' +
      'executable code, so it must be integrity-protected in transit (hosts on private networks remain ' +
      'subject to the SSRF guard). Optional content pinning: append `#sha256=<64 hex>` (fragment — never ' +
      'sent to the server; query params are ignored) to require the downloaded archive to match that ' +
      'digest; a mismatch fails the install.',
    example: 'https://example.com/plugins/auto-reply-1.2.0.zip',
  })
  @IsString()
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'url must be an https:// URL — plain http is not accepted for plugin downloads' },
  )
  url!: string;
}
