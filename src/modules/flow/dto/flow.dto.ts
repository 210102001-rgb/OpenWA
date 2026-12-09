import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { Flow } from '../entities/flow.entity';
import { FLOW_MAX_EDGES, FLOW_MAX_NODES, FLOW_NODE_TYPES } from '../flow-types';

const NON_BLANK = /\S/;

export class FlowNodePositionDto {
  @ApiProperty({ description: 'Canvas X coordinate (stored for the editor, not executed)', example: 120 })
  @ToStrictNumber()
  @IsNumber()
  x!: number;

  @ApiProperty({ description: 'Canvas Y coordinate (stored for the editor, not executed)', example: 80 })
  @ToStrictNumber()
  @IsNumber()
  y!: number;
}

export class FlowNodeDto {
  @ApiProperty({ description: 'Unique node id within the definition', example: 'ask-name', maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  id!: string;

  @ApiProperty({
    description:
      'Node type. start triggers the run; send_text/send_poll message the sender; wait_reply parks ' +
      'the run for the next message; condition branches on a variable, keyword filters, or a poll ' +
      'choice; delay pauses; set_variable writes a variable; forward sends a summary onward; ' +
      'ai_reply answers through the AI pipeline; start_submission hands the chat to a submission ' +
      'form; end finishes the run.',
    enum: [...FLOW_NODE_TYPES],
    example: 'send_text',
  })
  @IsIn([...FLOW_NODE_TYPES])
  type!: string;

  @ApiPropertyOptional({
    description: 'Canvas position (stored, not executed)',
    type: FlowNodePositionDto,
    example: { x: 120, y: 80 },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowNodePositionDto)
  position?: FlowNodePositionDto;

  @ApiPropertyOptional({
    description:
      'Per-type data bag, validated as a whole on save. start: {anyMessage?, filters?}; send_text: {text}; ' +
      'send_poll: {name, options[2–12], allowMultipleAnswers?}; wait_reply: {variable, timeoutMinutes?}; ' +
      'condition: {kind: variable|keyword|poll_choice, variable?, operator?, value?, filters?, caseSensitive?}; ' +
      'delay: {seconds}; set_variable: {variable, value}; forward: {recipients?, rotatorPoolId?}; ' +
      'ai_reply: {questionVariable?, outputVariable?}; start_submission: {formId}; end: {}. ' +
      'The start/condition `filters` value uses the webhook filter shape: ' +
      '{ conditions: [{ field: "body", operator: "contains", value: "harga" }] } — `conditions` is an ' +
      'ARRAY of { field, operator, value } objects, not a per-field map like { body: { contains: [...] } }. ' +
      'A start node needs anyMessage: true or at least one filter condition.',
    type: 'object',
    additionalProperties: true,
    example: { text: 'Halo {{name}}! Siapa nama kamu?' },
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class FlowEdgeDto {
  @ApiProperty({ description: 'Unique edge id within the definition', example: 'e1', maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  id!: string;

  @ApiProperty({ description: 'Source node id (the node the edge leaves)', example: 'start' })
  @IsString()
  @Matches(NON_BLANK)
  source!: string;

  @ApiProperty({ description: 'Target node id (the node the edge enters; never the start node)', example: 'ask-name' })
  @IsString()
  @Matches(NON_BLANK)
  target!: string;

  @ApiPropertyOptional({
    description: "Branch handle: 'true'/'false' from condition, 'timeout' from wait_reply, absent/'default' otherwise",
    example: 'true',
    maxLength: 20,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sourceHandle?: string;
}

export class FlowDefinitionDto {
  @ApiProperty({
    description: 'Nodes of the graph (1–100; exactly one start node, every node reachable from it)',
    type: [FlowNodeDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(FLOW_MAX_NODES)
  @ValidateNested({ each: true })
  @Type(() => FlowNodeDto)
  nodes!: FlowNodeDto[];

  @ApiProperty({
    description:
      'Edges routing between nodes (at most 200). A condition node needs exactly one true and one ' +
      'false edge; a wait_reply needs exactly one default (reply) edge and may add one timeout edge; ' +
      'the start node needs exactly one outgoing edge.',
    type: [FlowEdgeDto],
  })
  @IsArray()
  @ArrayMaxSize(FLOW_MAX_EDGES)
  @ValidateNested({ each: true })
  @Type(() => FlowEdgeDto)
  edges!: FlowEdgeDto[];
}

export class CreateFlowDto {
  @ApiProperty({ description: 'Session (device) the flow listens on', example: 'my-bot' })
  @IsString()
  @Matches(NON_BLANK)
  sessionId!: string;

  @ApiProperty({ description: 'Flow name', example: 'Menu utama', maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: 'Whether the flow trigger is active', default: true, example: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Trigger order within the session (lower first, creation order breaks ties)',
    example: 0,
    default: 0,
    minimum: -1000,
    maximum: 1000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(-1000)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({
    description: 'Words that end an in-flight run (case-insensitive exact match)',
    type: [String],
    example: ['batal', 'menu'],
    default: ['batal', 'menu'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  exitKeywords?: string[];

  @ApiPropertyOptional({
    description: 'Message sent when a sender exits via an exit keyword',
    example: 'Baik, sampai jumpa!',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  exitMessage?: string | null;

  @ApiProperty({
    description: 'Node graph; validated as a whole on save',
    type: FlowDefinitionDto,
    example: {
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
  })
  @ValidateNested()
  @Type(() => FlowDefinitionDto)
  definition!: FlowDefinitionDto;
}

export class UpdateFlowDto {
  @ApiPropertyOptional({
    description: 'Session (device) the flow listens on; moving re-checks definition references',
    example: 'my-bot',
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Flow name', example: 'Menu utama', maxLength: 100 })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Enable/disable the flow trigger', example: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Trigger order within the session (lower first, creation order breaks ties)',
    example: 10,
    minimum: -1000,
    maximum: 1000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(-1000)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({
    description: 'Words that end an in-flight run (case-insensitive exact match; normalized on save)',
    type: [String],
    example: ['batal', 'menu'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  exitKeywords?: string[];

  @ApiPropertyOptional({
    description: 'Exit message sent when a sender exits via an exit keyword; send null to clear',
    example: 'Baik, sampai jumpa!',
    nullable: true,
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  exitMessage?: string | null;

  @ApiPropertyOptional({
    description: 'Node graph; validated as a whole on save',
    type: FlowDefinitionDto,
    example: {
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
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowDefinitionDto)
  definition?: FlowDefinitionDto;
}

export class FlowResponseDto {
  @ApiProperty({ description: 'Flow ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({ description: 'Session (device) the flow listens on', example: 'my-bot' })
  sessionId!: string;

  @ApiProperty({ description: 'Flow name', example: 'Menu utama' })
  name!: string;

  @ApiProperty({ description: 'Whether the flow trigger is active', example: true })
  enabled!: boolean;

  @ApiProperty({
    description: 'Trigger order within the session (lower first, creation order breaks ties)',
    example: 0,
  })
  priority!: number;

  @ApiProperty({
    description: 'Words that end an in-flight run (stored normalized: trimmed and lowercased)',
    type: [String],
    example: ['batal', 'menu'],
  })
  exitKeywords!: string[];

  @ApiPropertyOptional({
    description: 'Message sent when a sender exits via an exit keyword',
    type: String,
    nullable: true,
    example: 'Baik, sampai jumpa!',
  })
  exitMessage!: string | null;

  @ApiProperty({ description: 'The stored node graph (normalized on save)', type: FlowDefinitionDto })
  definition!: FlowDefinitionDto;

  @ApiProperty({ description: 'When the flow was created (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the flow was last updated (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
  updatedAt!: Date;

  static fromEntity(flow: Flow): FlowResponseDto {
    return {
      id: flow.id,
      sessionId: flow.sessionId,
      name: flow.name,
      enabled: flow.enabled,
      priority: flow.priority,
      exitKeywords: flow.exitKeywords,
      exitMessage: flow.exitMessage,
      definition: flow.definition,
      createdAt: flow.createdAt,
      updatedAt: flow.updatedAt,
    };
  }
}

export class SimulateFlowMessageDto {
  @ApiProperty({
    description: 'Always "user": simulations only feed pretend inbound messages',
    enum: ['user'],
    default: 'user',
    example: 'user',
  })
  @IsIn(['user'])
  from!: 'user';

  @ApiProperty({ description: 'Pretend user message text', example: 'menu', maxLength: 4000 })
  @IsString()
  @MaxLength(4000)
  text!: string;

  @ApiPropertyOptional({
    description:
      'Pretend poll choice carried by this message (read by poll_choice conditions; also stored as the pollChoice variable)',
    example: 'Puas',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  pollChoice?: string;
}

export class SimulateFlowDto {
  @ApiProperty({
    description:
      'Pretend user messages in order (1–50). The first must match the start trigger; each later ' +
      'message answers the wait_reply the run is parked on, and a message equal to an exit keyword ' +
      'ends the run instead.',
    type: [SimulateFlowMessageDto],
    example: [
      { from: 'user', text: 'menu' },
      { from: 'user', text: 'Budi' },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SimulateFlowMessageDto)
  messages!: SimulateFlowMessageDto[];

  @ApiPropertyOptional({
    description: 'Pretend sender name (the {{name}} variable; defaults to "Pengguna Uji")',
    example: 'Budi',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  senderName?: string;

  @ApiPropertyOptional({
    description: 'Pretend sender phone (the {{sender}} variable; non-digits are stripped, defaults to 628000000000)',
    example: '6281234567890',
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  senderPhone?: string;
}

export class FlowStepDto {
  @ApiProperty({ description: 'Node this step executed', example: 'ask-name' })
  nodeId!: string;

  @ApiProperty({ description: 'Type of the executed node', example: 'send_text' })
  type!: string;

  @ApiProperty({
    description:
      'What the step did: trigger, send_text, send_poll, wait_reply, reply_received, exit_keyword, ' +
      'condition, delay, set_variable, forward, ai_reply, start_submission, end (send_failed, ' +
      'missing_node, and loop_guard mark guarded stops)',
    example: 'send_text',
  })
  action!: string;

  @ApiProperty({
    description: 'Human-readable step detail (sent text, captured value, branch taken)',
    example: 'Halo! Siapa nama kamu?',
  })
  detail!: string;
}

export class SimulateFlowResponseDto {
  @ApiProperty({
    description:
      'How the simulation ended: completed (ran to an end or an exit keyword), waiting (messages ran ' +
      'out mid-wait), not_triggered (first message did not match the start trigger), loop_guard (step ' +
      'cap hit), submission (a start_submission node handed off to a form).',
    enum: ['completed', 'waiting', 'not_triggered', 'loop_guard', 'submission'],
    example: 'completed',
  })
  status!: string;

  @ApiProperty({ description: 'Executed steps in order (the transcript of the dry run)', type: [FlowStepDto] })
  steps!: FlowStepDto[];

  @ApiProperty({
    description: 'Final variable values (wait_reply captures, set_variable writes, pollChoice)',
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { nama: 'Budi' },
  })
  variables!: Record<string, string>;

  @ApiPropertyOptional({
    description: 'Node the run is parked on when status is waiting (absent otherwise)',
    example: 'wait-name',
  })
  waitingNodeId?: string;
}
