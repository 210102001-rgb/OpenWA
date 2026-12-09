import { Controller, Post, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiHeader } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CurrentApiKey } from './decorators/auth.decorators';
import { ApiKey } from './entities/api-key.entity';

@ApiTags('auth')
@Controller('auth')
export class AuthValidateController {
  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate an API key',
    description:
      'Checks the credential presented in the `X-API-Key` header (or `Authorization: Bearer`) against the ' +
      'global API-key guard, including its client-IP and session-scope restrictions. On success it reports ' +
      'the credential’s role and whether it is session-scoped (`scoped`), which dashboards use to hide ' +
      'menus a scoped credential cannot reach. A missing or invalid key never reaches the handler — the ' +
      'guard answers 401 first.',
  })
  @ApiHeader({ name: 'X-API-Key', description: 'API key to validate', example: 'owa_k1_abc123...' })
  @ApiResponse({
    status: 200,
    description: 'API key is valid; the body reports `valid`, `role` and `scoped`.',
    schema: {
      type: 'object',
      properties: {
        valid: { type: 'boolean', example: true },
        role: { type: 'string', example: 'OPERATOR' },
        scoped: { type: 'boolean', example: false },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid or missing API key (also: revoked, expired, or not allowed from this client IP).',
    type: ApiErrorResponseDto,
  })
  validate(@CurrentApiKey() apiKey?: ApiKey): { valid: boolean; role?: string; scoped?: boolean } {
    // This route is behind the global API-key guard, so only a validated key reaches this handler
    // (a missing/invalid key 401s first). The guard has already verified the key — including its
    // client-IP and session-scope restrictions — and attached it to the request. Re-validating here
    // would repeat that work without the client IP, double-counting usage and, for an IP-restricted
    // key, failing closed (no IP) and wrongly reporting valid:false. So we trust the guard's result.
    // The valid:false branch is unreachable in normal operation; it's retained as defense-in-depth in
    // case the guard config ever changes, keeping the endpoint safe to expose directly.
    // `scoped` tells the dashboard whether this credential is limited to a set of sessions
    // (allowedSessions non-empty). Session-scoped users cannot reach routes fenced with
    // @RequireUnscopedKey (infrastructure, users, API-call logs, …), so the UI hides those menus
    // instead of rendering a 403 as a confusing "failed to load".
    if (!apiKey) {
      return { valid: false };
    }
    return { valid: true, role: apiKey.role, scoped: (apiKey.allowedSessions?.length ?? 0) > 0 };
  }
}
