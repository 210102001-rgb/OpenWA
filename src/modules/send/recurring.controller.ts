import { Controller, Get, Post, Patch, Delete, Param, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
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
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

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
  @ApiOperation({
    summary: 'List recurring schedules (period summary for the Send form picker)',
    description:
      "Lists the recurring schedules visible to the caller (their own; admins see every owner's) as " +
      'summaries without the replayed payload — fetch GET /recurring-schedules/{id} for the payload. ' +
      'Each summary carries nextRunAt/lastRunAt and the batch ids of the last run.',
  })
  @ApiResponse({ status: 200, description: 'Schedules visible to the caller', type: [RecurringScheduleResponseDto] })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  async list(@CurrentApiKey() apiKey: ApiKey): Promise<RecurringScheduleResponseDto[]> {
    const schedules = await this.recurringScheduleService.list(actorFromApiKey(apiKey));
    return schedules.map(schedule => toResponse(schedule, false));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a recurring schedule from a period spec + unified-send payload',
    description:
      'Creates a schedule that replays `payload` (a unified-send body) at every occurrence of the period ' +
      'spec — daily, weekly (daysOfWeek 0=Sunday…6), monthly (dayOfMonth, clamped to the month length) or ' +
      'annually (anchored on fromDate) — at timeOfDay in timezone (default Asia/Jakarta), bounded by ' +
      "fromDate/toDate. The payload is validated against the creator's scope now (sessions accessible, " +
      'targets resolvable, message valid), because the scheduler later runs it as the owner; each run ' +
      'creates one bulk batch per payload session.',
  })
  @ApiBody({
    type: CreateRecurringScheduleDto,
    examples: {
      monthlyReminder: {
        summary: 'Monthly payment reminder on the 1st at 09:00 Asia/Jakarta',
        value: {
          name: 'Pengingat tagihan bulanan',
          period: 'monthly',
          dayOfMonth: 1,
          timeOfDay: '09:00',
          timezone: 'Asia/Jakarta',
          payload: {
            sessionIds: ['my-session'],
            targetSource: 'group',
            groupId: 'b1c2d3e4-f5a6-7890-bcde-f01234567890',
            message: { source: 'input', text: 'Hi {{customer}}, status anda {{status}}' },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Schedule created with its next run computed',
    type: RecurringScheduleResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed; the period spec is invalid (bad timezone, weekly without daysOfWeek, monthly without dayOfMonth, fromDate after toDate, or no future occurrence); or the payload is not a valid in-scope unified send',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: "API key role below OPERATOR, or a payload session is outside the API key's allowedSessions scope",
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A schedule with this name already exists', type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Get a recurring schedule (including its payload)',
    description:
      "Returns one schedule with the unified-send payload it replays. Schedules are owner-scoped: another owner's schedule is a 404 (admins see all).",
  })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 200, description: 'Schedule details', type: RecurringScheduleResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Schedule not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RecurringScheduleResponseDto> {
    return toResponse(await this.recurringScheduleService.findOne(actorFromApiKey(apiKey), id), true);
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Rename or enable/disable a recurring schedule',
    description:
      'Renames the schedule and/or toggles `enabled`. Disabling stops future runs (nextRunAt clears); ' +
      're-enabling recomputes nextRunAt from now. The period spec and payload cannot be changed here — ' +
      'delete and recreate to change what a schedule sends or when.',
  })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiBody({
    type: UpdateRecurringScheduleDto,
    examples: {
      disable: { summary: 'Disable the schedule', value: { enabled: false } },
      rename: { summary: 'Rename the schedule', value: { name: 'Pengingat tagihan' } },
    },
  })
  @ApiResponse({ status: 200, description: 'Schedule updated', type: RecurringScheduleResponseDto })
  @ApiResponse({ status: 400, description: 'Validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Schedule not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A schedule with this name already exists', type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Delete a recurring schedule',
    description:
      'Deletes the schedule so it never runs again. Batches already created by past runs are unaffected and keep sending.',
  })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 204, description: 'Schedule deleted' })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Schedule not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  async delete(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.recurringScheduleService.delete(actorFromApiKey(apiKey), id);
  }

  @Post(':id/run-now')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run a recurring schedule immediately (cadence unchanged)',
    description:
      "Replays the schedule's payload right now — as the CALLER, so a session-restricted key stays inside " +
      'its own scope — and records the run (lastRunAt/lastBatchIds) without moving nextRunAt. Unlike a ' +
      'scheduled tick, a failing manual run surfaces its error to the caller instead of being recorded silently.',
  })
  @ApiParam({ name: 'id', description: 'Recurring schedule ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 200, description: 'Batch ids created by this run', type: RunRecurringScheduleResponseDto })
  @ApiResponse({
    status: 400,
    description: 'The payload could not be executed now (e.g. a session is not active or no valid targets resolve)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: "API key role below OPERATOR, or a payload session is outside the API key's allowedSessions scope",
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Schedule not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  async runNow(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RunRecurringScheduleResponseDto> {
    const actor = actorFromApiKey(apiKey);
    const schedule = await this.recurringScheduleService.findOne(actor, id);
    const batchIds = await this.recurringSchedulerService.runSchedule(schedule, new Date(), true, actor);
    return { batchIds };
  }
}
