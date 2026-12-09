import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { type ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { AuditService } from '../audit/audit.service';
import { PluginLoaderService } from '../../core/plugins/plugin-loader.service';
import { InstanceExistsError, PluginInstanceService } from './plugin-instance.service';
import { ScopeBindingService } from './scope-binding.service';
import { PluginInstance } from './entities/plugin-instance.entity';
import { buildIngressUrls } from './ingress-url';
import { CreateInstanceDto, InstanceView, UpdateInstanceDto } from './dto/instance.dto';
import { sessionScopeVisible } from '../../common/security/session-scope';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

// ADMIN-only provisioning surface for per-plugin instances (e.g. one Chatwoot account). Only plugins
// that declare an ingress route AND the webhook:ingress permission can have instances; everything
// else is rejected before touching persistence.
@ApiTags('integration')
@Controller('integration/plugins/:pluginId/instances')
@RequireRole(ApiKeyRole.ADMIN)
export class IntegrationInstanceController {
  constructor(
    private readonly instances: PluginInstanceService,
    private readonly loader: PluginLoaderService,
    private readonly audit: AuditService,
    private readonly scopeBinding: ScopeBindingService,
  ) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Provision an ingress instance for a plugin',
    description:
      'Creates one provider account instance (e.g. one Chatwoot account) for an ingress-capable plugin — the plugin must declare an ingress route and the webhook:ingress permission. The instance gets its own ingress URLs, HMAC secret, and verify token, and its session scope is bound immediately. A session-scoped admin key may only bind instances to its own sessions, never to the all-sessions scope. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiBody({
    type: CreateInstanceDto,
    examples: {
      scoped: {
        summary: 'Instance bound to one session',
        value: {
          instanceId: 'chatwoot-prod-1',
          sessionScope: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
          config: { inboxId: 42 },
        },
      },
      allSessions: {
        summary: 'Instance for all sessions with a provider secret',
        value: { instanceId: 'chatwoot-prod-1', secret: 'super-secret-provider-webhook-key' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Instance created. The plaintext ingress secret and verifyToken are revealed once in this response — store them immediately (both masked on every later read).',
    type: InstanceView,
  })
  @ApiResponse({
    status: 400,
    description: 'Plugin is not ingress-capable, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or sessionScope is outside the API key allowed sessions',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Plugin not found', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'An instance with this instanceId already exists for the plugin',
    type: ApiErrorResponseDto,
  })
  async create(
    @Param('pluginId') pluginId: string,
    @Body() dto: CreateInstanceDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<InstanceView> {
    const routes = this.assertIngressCapable(pluginId);
    this.assertScopeWritable(apiKey, dto.sessionScope);
    try {
      const inst = await this.instances.create(pluginId, dto.instanceId, {
        sessionScope: dto.sessionScope,
        verifyToken: dto.verifyToken,
        secret: dto.secret,
        config: dto.config,
      });
      void this.audit.logInfo(AuditAction.INTEGRATION_INSTANCE_CREATED, {
        metadata: { pluginId, instanceId: dto.instanceId },
      });
      await this.scopeBinding.applyScopeBinding(pluginId, inst.sessionScope, inst.config ?? {}, inst.enabled);
      return this.view(inst, routes, /* reveal */ true);
    } catch (err) {
      if (err instanceof InstanceExistsError) throw new ConflictException(err.message);
      throw err;
    }
  }

  @Get()
  @ApiOperation({
    summary: 'List ingress instances for a plugin',
    description:
      'Returns the plugin instances with secrets and secret config fields masked. A session-scoped admin key only sees instances bound to its allowed sessions. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiResponse({ status: 200, description: 'Instances for the plugin (secrets masked).', type: [InstanceView] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  async list(@Param('pluginId') pluginId: string, @CurrentApiKey() apiKey?: ApiKey): Promise<InstanceView[]> {
    const routes = this.pluginRoutes(pluginId);
    const rows = await this.instances.list(pluginId);
    return rows
      .filter(r => sessionScopeVisible(apiKey?.allowedSessions, r.sessionScope))
      .map(r => this.view(r, routes, false));
  }

  @Get(':instanceId')
  @ApiOperation({
    summary: 'Get one ingress instance',
    description:
      'Returns the instance with its ingress URLs and masked secrets. An instance bound outside the calling key session scope answers the same 404 as a missing one. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiParam({ name: 'instanceId', description: 'Instance ID (unique within the plugin)', example: 'chatwoot-prod-1' })
  @ApiResponse({ status: 200, description: 'The instance (secret masked).', type: InstanceView })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Instance not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  async getOne(
    @Param('pluginId') pluginId: string,
    @Param('instanceId') instanceId: string,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<InstanceView> {
    const inst = await this.resolveVisible(pluginId, instanceId, apiKey);
    return this.view(inst, this.pluginRoutes(pluginId), false);
  }

  @Post(':instanceId/regenerate-secret')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Regenerate an instance ingress secret',
    description:
      'Mints a new HMAC secret for the instance; deliveries signed with the old secret stop verifying immediately, so update the provider configuration right away. The verify token is unchanged. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiParam({ name: 'instanceId', description: 'Instance ID (unique within the plugin)', example: 'chatwoot-prod-1' })
  @ApiResponse({
    status: 200,
    description:
      'Secret regenerated. The new plaintext secret is revealed once in this response; the verifyToken is also shown (unchanged).',
    type: InstanceView,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Instance not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  async regenerate(
    @Param('pluginId') pluginId: string,
    @Param('instanceId') instanceId: string,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<InstanceView> {
    await this.resolveVisible(pluginId, instanceId, apiKey);
    const inst = await this.instances.regenerateSecret(pluginId, instanceId);
    void this.audit.logInfo(AuditAction.INTEGRATION_INSTANCE_SECRET_REGENERATED, {
      metadata: { pluginId, instanceId },
    });
    return this.view(inst, this.pluginRoutes(pluginId), true);
  }

  @Patch(':instanceId')
  @ApiOperation({
    summary: 'Update an ingress instance (enabled, session scope, config)',
    description:
      'Partially updates the instance: enable/disable ingress, rebind the session scope, or replace the config slice. Changing the scope tears the old binding down before binding the new one, so the old session stops firing with stale config. Masked secret config values round-trip safely. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiParam({ name: 'instanceId', description: 'Instance ID (unique within the plugin)', example: 'chatwoot-prod-1' })
  @ApiBody({
    type: UpdateInstanceDto,
    examples: {
      disable: { summary: 'Disable the instance', value: { enabled: false } },
      rebind: { summary: 'Rebind to another session', value: { sessionScope: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' } },
      config: { summary: 'Update the config slice', value: { config: { inboxId: 43 } } },
    },
  })
  @ApiResponse({ status: 200, description: 'Instance updated (secret masked).', type: InstanceView })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or the new sessionScope is outside the API key allowed sessions',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Instance not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  async patch(
    @Param('pluginId') pluginId: string,
    @Param('instanceId') instanceId: string,
    @Body() dto: UpdateInstanceDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<InstanceView> {
    let inst: PluginInstance | null = await this.resolveVisible(pluginId, instanceId, apiKey);
    if (dto.sessionScope !== undefined) this.assertScopeWritable(apiKey, dto.sessionScope);
    const previousScope = inst.sessionScope;
    if (dto.enabled !== undefined) inst = await this.instances.setEnabled(pluginId, instanceId, dto.enabled);
    if (dto.sessionScope !== undefined || dto.config !== undefined) {
      inst = await this.instances.update(
        pluginId,
        instanceId,
        { sessionScope: dto.sessionScope, config: dto.config },
        this.schemaFor(pluginId),
      );
    }
    const updated = inst as PluginInstance;
    // If the bound session changed, tear down the OLD scope (incl. a wildcard/null scope) so it stops
    // firing with stale config. The new scope is (re)bound right after; teardown runs first with the new
    // scope already persisted, so the wildcard retirement check sees the current state correctly.
    if (previousScope !== updated.sessionScope) {
      await this.scopeBinding.applyScopeBinding(pluginId, previousScope, {}, false);
    }
    await this.scopeBinding.applyScopeBinding(pluginId, updated.sessionScope, updated.config ?? {}, updated.enabled);
    // Audit the successful update with the CHANGED FIELD NAMES only — never the values: a config patch
    // can carry credentials, and audit metadata is not a credential store.
    const updatedFields = (['enabled', 'sessionScope', 'config'] as const).filter(f => dto[f] !== undefined);
    void this.audit.logInfo(AuditAction.INTEGRATION_INSTANCE_UPDATED, {
      metadata: { pluginId, instanceId, updated: updatedFields },
    });
    return this.view(updated, this.pluginRoutes(pluginId), false);
  }

  @Delete(':instanceId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete an ingress instance',
    description:
      'Deletes the instance and tears down its session-scope binding; its ingress URLs stop accepting deliveries. Dead-lettered deliveries are retained and can still be redriven by an unrestricted key. Admin only.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID (must be ingress-capable)', example: 'chatwoot' })
  @ApiParam({ name: 'instanceId', description: 'Instance ID (unique within the plugin)', example: 'chatwoot-prod-1' })
  @ApiResponse({ status: 204, description: 'Instance deleted and its session scope torn down.' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient (admin required)', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Instance not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  async remove(
    @Param('pluginId') pluginId: string,
    @Param('instanceId') instanceId: string,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<void> {
    const inst = await this.resolveVisible(pluginId, instanceId, apiKey);
    const scope = inst.sessionScope;
    // Delete the row FIRST, then tear down its scope: for a wildcard/null scope the teardown lists the
    // remaining instances to decide whether to retire '*', and that check must not count this instance.
    await this.instances.remove(pluginId, instanceId);
    await this.scopeBinding.applyScopeBinding(pluginId, scope, {}, false);
    void this.audit.logInfo(AuditAction.INTEGRATION_INSTANCE_DELETED, { metadata: { pluginId, instanceId } });
  }

  // Resolve an instance the calling key may see: a session-scoped key only reaches instances bound
  // to one of its own sessions. Out-of-scope instances answer 404 (identical to a missing one) so
  // the endpoint cannot be used to probe which instances exist on other sessions.
  private async resolveVisible(pluginId: string, instanceId: string, apiKey?: ApiKey): Promise<PluginInstance> {
    const inst = await this.instances.resolve(pluginId, instanceId);
    if (!inst || !sessionScopeVisible(apiKey?.allowedSessions, inst.sessionScope)) {
      throw new NotFoundException('instance not found');
    }
    return inst;
  }

  // A scoped key may only bind an instance to a session inside its own fence — never to another
  // session, and never to the all-sessions (omitted/'*') scope.
  private assertScopeWritable(apiKey: ApiKey | undefined, sessionScope: string | null | undefined): void {
    if (!sessionScopeVisible(apiKey?.allowedSessions, sessionScope)) {
      throw new ForbiddenException("sessionScope is outside the API key's allowed sessions");
    }
  }

  // The plugin must exist AND declare ingress + the webhook:ingress permission to have instances.
  private assertIngressCapable(pluginId: string): string[] {
    const plugin = this.loader.getPlugin(pluginId);
    if (!plugin) throw new NotFoundException(`plugin ${pluginId} not found`);
    const routes = plugin.manifest.ingress?.map(r => r.route) ?? [];
    const hasPerm = (plugin.manifest.permissions ?? []).includes('webhook:ingress');
    if (routes.length === 0 || !hasPerm) {
      throw new BadRequestException(`plugin ${pluginId} is not ingress-capable`);
    }
    return routes;
  }

  // Best-effort routes for read responses; empty when the plugin is gone or non-ingress (no throw).
  private pluginRoutes(pluginId: string): string[] {
    return this.loader.getPlugin(pluginId)?.manifest.ingress?.map(r => r.route) ?? [];
  }

  // The plugin's declarative config schema, used to restore masked secrets on update (undefined when the
  // plugin is unloaded — restoreSecretConfig then fails closed).
  private schemaFor(pluginId: string) {
    return this.loader.getPlugin(pluginId)?.manifest.configSchema;
  }

  private view(inst: PluginInstance, routes: string[], reveal: boolean): InstanceView {
    const schema = this.loader.getPlugin(inst.pluginId)?.manifest.configSchema;
    // ALWAYS start from the masked view — including the one-shot reveal responses (create /
    // regenerate-secret). `reveal` unmasks ONLY the two fields documented as "revealed once" (the
    // ingress secret and the verifyToken); config fields flagged `secret` in the plugin's schema
    // stay masked at any depth on every response, so a reveal can never echo a stored credential.
    const masked = this.instances.maskedView(inst, schema);
    return {
      id: masked.id,
      pluginId: masked.pluginId,
      instanceId: masked.instanceId,
      sessionScope: masked.sessionScope,
      secret: reveal ? inst.secret : masked.secret,
      verifyToken: reveal ? inst.verifyToken : inst.verifyToken ? '***' : null,
      config: masked.config,
      enabled: masked.enabled,
      createdAt: masked.createdAt,
      updatedAt: masked.updatedAt,
      ingressUrls: buildIngressUrls(process.env.BASE_URL, inst.pluginId, inst.instanceId, routes),
    };
  }
}
