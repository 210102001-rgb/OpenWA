import { Controller, Get, Post, Put, Delete, Param, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { TemplateService } from './template.service';
import { CreateTemplateDto, UpdateTemplateDto, TemplateResponseDto } from './dto';
import { Template } from './entities/template.entity';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

@ApiTags('templates')
@Controller('sessions/:sessionId/templates')
export class TemplateController {
  constructor(private readonly templateService: TemplateService) {}

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a message template for the session',
    description:
      'Stores a reusable text template under this session. The body (and optional header/footer) may carry ' +
      "{{key}} placeholders, filled per recipient at send time from the send's variables (send-template " +
      '`vars`, bulk `variables`, spreadsheet/Phonebook columns); a placeholder whose key has no value is ' +
      'sent literally. The name must be unique within the session. Templates are inert text — creating one ' +
      'sends nothing, and the session need not be connected.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiBody({
    type: CreateTemplateDto,
    examples: {
      orderStatus: {
        summary: 'Order-status template with {{customer}} / {{status}} placeholders',
        value: {
          name: 'order-status',
          body: 'Hi {{customer}}, status anda {{status}}',
          header: 'OpenWA Store',
          footer: 'Reply STOP to unsubscribe.',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Template created', type: TemplateResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (name and body are required)',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'A template with this name already exists for this session',
    type: ApiErrorResponseDto,
  })
  async create(@Param('sessionId') sessionId: string, @Body() dto: CreateTemplateDto): Promise<Template> {
    return this.templateService.create(sessionId, dto);
  }

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List all templates for a session',
    description:
      "Lists the session's templates newest first. An unknown session id simply has no templates (200 with an empty list).",
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiResponse({ status: 200, description: 'List of templates', type: [TemplateResponseDto] })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  async findBySession(@Param('sessionId') sessionId: string): Promise<Template[]> {
    return this.templateService.findBySession(sessionId);
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get a template by ID',
    description:
      'Returns one template of this session, including its {{key}} placeholders as stored (unrendered). An id that belongs to another session is a 404 here.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({ name: 'id', description: 'Template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 200, description: 'Template details', type: TemplateResponseDto })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Template not found for this session', type: ApiErrorResponseDto })
  async findOne(@Param('sessionId') sessionId: string, @Param('id') id: string): Promise<Template> {
    return this.templateService.findOne(sessionId, id);
  }

  @Put(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a template',
    description:
      'Replaces the given fields of the template (name, body, header, footer); omitted fields keep their ' +
      'stored values. Renaming onto a name another template of this session already holds is a 409. ' +
      'Already-sent messages are unaffected — only future renders see the change.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({ name: 'id', description: 'Template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiBody({
    type: UpdateTemplateDto,
    examples: {
      updateBody: {
        summary: 'Change the body text',
        value: { body: 'Hi {{customer}}, status anda {{status}} — terima kasih!' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Template updated', type: TemplateResponseDto })
  @ApiResponse({ status: 400, description: 'Validation failed', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Template not found for this session', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'A template with this name already exists for this session',
    type: ApiErrorResponseDto,
  })
  async update(
    @Param('sessionId') sessionId: string,
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
  ): Promise<Template> {
    return this.templateService.update(sessionId, id, dto);
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a template',
    description:
      'Permanently deletes the template. Sends that reference it by id or name afterwards fail with 404; already-sent messages are unaffected.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'my-session' })
  @ApiParam({ name: 'id', description: 'Template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  @ApiResponse({ status: 204, description: 'Template deleted' })
  @ApiResponse({
    status: 401,
    description: 'API key missing/invalid, or the key is not authorized for this session',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: 'Template not found for this session', type: ApiErrorResponseDto })
  async delete(@Param('sessionId') sessionId: string, @Param('id') id: string): Promise<void> {
    return this.templateService.delete(sessionId, id);
  }
}
