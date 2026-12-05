import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { SubmissionService } from './submission.service';
import {
  CreateSubmissionFormDto,
  StartSubmissionDto,
  StartSubmissionResponseDto,
  SubmissionFormResponseDto,
  SubmissionResponseDto,
  SubmissionResponseListDto,
  UpdateSubmissionFormDto,
} from './dto/submission.dto';

function parsePageInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isNaN(value) ? fallback : value;
}

@ApiTags('submissions')
@Controller('submissions')
export class SubmissionController {
  constructor(private readonly submissionService: SubmissionService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List submission forms visible to the caller' })
  @ApiQuery({ name: 'sessionId', required: false, description: 'Only forms listening on this session' })
  @ApiResponse({ status: 200, description: 'Forms, newest first', type: [SubmissionFormResponseDto] })
  async list(
    @CurrentApiKey() apiKey: ApiKey,
    @Query('sessionId') sessionId?: string,
  ): Promise<SubmissionFormResponseDto[]> {
    const forms = await this.submissionService.list(actorFromApiKey(apiKey), sessionId);
    return forms.map(form => SubmissionFormResponseDto.fromEntity(form));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create a submission form (keyword-triggered question chain)' })
  @ApiResponse({ status: 201, description: 'Form created.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid form (bad questions, admin number, webhook URL, group).' })
  @ApiResponse({ status: 403, description: 'Session outside this key’s scope.' })
  async create(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateSubmissionFormDto,
  ): Promise<SubmissionFormResponseDto> {
    return SubmissionFormResponseDto.fromEntity(await this.submissionService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get one submission form' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiResponse({ status: 200, description: 'The form.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<SubmissionFormResponseDto> {
    return SubmissionFormResponseDto.fromEntity(await this.submissionService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a submission form' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiResponse({ status: 200, description: 'Updated form.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async update(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateSubmissionFormDto,
  ): Promise<SubmissionFormResponseDto> {
    return SubmissionFormResponseDto.fromEntity(await this.submissionService.update(actorFromApiKey(apiKey), id, dto));
  }

  @Delete(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a submission form, its responses, and in-flight runs' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiResponse({ status: 204, description: 'Form deleted.' })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.submissionService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/start')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Start the form for one respondent (sends opening + question 1)' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiResponse({
    status: 202,
    description: 'Form started; answers arrive as inbound messages.',
    type: StartSubmissionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid phone, or the session could not send the opening.' })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async start(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: StartSubmissionDto,
  ): Promise<StartSubmissionResponseDto> {
    return this.submissionService.startViaApi(actorFromApiKey(apiKey), id, dto);
  }

  @Get(':id/responses')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List completed responses for a form' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size 1–200 (default 50)' })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)' })
  @ApiResponse({ status: 200, description: 'Responses, newest first', type: SubmissionResponseListDto })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async listResponses(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<SubmissionResponseListDto> {
    const { data, total } = await this.submissionService.listResponses(
      actorFromApiKey(apiKey),
      id,
      parsePageInt(limit, 50),
      parsePageInt(offset, 0),
    );
    return { data: data.map(response => SubmissionResponseDto.fromEntity(response)), total };
  }

  @Get(':id/responses/export')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Export completed responses (phone, name, completedAt, one column per question)' })
  @ApiParam({ name: 'id', description: 'Form ID' })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'], description: 'Export format (default csv)' })
  @ApiResponse({ status: 200, description: 'CSV or XLSX download' })
  @ApiResponse({ status: 404, description: 'No such form visible to the caller.' })
  async exportResponses(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const actor = actorFromApiKey(apiKey);
    if (format === 'xlsx') {
      const xlsx = await this.submissionService.exportResponsesXlsx(actor, id);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="submission-responses.xlsx"');
      res.send(xlsx);
      return;
    }
    if (format !== undefined && format !== 'csv') {
      throw new BadRequestException(`Unsupported export format '${format}' (use csv or xlsx)`);
    }
    const csv = await this.submissionService.exportResponsesCsv(actor, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="submission-responses.csv"');
    res.send(csv);
  }
}
