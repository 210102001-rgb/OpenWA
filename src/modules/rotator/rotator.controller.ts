import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { RotatorService } from './rotator.service';
import { CreateRotatorPoolDto, RotatorPoolResponseDto, UpdateRotatorPoolDto } from './dto/rotator.dto';

const UNAUTHORIZED = 'Missing or invalid API key (also revoked or expired keys, and keys used from a disallowed IP).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const POOL_NOT_FOUND = 'No such pool for this owner (unknown id or another owner’s pool — the same 404).';
const INVALID_POOL =
  'Invalid pool: DTO validation failed, entries are empty or exceed 100, an entry phone is invalid ' +
  'or duplicates an earlier entry after normalization, an entry weight is outside 1–1000, or a pool ' +
  'with this name already exists for the owner.';

@ApiTags('rotators')
@Controller('rotators')
export class RotatorController {
  constructor(private readonly rotatorService: RotatorService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List recipient rotator pools',
    description:
      'Lists the rotator pools visible to the caller — their own pools (admins see every owner’s) — ' +
      'in creation order. Pools are the weighted recipient lists that autoreply forwarding, flow ' +
      'forward nodes, and AI fallback forwarding draw their next recipient from.',
  })
  @ApiResponse({ status: 200, description: 'Pools visible to the caller.', type: [RotatorPoolResponseDto] })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async list(@CurrentApiKey() apiKey: ApiKey): Promise<RotatorPoolResponseDto[]> {
    return (await this.rotatorService.list(actorFromApiKey(apiKey))).map(pool =>
      RotatorPoolResponseDto.fromEntity(pool),
    );
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a recipient rotator pool',
    description:
      'Creates a weighted recipient pool owned by the caller. Entry phones are normalized to ' +
      'international digits and must stay unique after normalization; each entry’s weight is its ' +
      'relative share of picks. In "full" cycle mode picks follow a smooth weighted round-robin — ' +
      'every entry is served in exact proportion over one cycle of sum-of-weights picks — while ' +
      '"partial" makes an independent weighted-random pick per draw. Pool names are unique per owner.',
  })
  @ApiBody({
    type: CreateRotatorPoolDto,
    examples: {
      csRotation: {
        summary: 'Two CS numbers sharing forwards 2:1',
        value: {
          name: 'CS rotation',
          cycleMode: 'full',
          entries: [
            { phone: '081234567890', weight: 2, label: 'CS pagi' },
            { phone: '081298765432', weight: 1, label: 'CS sore' },
          ],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Pool created.', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 400, description: INVALID_POOL, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateRotatorPoolDto): Promise<RotatorPoolResponseDto> {
    return RotatorPoolResponseDto.fromEntity(await this.rotatorService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one rotator pool',
    description: 'Returns the pool with its normalized entries, weights, labels, and cycle mode.',
  })
  @ApiParam({ name: 'id', description: 'Rotator pool ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The pool.', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: POOL_NOT_FOUND, type: ApiErrorResponseDto })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RotatorPoolResponseDto> {
    return RotatorPoolResponseDto.fromEntity(await this.rotatorService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a rotator pool (replacing entries restarts the cycle)',
    description:
      'Partially updates a pool: rename it, switch the cycle mode, and/or replace the entry list. ' +
      'Replacing the entries restarts the rotation cycle from scratch (the running weights are ' +
      'positional), while renaming or switching the mode keeps the cycle position. New entries are ' +
      'validated and normalized exactly like on create.',
  })
  @ApiParam({ name: 'id', description: 'Rotator pool ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateRotatorPoolDto,
    examples: {
      switchMode: {
        summary: 'Switch to weighted-random picks without touching the entries',
        value: { cycleMode: 'partial' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated pool.', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 400, description: INVALID_POOL, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: POOL_NOT_FOUND, type: ApiErrorResponseDto })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateRotatorPoolDto,
  ): Promise<RotatorPoolResponseDto> {
    return RotatorPoolResponseDto.fromEntity(await this.rotatorService.update(actorFromApiKey(apiKey), id, dto));
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a rotator pool',
    description:
      'Deletes the pool. Rules, flows, or AI configs still referencing it keep the dangling id: ' +
      'their next forward simply skips the rotator pick instead of failing, and editing them ' +
      're-validates the reference.',
  })
  @ApiParam({ name: 'id', description: 'Rotator pool ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Pool deleted.' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: POOL_NOT_FOUND, type: ApiErrorResponseDto })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.rotatorService.remove(actorFromApiKey(apiKey), id);
  }
}
