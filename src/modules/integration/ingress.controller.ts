import { All, Controller, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiOkResponse, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { IngressService } from './ingress.service';
import { InstanceThrottlerGuard } from './instance-throttler.guard';

// @Public so the global ApiKeyGuard early-returns (providers can't present an API key), but NOT
// @SkipThrottle — the global IP throttle stays as a coarse guard (per-instance fairness is P1).
// The provider body is read as RAW bytes from req.rawBody (stashed by the json() verify callback in
// main.ts) — it is intentionally NOT DTO-bound, so the global ValidationPipe never 400s on the
// provider's unknown keys, and the exact signed bytes reach the HMAC verifier.
@ApiTags('integration')
@Public()
@Controller('ingress')
export class IngressController {
  constructor(private readonly ingress: IngressService) {}

  // Express 5 (path-to-regexp v8) has no bare `*` — Nest's route converter rewrites it to the named
  // wildcard `*path`, so the trailing segments land in req.params.path (an array), not req.params[0].
  //
  // InstanceThrottlerGuard runs IN ADDITION to the global per-IP ProxyAwareThrottlerGuard (an
  // APP_GUARD, so it still applies here) — two independent buckets, keyed differently, both enforced.
  // Its limit/ttl (INGRESS_INSTANCE_LIMIT / INGRESS_INSTANCE_TTL) are read directly by the guard
  // itself, NOT via @Throttle: @Throttle metadata is reflected on the route and read by every
  // ThrottlerGuard subclass that walks a tier of that name, including the global per-IP guard — so a
  // route-level override here would silently retarget the global guard's tolerance too. See
  // InstanceThrottlerGuard's onModuleInit for how it keeps its tier fully independent.
  @UseGuards(InstanceThrottlerGuard)
  @All(':pluginId/:instanceId/*path')
  @ApiOperation({
    summary: 'Receive a provider webhook delivery for a plugin instance (public, signature-verified)',
    description:
      'Public ingress endpoint providers POST deliveries to (no API key — providers cannot present one). The first path segment after the instance id selects the plugin-declared route; the raw body is verified against the instance HMAC secret exactly as received, deduplicated persist-before-ack, and queued for async plugin processing. GET requests on a route with a challenge handshake answer the provider verification echo host-side. Responses are plain text, not the standard JSON error shape. Rate-limited per instance and per IP.',
  })
  @ApiParam({ name: 'pluginId', description: 'Plugin ID that owns the instance', example: 'chatwoot' })
  @ApiParam({ name: 'instanceId', description: 'Provisioned instance ID', example: 'chatwoot-prod-1' })
  @ApiParam({
    name: 'path',
    description: 'Plugin-declared ingress route segment (further segments are ignored beyond route selection)',
    example: 'webhook',
  })
  @ApiBody({
    description:
      'Raw provider payload, verified byte-for-byte against the instance signature scheme. Not DTO-bound: unknown provider fields are accepted.',
    schema: {
      type: 'object',
      additionalProperties: true,
      example: { event: 'message.received', data: { from: '6281234567890', text: 'Halo' } },
    },
  })
  @ApiOkResponse({
    description:
      'GET verification challenge echo, or a duplicate delivery already persisted (idempotent re-delivery). Not the primary success path — see 202.',
  })
  @ApiResponse({
    status: 202,
    description: 'Webhook accepted and queued for async plugin processing (the primary success path).',
  })
  @ApiResponse({ status: 401, description: 'Signature verification failed (missing, stale, or wrong secret).' })
  @ApiResponse({ status: 403, description: 'GET verification challenge failed (verifyToken mismatch).' })
  @ApiResponse({
    status: 404,
    description: 'Unknown pluginId/instanceId, a disabled instance, or no route claimed by the plugin.',
  })
  @ApiResponse({ status: 413, description: 'Request body exceeds the route maxBodyBytes limit.' })
  @ApiResponse({
    status: 503,
    description:
      'Host-side preflight rejected the delivery (e.g. the bound session has no live engine); the provider may retry.',
  })
  @ApiResponse({ status: 429, description: 'Per-instance rate limit exceeded (INGRESS_INSTANCE_LIMIT).' })
  async receive(
    @Param('pluginId') pluginId: string,
    @Param('instanceId') instanceId: string,
    @Query() query: Record<string, string>,
    @Req() req: Request & { rawBody?: Buffer },
    @Res() res: Response,
  ): Promise<void> {
    const wildcard = (req.params as Record<string, string | string[] | undefined>).path;
    const segments = Array.isArray(wildcard)
      ? wildcard
      : typeof wildcard === 'string'
        ? wildcard.split('/').filter(Boolean)
        : [];
    const route = segments[0] ?? '';
    const headers: Record<string, string> = Object.fromEntries(
      Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(',') : String(v ?? '')]),
    );
    const rawBody = req.rawBody?.toString('utf8') ?? '';
    const result = await this.ingress.handle({
      pluginId,
      instanceId,
      route,
      method: req.method,
      headers,
      query,
      rawBody,
    });
    if (result.headers) res.set(result.headers);
    res.status(result.status).send(result.body ?? '');
  }
}
