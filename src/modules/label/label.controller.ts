import { Controller, Get, Post, Put, Delete, Param, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { LabelService } from './label.service';
import { AddLabelDto } from './dto/add-label.dto';
import { UpsertLabelDto } from './dto/upsert-label.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('labels')
@Controller('sessions/:sessionId/labels')
export class LabelController {
  constructor(private readonly labelService: LabelService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all labels (WhatsApp Business only)',
    description:
      'Lists the labels defined on the session account. Labels are a WhatsApp Business feature; a personal account has none to list.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({
    status: 200,
    description: 'List of labels',
  })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  async findAll(@Param('sessionId') sessionId: string) {
    return this.labelService.getLabels(sessionId);
  }

  @Get(':labelId')
  @ApiOperation({
    summary: 'Get a specific label by ID',
    description: 'Returns one label (name and colour) by its WhatsApp label id.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'labelId', description: 'Label ID', example: '1' })
  @ApiResponse({
    status: 200,
    description: 'Label details',
  })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Label not found', type: ApiErrorResponseDto })
  async findOne(@Param('sessionId') sessionId: string, @Param('labelId') labelId: string) {
    return this.labelService.getLabelById(sessionId, labelId);
  }

  @Get(':labelId/chats')
  @ApiOperation({
    summary: 'Get every chat carrying a label',
    description:
      'whatsapp-web.js only. Baileys exposes label writes but no label query of any kind, so it ' + 'answers `501`.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'labelId', description: 'Label ID', example: '1' })
  @ApiResponse({ status: 200, description: 'Chats carrying the label' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 501,
    description: 'The active engine cannot list chats by label (Baileys)',
    type: ApiErrorResponseDto,
  })
  async getChatsByLabel(@Param('sessionId') sessionId: string, @Param('labelId') labelId: string) {
    return this.labelService.getChatsByLabel(sessionId, labelId);
  }

  @Put(':labelId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Create or update a label',
    description:
      'Baileys only. `PUT` rather than `POST` because the label id is chosen by the caller: WhatsApp ' +
      'carries one `label_edit` write keyed on that id, so whether this creates or updates depends ' +
      'purely on whether the id already exists, and there is no server-assigned id to return.\n\n' +
      '**Choose an unused id to create.** Reusing one silently rewrites that label rather than ' +
      'failing, because the protocol has no create-only form. Fields left out are left alone.\n\n' +
      'whatsapp-web.js can read and assign labels but cannot edit one, and answers `501`.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({
    name: 'labelId',
    description: 'Label ID — caller-chosen; an unused id creates, an existing id updates',
    example: '7',
  })
  @ApiBody({
    type: UpsertLabelDto,
    examples: {
      create: { summary: 'Create a label', value: { name: 'VIP customer', color: 3 } },
      recolour: { summary: 'Recolour only', value: { color: 5 } },
    },
  })
  @ApiResponse({ status: 200, description: 'Label created or updated' })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, neither name nor color provided, or validation failed',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 501,
    description: 'The active engine cannot edit labels (whatsapp-web.js)',
    type: ApiErrorResponseDto,
  })
  async upsertLabel(
    @Param('sessionId') sessionId: string,
    @Param('labelId') labelId: string,
    @Body() dto: UpsertLabelDto,
  ): Promise<{ success: boolean }> {
    await this.labelService.upsertLabel(sessionId, labelId, dto);
    return { success: true };
  }

  @Delete(':labelId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete a label',
    description:
      'Baileys only. The label disappears from every chat it was on. whatsapp-web.js cannot edit ' +
      'labels and answers `501`.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'labelId', description: 'Label ID', example: '1' })
  @ApiResponse({ status: 200, description: 'Label deleted' })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 501,
    description: 'The active engine cannot edit labels (whatsapp-web.js)',
    type: ApiErrorResponseDto,
  })
  async deleteLabel(
    @Param('sessionId') sessionId: string,
    @Param('labelId') labelId: string,
  ): Promise<{ success: boolean }> {
    await this.labelService.deleteLabel(sessionId, labelId);
    return { success: true };
  }

  @Get('chat/:chatId')
  @ApiOperation({
    summary: 'Get labels for a specific chat',
    description: 'Returns the labels currently attached to the chat. A chat with no labels returns an empty list.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'chatId', description: 'Chat ID (e.g. 628123456789@c.us)', example: '628123456789@c.us' })
  @ApiResponse({
    status: 200,
    description: 'List of labels for the chat',
  })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  async getChatLabels(@Param('sessionId') sessionId: string, @Param('chatId') chatId: string) {
    return this.labelService.getChatLabels(sessionId, chatId);
  }

  @Post('chat/:chatId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Add a label to a chat',
    description: 'Attaches an existing label to the chat. Adding a label the chat already carries is harmless.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'chatId', description: 'Chat ID (e.g. 628123456789@c.us)', example: '628123456789@c.us' })
  @ApiBody({ type: AddLabelDto, examples: { add: { summary: 'Attach label 1', value: { labelId: '1' } } } })
  @ApiResponse({
    status: 200,
    description: 'Label added to chat',
  })
  @ApiResponse({
    status: 400,
    description: 'Session is not started, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 422,
    description: 'Labels require a WhatsApp Business account, or this chat type carries no labels',
    type: ApiErrorResponseDto,
  })
  async addLabelToChat(
    @Param('sessionId') sessionId: string,
    @Param('chatId') chatId: string,
    @Body() body: AddLabelDto,
  ) {
    await this.labelService.addLabelToChat(sessionId, chatId, body.labelId);
    return { success: true };
  }

  @Delete('chat/:chatId/:labelId')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Remove a label from a chat',
    description: 'Detaches the label from the chat; the label itself and its other chats are unaffected.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiParam({ name: 'chatId', description: 'Chat ID (e.g. 628123456789@c.us)', example: '628123456789@c.us' })
  @ApiParam({ name: 'labelId', description: 'Label ID to remove', example: '1' })
  @ApiResponse({
    status: 200,
    description: 'Label removed from chat',
  })
  @ApiResponse({ status: 400, description: 'Session is not started', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 422,
    description: 'Labels require a WhatsApp Business account, or this chat type carries no labels',
    type: ApiErrorResponseDto,
  })
  async removeLabelFromChat(
    @Param('sessionId') sessionId: string,
    @Param('chatId') chatId: string,
    @Param('labelId') labelId: string,
  ) {
    await this.labelService.removeLabelFromChat(sessionId, chatId, labelId);
    return { success: true };
  }
}
