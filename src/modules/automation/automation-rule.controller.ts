import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { AutomationRulesService } from './automation-rules.service';
import { AutomationRuleResponseDto, CreateAutomationRuleDto, UpdateAutomationRuleDto } from './dto/automation-rule.dto';

const UNAUTHORIZED =
  'Missing or invalid API key (also revoked or expired keys, keys used from a disallowed IP, ' +
  'and session-scoped keys that are not authorized for this session).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const RULE_NOT_FOUND = 'No such rule in this session (a rule id from another session is the same 404).';
const INVALID_RULE =
  'Invalid rule: DTO validation failed, or the response configuration does not validate as a whole ' +
  '(text rule without replyText/quickReplyId, poll without a name or 2–12 non-empty options, poll ' +
  'carrying chaining or a quickReplyId, unknown quick reply or chaining target in this session, ' +
  'chaining entry without replyText/targetRuleId or targeting the rule itself, unowned rotator pool, ' +
  'invalid forward number, or the per-session rule limit is reached).';

@ApiTags('automation')
@Controller('sessions/:sessionId/automation-rules')
export class AutomationRuleController {
  constructor(private readonly automationRules: AutomationRulesService) {}

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create an autoreply rule',
    description:
      'Creates one single-message autoreply rule on the session. Inbound messages are matched against ' +
      'the session’s enabled rules in creation order and the first match answers — with text (the rule’s ' +
      'replyText, or the referenced quick reply’s current text) or a poll — then forwards the inbound ' +
      'message to forwardTo plus one rotator pick, and opens the chaining menu when one is configured. ' +
      'Rules only answer while the session’s responseSource is "autoreply"; omitted conditions match ' +
      'every inbound message. The response configuration is validated as a whole before anything is ' +
      'saved, and forward numbers are normalized and de-duplicated.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session (device) the rule listens on', example: 'my-bot' })
  @ApiBody({
    type: CreateAutomationRuleDto,
    examples: {
      textRule: {
        summary: 'Keyword text reply with a chaining menu',
        value: {
          name: 'Price enquiry',
          conditions: { conditions: [{ field: 'body', operator: 'contains', value: 'harga' }] },
          replyText: 'Halo {{name}}! Mau lihat apa?\n{choices}',
          cooldownSeconds: 60,
          chaining: {
            choices: [
              { label: 'Katalog', replyText: 'Katalog kami: https://example.com/katalog' },
              { label: 'Hubungi admin', replyText: 'Admin akan membalas sebentar lagi.' },
            ],
          },
        },
      },
      pollRule: {
        summary: 'Poll reply (poll rules cannot carry chaining or a quickReplyId)',
        value: {
          name: 'Satisfaction poll',
          responseType: 'poll',
          pollName: 'Seberapa puas {{name}} dengan layanan kami?',
          pollOptions: ['Puas', 'Biasa saja', 'Kecewa'],
          pollAllowMultipleAnswers: false,
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Rule created.', type: AutomationRuleResponseDto })
  @ApiResponse({ status: 400, description: INVALID_RULE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async create(
    @Param('sessionId') sessionId: string,
    @Body() dto: CreateAutomationRuleDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<AutomationRuleResponseDto> {
    const actor = apiKey ? actorFromApiKey(apiKey) : undefined;
    return AutomationRuleResponseDto.fromEntity(await this.automationRules.create(sessionId, dto, actor));
  }

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List the session’s autoreply rules',
    description:
      'Lists every rule of the session (enabled and disabled) in evaluation order: creation time ' +
      'ascending, with the rule id breaking same-second ties — the same order inbound matching uses, ' +
      'where the first matching enabled rule wins. An unknown session id simply has no rules and ' +
      'returns an empty list.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session (device) whose rules to list', example: 'my-bot' })
  @ApiResponse({
    status: 200,
    description: 'Rules in evaluation order: creation time, id as the same-second tiebreak.',
    type: [AutomationRuleResponseDto],
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async findAll(@Param('sessionId') sessionId: string): Promise<AutomationRuleResponseDto[]> {
    return (await this.automationRules.findAll(sessionId)).map(rule => AutomationRuleResponseDto.fromEntity(rule));
  }

  @Get(':ruleId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one autoreply rule',
    description:
      'Returns the rule with the given id within this session, including its stored conditions, ' +
      'response configuration, forwarding targets, and chaining menu.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session (device) the rule belongs to', example: 'my-bot' })
  @ApiParam({ name: 'ruleId', description: 'Rule ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The rule.', type: AutomationRuleResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: RULE_NOT_FOUND, type: ApiErrorResponseDto })
  async findOne(
    @Param('sessionId') sessionId: string,
    @Param('ruleId') ruleId: string,
  ): Promise<AutomationRuleResponseDto> {
    return AutomationRuleResponseDto.fromEntity(await this.automationRules.findOne(sessionId, ruleId));
  }

  @Put(':ruleId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update an autoreply rule',
    description:
      'Partially updates a rule: omitted fields keep their stored values, while explicit nulls clear ' +
      'the nullable fields (pollName, pollOptions, forwardTo, forwardRotatorId, quickReplyId, chaining). ' +
      'The response configuration is re-validated as the merged whole the rule would end up with, so ' +
      'switching responseType or clearing one half of a pair cannot strand a poll without options or a ' +
      'text rule without text. Poll fields stored on a text rule ride along untouched and are ' +
      're-validated when switching back to poll.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session (device) the rule belongs to', example: 'my-bot' })
  @ApiParam({ name: 'ruleId', description: 'Rule ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateAutomationRuleDto,
    examples: {
      disableRule: {
        summary: 'Disable the rule without touching its configuration',
        value: { enabled: false },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated rule.', type: AutomationRuleResponseDto })
  @ApiResponse({ status: 400, description: INVALID_RULE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: RULE_NOT_FOUND, type: ApiErrorResponseDto })
  async update(
    @Param('sessionId') sessionId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateAutomationRuleDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<AutomationRuleResponseDto> {
    const actor = apiKey ? actorFromApiKey(apiKey) : undefined;
    return AutomationRuleResponseDto.fromEntity(await this.automationRules.update(sessionId, ruleId, dto, actor));
  }

  @Delete(':ruleId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an autoreply rule',
    description:
      'Deletes the rule. A chaining menu currently open on this rule ends at the sender’s next ' +
      'message: the menu state is cleared and the message falls through to the ordinary triggers.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session (device) the rule belongs to', example: 'my-bot' })
  @ApiParam({ name: 'ruleId', description: 'Rule ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Rule deleted.' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: RULE_NOT_FOUND, type: ApiErrorResponseDto })
  async remove(@Param('sessionId') sessionId: string, @Param('ruleId') ruleId: string): Promise<void> {
    await this.automationRules.remove(sessionId, ruleId);
  }
}
