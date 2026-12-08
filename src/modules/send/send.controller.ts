import { Controller, Get, Post, Body, Query, Res, HttpCode, HttpStatus, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery } from '@nestjs/swagger';
import type { Response } from 'express';
import { UnifiedSendService } from './unified-send.service';
import { UnifiedSendDto, UnifiedSendResponseDto } from './dto/send.dto';
import { buildSpreadsheetTemplateCsv, buildSpreadsheetTemplateXlsx } from './spreadsheet-template';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';

@ApiTags('send')
@Controller('messages')
export class SendController {
  constructor(private readonly unifiedSendService: UnifiedSendService) {}

  @Post('send')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Fonnte-style unified send: resolve recipients (input/contacts/group/WA group/WA contacts/spreadsheet), distribute across sessions, create one bulk batch per session — or create a recurring schedule',
  })
  @ApiResponse({
    status: 202,
    description: 'Batches created (or recurring schedule created)',
    type: UnifiedSendResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid target, session, message, or schedule' })
  async send(@CurrentApiKey() apiKey: ApiKey, @Body() dto: UnifiedSendDto): Promise<UnifiedSendResponseDto> {
    return this.unifiedSendService.send(dto, actorFromApiKey(apiKey));
  }

  @Get('send/spreadsheet-template')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary:
      'Download the spreadsheet target example (XLSX by default, like Fonnte): header name,phone,var1,var2 with example rows whose phones are international digits as text',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['xlsx', 'csv'], description: 'Template format (default xlsx)' })
  @ApiResponse({ status: 200, description: 'XLSX or CSV template download' })
  async spreadsheetTemplate(@Query('format') format: string | undefined, @Res() res: Response): Promise<void> {
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="send-spreadsheet-template.csv"');
      res.send(buildSpreadsheetTemplateCsv());
      return;
    }
    if (format !== undefined && format !== 'xlsx') {
      throw new BadRequestException(`Unsupported template format '${format}' (use xlsx or csv)`);
    }
    const xlsx = await buildSpreadsheetTemplateXlsx();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="send-spreadsheet-template.xlsx"');
    res.send(xlsx);
  }
}
