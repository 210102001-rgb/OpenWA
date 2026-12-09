import { Controller, Get, Post, Patch, Delete, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { PollTemplateService } from './poll-template.service';
import { CreatePollTemplateDto, UpdatePollTemplateDto, PollTemplateResponseDto } from './dto';
import { PollTemplate } from './entities/poll-template.entity';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

function toResponse(poll: PollTemplate): PollTemplateResponseDto {
  return {
    id: poll.id,
    name: poll.name,
    message: poll.message,
    choices: poll.choices,
    multipleSelect: poll.multipleSelect,
    createdAt: poll.createdAt,
    updatedAt: poll.updatedAt,
  };
}

@ApiTags('poll-templates')
@Controller('poll-templates')
export class PollTemplateController {
  constructor(private readonly pollTemplateService: PollTemplateService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List poll templates',
    description:
      "Lists the caller's poll templates (admins see every owner's), optionally filtered by a name " +
      'substring. Poll templates are account-level picks for unified sends with message source "poll" — ' +
      'they are not tied to a session.',
  })
  @ApiQuery({ name: 'search', required: false, description: 'Match against the template name', example: 'survei' })
  @ApiResponse({ status: 200, description: 'Poll templates visible to the caller', type: [PollTemplateResponseDto] })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('search') search?: string): Promise<PollTemplateResponseDto[]> {
    const polls = await this.pollTemplateService.list(actorFromApiKey(apiKey), search);
    return polls.map(toResponse);
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a poll template (message + 2–12 choices, single/multiple select)',
    description:
      'Stores a reusable poll: a question (`message`) with 2–12 non-empty choices (max 100 chars each). ' +
      'The question and choices may carry {{key}} placeholders, filled per recipient at send time; a ' +
      'placeholder without a value is sent literally. multipleSelect lets voters pick several choices ' +
      '(default single). The name must be unique for the owner.',
  })
  @ApiBody({
    type: CreatePollTemplateDto,
    examples: {
      satisfaction: {
        summary: 'Satisfaction survey poll',
        value: {
          name: 'survei-kepuasan',
          message: 'Seberapa puas anda dengan layanan kami?',
          choices: ['Sangat puas', 'Puas', 'Kurang puas'],
          multipleSelect: false,
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Poll template created', type: PollTemplateResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed (including fewer than 2 or more than 12 choices, an empty choice, or a choice over 100 chars)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 409, description: 'A poll template with this name already exists', type: ApiErrorResponseDto })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreatePollTemplateDto): Promise<PollTemplateResponseDto> {
    return toResponse(await this.pollTemplateService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get a poll template by ID',
    description:
      "Returns one poll template with its choices as stored (placeholders unrendered). Poll templates are owner-scoped: another owner's template is a 404 (admins see all).",
  })
  @ApiParam({ name: 'id', description: 'Poll template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 200, description: 'Poll template details', type: PollTemplateResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Poll template not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<PollTemplateResponseDto> {
    return toResponse(await this.pollTemplateService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a poll template',
    description:
      'Patches the given fields (name, message, choices, multipleSelect); omitted fields keep their ' +
      'stored values, and a replaced choices list must still hold 2–12 non-empty choices. Renaming onto ' +
      'an existing name is a 409. Polls already sent keep the wording they went out with.',
  })
  @ApiParam({ name: 'id', description: 'Poll template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiBody({
    type: UpdatePollTemplateDto,
    examples: {
      updateChoices: {
        summary: 'Replace the choices',
        value: { choices: ['Sangat puas', 'Puas', 'Biasa saja', 'Kurang puas'] },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Poll template updated', type: PollTemplateResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (including an invalid choices list)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Poll template not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A poll template with this name already exists', type: ApiErrorResponseDto })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdatePollTemplateDto,
  ): Promise<PollTemplateResponseDto> {
    return toResponse(await this.pollTemplateService.update(actorFromApiKey(apiKey), id, dto));
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a poll template',
    description:
      'Permanently deletes the poll template. Sends referencing it afterwards fail; polls already sent are unaffected.',
  })
  @ApiParam({ name: 'id', description: 'Poll template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 204, description: 'Poll template deleted' })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Poll template not found (or not visible to the caller)',
    type: ApiErrorResponseDto,
  })
  async delete(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.pollTemplateService.delete(actorFromApiKey(apiKey), id);
  }
}
