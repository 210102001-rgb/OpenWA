import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { FlowService } from './flow.service';
import {
  CreateFlowDto,
  FlowResponseDto,
  SimulateFlowDto,
  SimulateFlowResponseDto,
  UpdateFlowDto,
} from './dto/flow.dto';

@ApiTags('flows')
@Controller('flows')
export class FlowController {
  constructor(private readonly flowService: FlowService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List flows visible to the caller, in trigger order' })
  @ApiQuery({ name: 'sessionId', required: false, description: 'Only flows listening on this session' })
  @ApiResponse({ status: 200, description: 'Flows', type: [FlowResponseDto] })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('sessionId') sessionId?: string): Promise<FlowResponseDto[]> {
    const flows = await this.flowService.list(actorFromApiKey(apiKey), sessionId);
    return flows.map(flow => FlowResponseDto.fromEntity(flow));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a flow (node graph validated as a whole)' })
  @ApiResponse({ status: 201, description: 'Flow created.', type: FlowResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid definition, session, rotator pool, or submission form reference.' })
  @ApiResponse({ status: 403, description: 'Session outside this key’s scope.' })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateFlowDto): Promise<FlowResponseDto> {
    return FlowResponseDto.fromEntity(await this.flowService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get one flow' })
  @ApiParam({ name: 'id', description: 'Flow ID' })
  @ApiResponse({ status: 200, description: 'The flow.', type: FlowResponseDto })
  @ApiResponse({ status: 404, description: 'No such flow visible to the caller.' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<FlowResponseDto> {
    return FlowResponseDto.fromEntity(await this.flowService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a flow (including enable/disable via enabled)' })
  @ApiParam({ name: 'id', description: 'Flow ID' })
  @ApiResponse({ status: 200, description: 'Updated flow.', type: FlowResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid definition or reference.' })
  @ApiResponse({ status: 404, description: 'No such flow visible to the caller.' })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateFlowDto,
  ): Promise<FlowResponseDto> {
    return FlowResponseDto.fromEntity(await this.flowService.update(actorFromApiKey(apiKey), id, dto));
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a flow and its in-flight runs' })
  @ApiParam({ name: 'id', description: 'Flow ID' })
  @ApiResponse({ status: 204, description: 'Flow deleted.' })
  @ApiResponse({ status: 404, description: 'No such flow visible to the caller.' })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.flowService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/simulate')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Dry-run a flow against pretend messages (no WhatsApp send, no real state)' })
  @ApiParam({ name: 'id', description: 'Flow ID' })
  @ApiResponse({
    status: 201,
    description: 'Step transcript, final variables, and run status.',
    type: SimulateFlowResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such flow visible to the caller.' })
  async simulate(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: SimulateFlowDto,
  ): Promise<SimulateFlowResponseDto> {
    return this.flowService.simulate(actorFromApiKey(apiKey), id, dto);
  }
}
