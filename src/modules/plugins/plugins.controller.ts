import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Header,
  HttpCode,
  HttpStatus,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiConsumes, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { PluginsService } from './plugins.service';
import { PluginDto, PluginConfigDto, PluginSessionsDto, InstallFromUrlDto } from './dto/plugin.dto';
import type { CatalogPlugin } from './catalog';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

/** Max accepted upload size for a plugin package (compressed). */
const MAX_PLUGIN_UPLOAD_BYTES = 5 * 1024 * 1024;

@ApiTags('plugins')
@Controller('plugins')
// Plugin installation and lifecycle are deployment-global and execute plugin code as the OpenWA
// process user, so session-restricted keys are fenced off route by route below. The fence is NOT
// applied at class level because @RequireUnscopedKey takes no argument and cannot be opted out of:
// `updateSessions` is fenced too (it overwrites the ENTIRE active set, so a scoped key could delete
// another tenant's activation by sending its own session or []), and `updateSessionConfig` is
// already covered by the guard through its own :sessionId route param.
export class PluginsController {
  constructor(private readonly pluginsService: PluginsService) {}

  @Get()
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'List all plugins',
    description:
      'Lists every loaded plugin (built-in and installed) with its manifest data, status, and configuration. Secret config values are redacted. Plugin lifecycle is deployment-global, so this requires an unscoped admin key.',
  })
  @ApiResponse({ status: 200, description: 'List of all plugins', type: [PluginDto] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  findAll(): PluginDto[] {
    return this.pluginsService.findAll();
  }

  @Post('install')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PLUGIN_UPLOAD_BYTES } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Install a plugin from an uploaded .zip package',
    description:
      'Validates the uploaded package (manifest and entries), writes it into the plugins directory, and loads it. A failed load rolls the directory back, so a bad package never leaves a half-installed plugin. The plugin is installed but not enabled. Uploads are capped at 5 MB. Requires an unscoped admin key — installed plugins run code as the OpenWA process user.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary', description: 'Plugin .zip package (max 5 MB)' } },
      required: ['file'],
      example: { file: '(binary .zip upload)' },
    },
  })
  @ApiResponse({ status: 201, description: 'Plugin installed', type: PluginDto })
  @ApiResponse({
    status: 400,
    description: 'No file uploaded, or the package is invalid or failed to load',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'A plugin with this id (or its directory) already exists',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 413, description: 'Uploaded package exceeds the 5 MB limit', type: ApiErrorResponseDto })
  install(@UploadedFile() file: { buffer?: Buffer }): PluginDto {
    return this.pluginsService.install(file);
  }

  @Post('install-url')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Install a plugin by downloading its .zip from a URL (SSRF-guarded)',
    description:
      'Downloads the package through the SSRF guard (host validated, connection pinned, every redirect hop re-validated, size-capped) and then runs the same validate-write-load pipeline as an upload. Only https:// URLs are accepted; append #sha256=<64 hex> to pin the expected archive digest. Requires an unscoped admin key.',
  })
  @ApiBody({
    type: InstallFromUrlDto,
    examples: {
      plain: {
        summary: 'Install from a release URL',
        value: { url: 'https://example.com/plugins/auto-reply-1.2.0.zip' },
      },
      pinned: {
        summary: 'Install with a pinned digest',
        value: {
          url: 'https://example.com/plugins/auto-reply-1.2.0.zip#sha256=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Plugin installed', type: PluginDto })
  @ApiResponse({
    status: 400,
    description: 'URL is not https, download failed, digest mismatch, or the package is invalid',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 409,
    description: 'A plugin with this id (or its directory) already exists',
    type: ApiErrorResponseDto,
  })
  async installFromUrl(@Body() dto: InstallFromUrlDto): Promise<PluginDto> {
    return await this.pluginsService.installFromUrl(dto.url);
  }

  // Declared before `:id` so `GET /plugins/catalog` is not captured by the `:id` route.
  @Get('catalog')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'List the remote plugin catalog, annotated with install state',
    description:
      'Fetches the configured remote catalog (a plugins.json array) through the SSRF guard and annotates each entry with installed / installedVersion / updateAvailable for this instance. When no catalog URL is configured the result is an empty list. Requires an unscoped admin key.',
  })
  @ApiResponse({ status: 200, description: 'Catalog entries (empty when no catalog URL is configured)' })
  @ApiResponse({ status: 400, description: 'Catalog could not be fetched or parsed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async catalog(): Promise<CatalogPlugin[]> {
    return await this.pluginsService.getCatalog();
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get plugin by ID',
    description:
      'Returns one plugin with its manifest data, status, redacted configuration, session activation, and config schema. Requires an unscoped admin key.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({ status: 200, description: 'Plugin details', type: PluginDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  findOne(@Param('id') id: string): PluginDto {
    return this.pluginsService.findOne(id);
  }

  @Post(':id/enable')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Enable a plugin',
    description:
      'Starts the plugin and records the operator decision so it is restored on boot. Enabling an already-enabled plugin is a no-op success. A lifecycle failure is reported in the 200 body as success=false with the error message, and the plugin is not marked for boot restore.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({
    status: 200,
    description: 'Enable outcome: success flag plus a message (success=false when the plugin failed to start)',
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  async enable(@Param('id') id: string): Promise<{ success: boolean; message: string }> {
    return await this.pluginsService.enable(id);
  }

  @Post(':id/disable')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Disable a plugin',
    description:
      'Stops the plugin and withdraws the boot-restore decision. Disabling a plugin that is installed but not loaded still succeeds against the registry, so reinstalling its code later does not resurrect it. A lifecycle failure is reported in the 200 body as success=false.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({ status: 200, description: 'Disable outcome: success flag plus a message' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Plugin id unknown to both the loader and the registry',
    type: ApiErrorResponseDto,
  })
  async disable(@Param('id') id: string): Promise<{ success: boolean; message: string }> {
    return await this.pluginsService.disable(id);
  }

  @Put(':id/config')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update plugin configuration',
    description:
      'Replaces the plugin base configuration. Secret fields sent back as their redaction sentinel keep their stored values, so a client can round-trip the redacted config safely. A failure is reported in the 200 body as success=false with the error message.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiBody({
    type: PluginConfigDto,
    examples: {
      update: {
        summary: 'Set config values',
        value: { config: { greeting: 'Hello! How can I help?', enabled: true } },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Update outcome: success flag plus a message' })
  @ApiResponse({
    status: 400,
    description: 'Request validation failed (config must be an object)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  updateConfig(@Param('id') id: string, @Body() configDto: PluginConfigDto): { success: boolean; message: string } {
    return this.pluginsService.updateConfig(id, configDto.config);
  }

  // The dashboard fetches this WITH the API key and injects the body as an opaque-origin sandboxed
  // iframe srcdoc. It attaches that document's response-specific nonce to inline scripts so the
  // inherited CSP allows only the isolated editor bootstrap, without enabling parent unsafe-inline.
  @Get(':id/config-ui')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Content-Security-Policy', 'sandbox')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary: "Serve a plugin's sandboxed config-UI entry HTML (for an iframe srcdoc)",
    description:
      'Returns the plugin config-editor entry HTML as text/html with a sandbox CSP, for the dashboard to inject as an opaque-origin iframe srcdoc. The entry path is confined to the plugin directory. Requires an unscoped admin key.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({ status: 200, description: 'Config UI HTML (text/html)' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Plugin not found, has no config UI, or its entry file is missing',
    type: ApiErrorResponseDto,
  })
  getConfigUi(@Param('id') id: string): string {
    return this.pluginsService.getConfigUiHtml(id);
  }

  @Put(':id/config/:sessionId')
  @RequireRole(ApiKeyRole.ADMIN)
  @ApiOperation({
    summary: 'Set a plugin config override for a specific session (empty = clear it)',
    description:
      'Sets the per-session configuration slice that overrides the base config for one session. An empty config object clears the override so the session falls back to the base config. Secret sentinels round-trip like the base config update. A session-scoped key can only set overrides for its allowed sessions.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiParam({
    name: 'sessionId',
    description: 'Session ID the override applies to',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiBody({
    type: PluginConfigDto,
    examples: {
      override: { summary: 'Session-specific greeting', value: { config: { greeting: 'Hello from the sales line!' } } },
      clear: { summary: 'Clear the override', value: { config: {} } },
    },
  })
  @ApiResponse({ status: 200, description: 'Update outcome: success flag plus a message' })
  @ApiResponse({
    status: 400,
    description: 'Plugin is global (not session-scoped), or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  updateSessionConfig(
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Body() configDto: PluginConfigDto,
  ): { success: boolean; message: string } {
    return this.pluginsService.updateSessionConfig(id, sessionId, configDto.config);
  }

  @Put(':id/sessions')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: "Set which sessions a session-scoped plugin is activated for (['*'] = all)",
    description:
      'Full replacement of the plugin active-session set: the sent list becomes the entire activation, so sessions omitted from it are deactivated. Because one call can revoke other tenants activation, only an unscoped admin key may use it.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiBody({
    type: PluginSessionsDto,
    examples: {
      all: { summary: 'Activate for every session', value: { sessions: ['*'] } },
      specific: {
        summary: 'Activate for two sessions',
        value: { sessions: ['c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3', 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3'] },
      },
      none: { summary: 'Deactivate everywhere', value: { sessions: [] } },
    },
  })
  @ApiResponse({ status: 200, description: 'Plugin session activation updated', type: PluginDto })
  @ApiResponse({
    status: 400,
    description: 'Plugin is global (not session-scoped), or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'A session-restricted key may not replace the full active set — full activation replacement requires an unrestricted key',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  updateSessions(@Param('id') id: string, @Body() dto: PluginSessionsDto): PluginDto {
    // This is a full-replacement PUT (setPluginSessions overwrites the entire activeSessions array),
    // so a scoped key must never reach it: sending [] or its own session would delete every other
    // tenant's activation. The @RequireUnscopedKey fence above enforces that before the handler runs.
    return this.pluginsService.updateSessions(id, dto.sessions);
  }

  @Post(':id/update')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update an installed plugin in place from a URL (preserves config + enabled state)',
    description:
      'Downloads and validates the new package before touching the running plugin, then swaps it in while preserving operator config and the enabled state. If loading the new version fails, the previous version is restored and reloaded. The package id must match the plugin being updated; built-in plugins cannot be updated. Requires an unscoped admin key.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiBody({
    type: InstallFromUrlDto,
    examples: {
      update: {
        summary: 'Update from a release URL',
        value: { url: 'https://example.com/plugins/auto-reply-1.3.0.zip' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Plugin updated', type: PluginDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid URL or package, package id mismatch, digest mismatch, or the plugin is built-in',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  async update(@Param('id') id: string, @Body() dto: InstallFromUrlDto): Promise<PluginDto> {
    return await this.pluginsService.updateFromUrl(id, dto.url);
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Uninstall a plugin (removes its files; built-ins are protected)',
    description:
      'Disables and unloads the plugin, then deletes its files and registry entry. Built-in plugins cannot be uninstalled. Requires an unscoped admin key.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({ status: 200, description: 'Plugin uninstalled' })
  @ApiResponse({ status: 400, description: 'Cannot uninstall (e.g. built-in)', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  async uninstall(@Param('id') id: string): Promise<{ success: boolean; message: string }> {
    return await this.pluginsService.uninstall(id);
  }

  @Get(':id/health')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Check plugin health',
    description:
      'Runs the plugin health check (inside its sandbox worker for sandboxed plugins) and reports healthy plus an optional message. An unhealthy result is still a 200.',
  })
  @ApiParam({ name: 'id', description: 'Plugin ID (from the plugin manifest)', example: 'auto-reply' })
  @ApiResponse({ status: 200, description: 'Plugin health status' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  async healthCheck(@Param('id') id: string): Promise<{ healthy: boolean; message?: string }> {
    return await this.pluginsService.healthCheck(id);
  }
}
