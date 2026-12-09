import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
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

const UNAUTHORIZED = 'Missing or invalid API key (also revoked or expired keys, and keys used from a disallowed IP).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const FORBIDDEN_SESSION =
  'The session is outside this key’s session scope, or the key does not have the operator role.';
const FLOW_NOT_FOUND =
  'No such flow visible to the caller (unknown id, another owner’s flow, or a flow on a session ' +
  'outside this key’s scope — all are the same 404).';
const INVALID_FLOW =
  'Invalid flow: DTO validation failed, the session does not exist, the per-session flow limit is ' +
  'reached, exitKeywords are invalid, or the definition does not validate as a whole (exactly one ' +
  'start node with a trigger, every node reachable from start, edge handles matching their source ' +
  'node type, per-node data valid) — the message lists every definition problem found. A forward ' +
  'node’s rotatorPoolId must belong to the caller and a start_submission formId must be a form of ' +
  'the same session owned by the caller.';

@ApiTags('flows')
@Controller('flows')
export class FlowController {
  constructor(private readonly flowService: FlowService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List flows visible to the caller, in trigger order',
    description:
      'Lists the flows the caller may see — their own flows (admins see every owner’s), narrowed to ' +
      'the key’s session scope when the key is session-restricted — ordered by priority ascending, ' +
      'then creation order: the order start triggers are evaluated in, where the first matching ' +
      'enabled flow runs. Filtering by a session outside the key’s scope returns an empty list, ' +
      'not an error.',
  })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Only flows listening on this session (device)',
    example: 'my-bot',
  })
  @ApiResponse({ status: 200, description: 'Flows in trigger order.', type: [FlowResponseDto] })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('sessionId') sessionId?: string): Promise<FlowResponseDto[]> {
    const flows = await this.flowService.list(actorFromApiKey(apiKey), sessionId);
    return flows.map(flow => FlowResponseDto.fromEntity(flow));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a flow (node graph validated as a whole)',
    description:
      'Creates a visual flow: a node graph (start trigger → sends, waits, conditions, delays, ' +
      'variables, forwards, AI replies, submission starts) that runs per chat while the session’s ' +
      'responseSource is "flow". The definition is validated as a whole on save — exactly one start ' +
      'node, every node reachable from it, edge handles matching their source type, and each node’s ' +
      'data valid for its type — and cross-resource references are checked with it: a forward node’s ' +
      'rotator pool must belong to the caller, and a start_submission node’s form must live on the ' +
      'same session. Exit keywords are normalized (trimmed, lowercased, de-duplicated).',
  })
  @ApiBody({
    type: CreateFlowDto,
    examples: {
      greetingFlow: {
        summary: 'Keyword trigger → ask a name → greet by name',
        value: {
          sessionId: 'my-bot',
          name: 'Menu utama',
          priority: 0,
          exitKeywords: ['batal', 'menu'],
          exitMessage: 'Baik, sampai jumpa!',
          definition: {
            nodes: [
              {
                id: 'start',
                type: 'start',
                data: { filters: { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] } },
              },
              { id: 'ask-name', type: 'send_text', data: { text: 'Halo! Siapa nama kamu?' } },
              { id: 'wait-name', type: 'wait_reply', data: { variable: 'nama' } },
              { id: 'greet', type: 'send_text', data: { text: 'Halo {{nama}}, ada yang bisa kami bantu?' } },
              { id: 'end', type: 'end', data: {} },
            ],
            edges: [
              { id: 'e1', source: 'start', target: 'ask-name' },
              { id: 'e2', source: 'ask-name', target: 'wait-name' },
              { id: 'e3', source: 'wait-name', target: 'greet' },
              { id: 'e4', source: 'greet', target: 'end' },
            ],
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Flow created.', type: FlowResponseDto })
  @ApiResponse({ status: 400, description: INVALID_FLOW, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_SESSION, type: ApiErrorResponseDto })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreateFlowDto): Promise<FlowResponseDto> {
    return FlowResponseDto.fromEntity(await this.flowService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one flow',
    description: 'Returns the flow with its full stored definition (nodes, edges, and canvas positions).',
  })
  @ApiParam({ name: 'id', description: 'Flow ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The flow.', type: FlowResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FLOW_NOT_FOUND, type: ApiErrorResponseDto })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<FlowResponseDto> {
    return FlowResponseDto.fromEntity(await this.flowService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a flow (including enable/disable via enabled)',
    description:
      'Partially updates a flow; omitted fields keep their stored values and an explicit null clears ' +
      'exitMessage. A new definition is validated as a whole exactly like on create. Moving the flow ' +
      'to another session re-checks the stored definition’s references (rotator pools, submission ' +
      'forms) against the new session even when no new definition is sent.',
  })
  @ApiParam({ name: 'id', description: 'Flow ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateFlowDto,
    examples: {
      disableFlow: {
        summary: 'Disable the flow trigger',
        value: { enabled: false },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated flow.', type: FlowResponseDto })
  @ApiResponse({ status: 400, description: INVALID_FLOW, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'The target session of a session move is outside this key’s scope, or the key lacks the operator role.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: FLOW_NOT_FOUND, type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Delete a flow and its in-flight runs',
    description:
      'Deletes the flow and clears every in-flight run parked on it, so affected senders’ next ' +
      'messages fall through to the ordinary triggers instead of resuming a deleted graph.',
  })
  @ApiParam({ name: 'id', description: 'Flow ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Flow deleted.' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FLOW_NOT_FOUND, type: ApiErrorResponseDto })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.flowService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/simulate')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Dry-run a flow against pretend messages (no WhatsApp send, no real state)',
    description:
      'Runs the stored definition against pretend user messages without sending anything to WhatsApp ' +
      'and without touching real conversation state: sends and forwards are recorded into the step ' +
      'transcript, each wait_reply consumes the next pretend message (an exit keyword ends the run), ' +
      'delays are noted and skipped over, and ai_reply nodes run the real AI pipeline in test mode ' +
      '(usage-logged with isTest=true). The first message must match the start trigger or the result ' +
      'is "not_triggered"; a run that exhausts the messages mid-wait returns "waiting" with the node ' +
      'it is parked on, and a start_submission node ends the simulation with status "submission".',
  })
  @ApiParam({ name: 'id', description: 'Flow ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: SimulateFlowDto,
    examples: {
      greetingRun: {
        summary: 'Trigger the flow, then answer its wait_reply',
        value: {
          senderName: 'Budi',
          senderPhone: '6281234567890',
          messages: [
            { from: 'user', text: 'menu' },
            { from: 'user', text: 'Budi' },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Step transcript, final variables, and run status.',
    type: SimulateFlowResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'DTO validation failed (messages must hold 1–50 pretend user messages).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FLOW_NOT_FOUND, type: ApiErrorResponseDto })
  async simulate(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: SimulateFlowDto,
  ): Promise<SimulateFlowResponseDto> {
    return this.flowService.simulate(actorFromApiKey(apiKey), id, dto);
  }
}
