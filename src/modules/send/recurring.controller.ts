import { Controller, Get, Post, Patch, Delete, Param, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { RecurringScheduleService } from './recurring-schedule.service';
import { RecurringSchedulerService } from './recurring-scheduler.service';
import { UnifiedSendService } from './unified-send.service';
import { RecurringSchedule } from './entities/recurring-schedule.entity';
import {
  CreateRecurringScheduleDto,
  UpdateRecurringScheduleDto,
  RecurringScheduleResponseDto,
  RunRecurringScheduleResponseDto,
} from './dto/send.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';

function toResponse(schedule: RecurringSchedule, includePayload: boolean): RecurringScheduleResponseDto {
  return {
    id: schedule.id,
    name: schedule.name,
    period: schedule.period,
    daysOfWeek: schedule.daysOfWeek,
    dayOfMonth: schedule.dayOfMonth,
    timeOfDay: schedule.timeOfDay,
    timezone: schedule.timezone,
    fromDate: schedule.fromDate,
    toDate: schedule.toDate,
    ...(includePayload ? { payload: schedule.payload } : {}),
    enabled: schedule.enabled,
    nextRunAt: schedule.nextRunAt ? schedule.nextRunAt.toISOString() : null,
    lastRunAt: schedule.lastRunAt ? schedule.lastRunAt.toISOString() : null,
    lastBatchIds: schedule.lastBatchIds ?? [],
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
  };
}

@ApiTags('recurring-schedules')
@Controller('recurring-schedules')
export class RecurringScheduleController {
  constructor(
    private readonly recurringScheduleService: RecurringScheduleService,
    private readonly recurringSchedulerService: RecurringSchedulerService,
    private readonly unifiedSendService: UnifiedSendService,
  ) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List recurring schedules (period summary for the Send form picker)' })
  @ApiResponse({ status: 200, description: 'Schedules visible to the caller', type: [RecurringScheduleResponseDto] })
  async list(@CurrentApiKey() apiKey: ApiKey): Promise<RecurringScheduleResponseDto[]> {
    const schedules = await this.recurringScheduleService.list(actorFromApiKey(apiKey));
    return schedules.map(schedule => toResponse(schedule, false));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a recurring schedule from a period spec + unified-send payload' })
  @ApiResponse({
    status: 201,
    description: 'Schedule created with its next run computed',
    type: RecurringScheduleResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A schedule with this name already exists' })
  async create(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateRecurringScheduleDto,
  ): Promise<RecurringScheduleResponseDto> {
    const { payload, ...spec } = dto;
    const actor = actorFromApiKey(apiKey);
    // The scheduler later runs this payload as the owner, so creation must prove the payload is
    // inside the CREATOR's scope now (sessions accessible, targets resolvable, message valid).
    await this.unifiedSendService.validatePayload(payload as unknown as Record<string, unknown>, actor);
    const schedule = await this.recurringScheduleService.create(
      actor,
      spec,
      payload as unknown as Record<string, unknown>,
    );
    return toResponse(schedule, true);
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get a recurring schedule (including its payload)' })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID' })
  @ApiResponse({ status: 200, description: 'Schedule details', type: RecurringScheduleResponseDto })
  @ApiResponse({ status: 404, description: 'Schedule not found' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RecurringScheduleResponseDto> {
    return toResponse(await this.recurringScheduleService.findOne(actorFromApiKey(apiKey), id), true);
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Rename or enable/disable a recurring schedule' })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID' })
  @ApiResponse({ status: 200, description: 'Schedule updated', type: RecurringScheduleResponseDto })
  @ApiResponse({ status: 404, description: 'Schedule not found' })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateRecurringScheduleDto,
  ): Promise<RecurringScheduleResponseDto> {
    return toResponse(await this.recurringScheduleService.update(actorFromApiKey(apiKey), id, dto), true);
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a recurring schedule' })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID' })
  @ApiResponse({ status: 204, description: 'Schedule deleted' })
  @ApiResponse({ status: 404, description: 'Schedule not found' })
  async delete(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.recurringScheduleService.delete(actorFromApiKey(apiKey), id);
  }

  @Post(':id/run-now')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run a recurring schedule immediately (cadence unchanged)' })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID' })
  @ApiResponse({ status: 200, description: 'Batch ids created by this run', type: RunRecurringScheduleResponseDto })
  @ApiResponse({ status: 404, description: 'Schedule not found' })
  async runNow(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RunRecurringScheduleResponseDto> {
    const actor = actorFromApiKey(apiKey);
    const schedule = await this.recurringScheduleService.findOne(actor, id);
    const batchIds = await this.recurringSchedulerService.runSchedule(schedule, new Date(), true, actor);
    return { batchIds };
  }
}
