import { Controller, Get, Post, Patch, Delete, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery } from '@nestjs/swagger';
import { PollTemplateService } from './poll-template.service';
import { CreatePollTemplateDto, UpdatePollTemplateDto, PollTemplateResponseDto } from './dto';
import { PollTemplate } from './entities/poll-template.entity';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';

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
  @ApiOperation({ summary: 'List poll templates' })
  @ApiQuery({ name: 'search', required: false, description: 'Match against the template name' })
  @ApiResponse({ status: 200, description: 'Poll templates visible to the caller', type: [PollTemplateResponseDto] })
  async list(@CurrentApiKey() apiKey: ApiKey, @Query('search') search?: string): Promise<PollTemplateResponseDto[]> {
    const polls = await this.pollTemplateService.list(actorFromApiKey(apiKey), search);
    return polls.map(toResponse);
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a poll template (message + 2–12 choices, single/multiple select)' })
  @ApiResponse({ status: 201, description: 'Poll template created', type: PollTemplateResponseDto })
  @ApiResponse({ status: 409, description: 'A poll template with this name already exists' })
  async create(@CurrentApiKey() apiKey: ApiKey, @Body() dto: CreatePollTemplateDto): Promise<PollTemplateResponseDto> {
    return toResponse(await this.pollTemplateService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get a poll template by ID' })
  @ApiParam({ name: 'id', description: 'Poll template ID' })
  @ApiResponse({ status: 200, description: 'Poll template details', type: PollTemplateResponseDto })
  @ApiResponse({ status: 404, description: 'Poll template not found' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<PollTemplateResponseDto> {
    return toResponse(await this.pollTemplateService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a poll template' })
  @ApiParam({ name: 'id', description: 'Poll template ID' })
  @ApiResponse({ status: 200, description: 'Poll template updated', type: PollTemplateResponseDto })
  @ApiResponse({ status: 404, description: 'Poll template not found' })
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
  @ApiOperation({ summary: 'Delete a poll template' })
  @ApiParam({ name: 'id', description: 'Poll template ID' })
  @ApiResponse({ status: 204, description: 'Poll template deleted' })
  @ApiResponse({ status: 404, description: 'Poll template not found' })
  async delete(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    return this.pollTemplateService.delete(actorFromApiKey(apiKey), id);
  }
}
