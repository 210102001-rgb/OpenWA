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
  @ApiProperty()
  @ToStrictNumber()
  @IsNumber()
  x!: number;

  @ApiProperty()
  @ToStrictNumber()
  @IsNumber()
  y!: number;
}

export class FlowNodeDto {
  @ApiProperty({ description: 'Unique node id within the definition', maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  id!: string;

  @ApiProperty({ enum: [...FLOW_NODE_TYPES] })
  @IsIn([...FLOW_NODE_TYPES])
  type!: string;

  @ApiPropertyOptional({ description: 'Canvas position (stored, not executed)', type: FlowNodePositionDto })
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
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class FlowEdgeDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  id!: string;

  @ApiProperty({ description: 'Source node id' })
  @IsString()
  @Matches(NON_BLANK)
  source!: string;

  @ApiProperty({ description: 'Target node id' })
  @IsString()
  @Matches(NON_BLANK)
  target!: string;

  @ApiPropertyOptional({
    description: "Branch handle: 'true'/'false' from condition, 'timeout' from wait_reply, absent/'default' otherwise",
    maxLength: 20,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sourceHandle?: string;
}

export class FlowDefinitionDto {
  @ApiProperty({ type: [FlowNodeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(FLOW_MAX_NODES)
  @ValidateNested({ each: true })
  @Type(() => FlowNodeDto)
  nodes!: FlowNodeDto[];

  @ApiProperty({ type: [FlowEdgeDto] })
  @IsArray()
  @ArrayMaxSize(FLOW_MAX_EDGES)
  @ValidateNested({ each: true })
  @Type(() => FlowEdgeDto)
  edges!: FlowEdgeDto[];
}

export class CreateFlowDto {
  @ApiProperty({ description: 'Session (device) the flow listens on' })
  @IsString()
  @Matches(NON_BLANK)
  sessionId!: string;

  @ApiProperty({ description: 'Flow name', example: 'Menu utama', maxLength: 100 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: 'Whether the flow trigger is active', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Trigger order within the session (lower first, creation order breaks ties)',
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
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  exitMessage?: string | null;

  @ApiProperty({ description: 'Node graph; validated as a whole on save', type: FlowDefinitionDto })
  @ValidateNested()
  @Type(() => FlowDefinitionDto)
  definition!: FlowDefinitionDto;
}

export class UpdateFlowDto {
  @ApiPropertyOptional({ description: 'Session (device) the flow listens on' })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Flow name', maxLength: 100 })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Enable/disable the flow trigger' })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Trigger order within the session', minimum: -1000, maximum: 1000 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(-1000)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({ description: 'Words that end an in-flight run', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  exitKeywords?: string[];

  @ApiPropertyOptional({
    description: 'Exit message; send null to clear',
    nullable: true,
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  exitMessage?: string | null;

  @ApiPropertyOptional({ description: 'Node graph; validated as a whole on save', type: FlowDefinitionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowDefinitionDto)
  definition?: FlowDefinitionDto;
}

export class FlowResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sessionId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty()
  priority!: number;

  @ApiProperty({ type: [String] })
  exitKeywords!: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  exitMessage!: string | null;

  @ApiProperty({ type: FlowDefinitionDto })
  definition!: FlowDefinitionDto;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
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
  @ApiProperty({ enum: ['user'], default: 'user' })
  @IsIn(['user'])
  from!: 'user';

  @ApiProperty({ description: 'Pretend user message text', maxLength: 4000 })
  @IsString()
  @MaxLength(4000)
  text!: string;

  @ApiPropertyOptional({ description: 'Pretend poll choice carried by this message', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  pollChoice?: string;
}

export class SimulateFlowDto {
  @ApiProperty({
    description: 'Pretend user messages in order; the first must match the start trigger',
    type: [SimulateFlowMessageDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SimulateFlowMessageDto)
  messages!: SimulateFlowMessageDto[];

  @ApiPropertyOptional({ description: 'Pretend sender name (the {name} variable)', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  senderName?: string;

  @ApiPropertyOptional({ description: 'Pretend sender phone (the {sender} variable)', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  senderPhone?: string;
}

export class FlowStepDto {
  @ApiProperty()
  nodeId!: string;

  @ApiProperty()
  type!: string;

  @ApiProperty()
  action!: string;

  @ApiProperty()
  detail!: string;
}

export class SimulateFlowResponseDto {
  @ApiProperty({ enum: ['completed', 'waiting', 'not_triggered', 'loop_guard', 'submission'] })
  status!: string;

  @ApiProperty({ type: [FlowStepDto] })
  steps!: FlowStepDto[];

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  variables!: Record<string, string>;

  @ApiPropertyOptional({ description: 'Node the run is parked on when status is waiting' })
  waitingNodeId?: string;
}
