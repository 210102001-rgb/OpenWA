import { Controller, Get, Header, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiSecurity } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { MetricsService } from './metrics.service';
import { METRICS_BEARER_SCHEME } from '../../config/swagger.config';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

/**
 * Prometheus scrape endpoint. `@Public()` bypasses the API-key guard and
 * `@SkipThrottle()` keeps a scrape interval from eating the rate-limit budget; access is
 * instead gated by METRICS_TOKEN inside the service (disabled-by-default).
 */
@ApiTags('metrics')
@Controller('metrics')
@Public()
@SkipThrottle()
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get()
  @ApiOperation({
    summary: 'Prometheus metrics (requires METRICS_TOKEN bearer)',
    description:
      'Serves Prometheus exposition text (text/plain, no-store) for scraping. This route bypasses the API-key guard and the rate limiter; access is gated by the METRICS_TOKEN bearer scheme instead. The endpoint is disabled by default: with no METRICS_TOKEN configured it answers 404 as if it did not exist.',
  })
  @ApiSecurity(METRICS_BEARER_SCHEME)
  @ApiResponse({ status: 200, description: 'Prometheus exposition text' })
  @ApiResponse({
    status: 401,
    description: 'METRICS_TOKEN is configured but the bearer credential is missing or wrong',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Metrics endpoint is disabled (METRICS_TOKEN unset)',
    type: ApiErrorResponseDto,
  })
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  // @Req (not @Headers('authorization')) so the OpenAPI op doesn't sprout a spurious required
  // `authorization` header parameter — the bearer is expressed via the security scheme above.
  async scrape(@Req() req: Request): Promise<string> {
    this.metricsService.assertScrapeAuthorized(req.headers.authorization);
    return this.metricsService.render();
  }
}
