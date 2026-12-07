import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { RotatorService } from './rotator.service';
import { CreateRotatorPoolDto, RotatorPoolResponseDto, UpdateRotatorPoolDto } from './dto/rotator.dto';

@ApiTags('rotators')
@Controller('rotators')
export class RotatorController {
  constructor(private readonly rotatorService: RotatorService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List recipient rotator pools' })
  @ApiResponse({ status: 200, description: 'Pools visible to the caller', type: [RotatorPoolResponseDto] })
  async list(@CurrentApiKey() apiKey: ApiKey): Promise<RotatorPoolResponseDto[]> {
    return (await this.rotatorService.list(actorFromApiKey(apiKey))).map(pool =>
      RotatorPoolResponseDto.fromEntity(pool),
    );
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a recipient rotator pool' })
  @ApiResponse({ status: 201, description: 'Pool created', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid entries or duplicate pool name.' })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateRotatorPoolDto): Promise<RotatorPoolResponseDto> {
    return RotatorPoolResponseDto.fromEntity(await this.rotatorService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get one rotator pool' })
  @ApiParam({ name: 'id', description: 'Rotator pool ID' })
  @ApiResponse({ status: 200, description: 'The pool.', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 404, description: 'No such pool for this owner.' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RotatorPoolResponseDto> {
    return RotatorPoolResponseDto.fromEntity(await this.rotatorService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a rotator pool (replacing entries restarts the cycle)' })
  @ApiParam({ name: 'id', description: 'Rotator pool ID' })
  @ApiResponse({ status: 200, description: 'Updated pool.', type: RotatorPoolResponseDto })
  @ApiResponse({ status: 404, description: 'No such pool for this owner.' })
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
  @ApiOperation({ summary: 'Delete a rotator pool' })
  @ApiParam({ name: 'id', description: 'Rotator pool ID' })
  @ApiResponse({ status: 204, description: 'Pool deleted.' })
  @ApiResponse({ status: 404, description: 'No such pool for this owner.' })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.rotatorService.remove(actorFromApiKey(apiKey), id);
  }
}
