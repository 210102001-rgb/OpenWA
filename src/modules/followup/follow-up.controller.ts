import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { FollowUpService } from './follow-up.service';
import { CreateFollowUpDto, FollowUpResponseDto, RunFollowUpResponseDto, UpdateFollowUpDto } from './dto/follow-up.dto';

const UNAUTHORIZED = 'Missing or invalid API key (also revoked or expired keys, and keys used from a disallowed IP).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const FOLLOW_UP_NOT_FOUND =
  'No such follow-up visible to the caller (unknown id, another owner’s follow-up, or one on a ' +
  'session outside this key’s scope — all are the same 404).';

@ApiTags('follow-ups')
@Controller('follow-ups')
export class FollowUpController {
  constructor(private readonly followUpService: FollowUpService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List follow-ups visible to the caller, soonest due first',
    description:
      'Lists the follow-ups the caller may see — their own (admins see every owner’s), narrowed to ' +
      'the key’s session scope — ordered by due time ascending, so pending rows read as a send queue. ' +
      'Both standalone follow-ups (source "standalone") and ones attached to a unified send ' +
      '(source "send") are included.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['pending', 'sent', 'failed', 'cancelled'],
    description: 'Only follow-ups in this status',
    example: 'pending',
  })
  @ApiResponse({ status: 200, description: 'Follow-ups, soonest due first.', type: [FollowUpResponseDto] })
  @ApiResponse({
    status: 400,
    description: 'status is not one of pending, sent, failed, cancelled.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('status') status?: string): Promise<FollowUpResponseDto[]> {
    const followUps = await this.followUpService.list(actorFromApiKey(apiKey), status);
    return followUps.map(followUp => FollowUpResponseDto.fromEntity(followUp));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Schedule a follow-up message (phones or a phonebook group, after a delay)',
    description:
      'Schedules one message to be sent once, after the delay, through the bulk-send path. Targets ' +
      'are either an explicit phone list (normalized and de-duplicated on save) or a phonebook group ' +
      'whose contacts are resolved when the follow-up fires. Exactly one of delayHours/delayMinutes ' +
      'sets the delay (fractions of an hour are rounded to whole minutes; dueAt is now plus the ' +
      'delay). The message may carry {{key}} template variables filled per recipient from the ' +
      'phonebook at send time. When the send is refused (dead session, group emptied meanwhile) the ' +
      'follow-up lands in "failed" — it is not retried.',
  })
  @ApiBody({
    type: CreateFollowUpDto,
    examples: {
      remindPhones: {
        summary: 'Remind two numbers tomorrow',
        value: {
          sessionId: 'my-bot',
          phones: ['081234567890', '081298765432'],
          message: 'Halo {{name}}, pesananmu sudah siap diambil ya!',
          delayHours: 24,
        },
      },
      remindGroup: {
        summary: 'Remind a phonebook group in 30 minutes',
        value: {
          sessionId: 'my-bot',
          groupId: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
          message: 'Promo hari ini berakhir jam 21.00!',
          delayMinutes: 30,
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Follow-up scheduled (status "pending").', type: FollowUpResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Invalid follow-up: DTO validation failed, the session does not exist, both or neither of ' +
      'phones/groupId or delayHours/delayMinutes were given, the delay is outside 1–525600 minutes, ' +
      'a phone is invalid, or the phonebook group does not exist for the caller.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'The session is outside this key’s session scope, or the key lacks the operator role.',
    type: ApiErrorResponseDto,
  })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateFollowUpDto): Promise<FollowUpResponseDto> {
    return FollowUpResponseDto.fromEntity(await this.followUpService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one follow-up',
    description: 'Returns the follow-up with its targets, due time, status, and — once sent — its bulk batch id.',
  })
  @ApiParam({ name: 'id', description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The follow-up.', type: FollowUpResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FOLLOW_UP_NOT_FOUND, type: ApiErrorResponseDto })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<FollowUpResponseDto> {
    return FollowUpResponseDto.fromEntity(await this.followUpService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Edit a pending follow-up (message and/or due time)',
    description:
      'Edits a follow-up that is still pending: replace the message text, and/or move the due time ' +
      'either to an explicit dueAt or to now plus a fresh delay (exactly one of the two). A dueAt in ' +
      'the past is accepted and sends on the next scheduler tick. Targets and session cannot be ' +
      'changed — cancel and recreate instead. Sent, failed, and cancelled follow-ups are final and ' +
      'cannot be edited.',
  })
  @ApiParam({ name: 'id', description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateFollowUpDto,
    examples: {
      postpone: {
        summary: 'Postpone by two hours from now',
        value: { delayHours: 2 },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated follow-up.', type: FollowUpResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'DTO validation failed, dueAt and a delay were both given, dueAt is not a valid ISO 8601 ' +
      'datetime, or the delay is outside 1–525600 minutes.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FOLLOW_UP_NOT_FOUND, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Follow-up is no longer pending (sent, failed, or cancelled) and cannot be edited.',
    type: ApiErrorResponseDto,
  })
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
  @ApiOperation({
    summary: 'Cancel a pending follow-up (terminal rows are removed)',
    description:
      'Cancels a pending follow-up: the row is kept with status "cancelled" as the record and never ' +
      'sends. Deleting a follow-up that already reached a terminal status (sent, failed, or ' +
      'cancelled) removes the row entirely.',
  })
  @ApiParam({ name: 'id', description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Cancelled (pending) or removed (already terminal).' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FOLLOW_UP_NOT_FOUND, type: ApiErrorResponseDto })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.followUpService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/run-now')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send a pending follow-up immediately',
    description:
      'Sends a pending follow-up now instead of at its due time, through the same claim-then-send ' +
      'path the scheduler uses, so a racing scheduler tick cannot double-send it. The response ' +
      'reports the outcome: status "sent" with the bulk batchId that carried the message, or ' +
      '"failed" when the send was refused (dead session, no targets left) — a failed follow-up is ' +
      'terminal and is not retried.',
  })
  @ApiParam({ name: 'id', description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({
    status: 200,
    description: 'Execution result (sent with batchId, or failed).',
    type: RunFollowUpResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FOLLOW_UP_NOT_FOUND, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Follow-up is no longer pending (sent, failed, or cancelled) and cannot run.',
    type: ApiErrorResponseDto,
  })
  async runNow(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<RunFollowUpResponseDto> {
    const followUp = await this.followUpService.runNow(actorFromApiKey(apiKey), id);
    return { id: followUp.id, status: followUp.status, batchId: followUp.batchId };
  }
}
