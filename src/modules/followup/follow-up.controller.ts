import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { FollowUpService } from './follow-up.service';
import { CreateFollowUpDto, FollowUpResponseDto, RunFollowUpResponseDto, UpdateFollowUpDto } from './dto/follow-up.dto';

@ApiTags('follow-ups')
@Controller('follow-ups')
export class FollowUpController {
  constructor(private readonly followUpService: FollowUpService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List follow-ups visible to the caller, soonest due first' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['pending', 'sent', 'failed', 'cancelled'],
    description: 'Filter by status',
  })
  @ApiResponse({ status: 200, description: 'Follow-ups', type: [FollowUpResponseDto] })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('status') status?: string): Promise<FollowUpResponseDto[]> {
    const followUps = await this.followUpService.list(actorFromApiKey(apiKey), status);
    return followUps.map(followUp => FollowUpResponseDto.fromEntity(followUp));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Schedule a follow-up message (phones or a phonebook group, after a delay)' })
  @ApiResponse({ status: 201, description: 'Follow-up scheduled.', type: FollowUpResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid targets, delay, session, or group.' })
  @ApiResponse({ status: 403, description: 'Session outside this key’s scope.' })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateFollowUpDto): Promise<FollowUpResponseDto> {
    return FollowUpResponseDto.fromEntity(await this.followUpService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get one follow-up' })
  @ApiParam({ name: 'id', description: 'Follow-up ID' })
  @ApiResponse({ status: 200, description: 'The follow-up.', type: FollowUpResponseDto })
  @ApiResponse({ status: 404, description: 'No such follow-up visible to the caller.' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<FollowUpResponseDto> {
    return FollowUpResponseDto.fromEntity(await this.followUpService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Edit a pending follow-up (message and/or due time)' })
  @ApiParam({ name: 'id', description: 'Follow-up ID' })
  @ApiResponse({ status: 200, description: 'Updated follow-up.', type: FollowUpResponseDto })
  @ApiResponse({ status: 404, description: 'No such follow-up visible to the caller.' })
  @ApiResponse({ status: 409, description: 'Follow-up is no longer pending.' })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateFollowUpDto,
  ): Promise<FollowUpResponseDto> {
    return FollowUpResponseDto.fromEntity(await this.followUpService.update(actorFromApiKey(apiKey), id, dto));
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a pending follow-up (terminal rows are removed)' })
  @ApiParam({ name: 'id', description: 'Follow-up ID' })
  @ApiResponse({ status: 204, description: 'Cancelled or removed.' })
  @ApiResponse({ status: 404, description: 'No such follow-up visible to the caller.' })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.followUpService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/run-now')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a pending follow-up immediately' })
  @ApiParam({ name: 'id', description: 'Follow-up ID' })
  @ApiResponse({
    status: 200,
    description: 'Execution result (sent with batchId, or failed).',
    type: RunFollowUpResponseDto,
  })
  @ApiResponse({ status: 404, description: 'No such follow-up visible to the caller.' })
  @ApiResponse({ status: 409, description: 'Follow-up is no longer pending.' })
  async runNow(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RunFollowUpResponseDto> {
    const followUp = await this.followUpService.runNow(actorFromApiKey(apiKey), id);
    return { id: followUp.id, status: followUp.status, batchId: followUp.batchId };
  }
}
