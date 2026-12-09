import { Controller, Get, Post, Body, Query, Res, HttpCode, HttpStatus, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiBody } from '@nestjs/swagger';
import type { Response } from 'express';
import { UnifiedSendService } from './unified-send.service';
import { UnifiedSendDto, UnifiedSendResponseDto } from './dto/send.dto';
import { buildSpreadsheetTemplateCsv, buildSpreadsheetTemplateXlsx } from './spreadsheet-template';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';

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
    description:
      'Template variables: write {{key}} in the message text (canonical double-brace; legacy {key} also works). ' +
      'Values are per recipient: explicit targets carry a `variables` map, pipe input (number|name|var1|var2) fills {{name}}/{{var1}}/{{var2}}, ' +
      'Phonebook contacts supply their stored variables, and spreadsheet columns become named variables (a `status` column fills {{status}}). ' +
      'Example: message "Hi {{customer}}, status anda {{status}}" with a spreadsheet column customer=Budi, status=Lunas is sent as "Hi Budi, status anda Lunas". ' +
      'A placeholder whose key has no value for a recipient is sent literally ({{status}} stays {{status}}).',
  })
  @ApiBody({
    type: UnifiedSendDto,
    examples: {
      inputWithVariables: {
        summary: 'Explicit recipients, each with its own variables',
        value: {
          sessionIds: ['my-session'],
          targetSource: 'input',
          targets: [
            { phone: '081234567890', name: 'Budi Santoso', variables: { customer: 'Budi Santoso', status: 'Lunas' } },
            { phone: '628987654321', name: 'Sari Dewi', variables: { customer: 'Sari Dewi', status: 'Belum lunas' } },
          ],
          message: { source: 'input', text: 'Hi {{customer}}, status anda {{status}}' },
        },
      },
      phonebookGroup: {
        summary: 'Phonebook group recipients (stored contact variables fill the placeholders)',
        value: {
          sessionIds: ['my-session'],
          targetSource: 'group',
          groupId: 'b1c2d3e4-f5a6-7890-bcde-f01234567890',
          message: { source: 'input', text: 'Hi {{customer}}, status anda {{status}}' },
        },
      },
      scheduled: {
        summary: 'Scheduled send with an attached PDF generated from text',
        value: {
          sessionIds: ['my-session'],
          targetSource: 'input',
          targets: [{ phone: '081234567890', variables: { customer: 'Budi Santoso', status: 'Lunas' } }],
          message: { source: 'input', text: 'Hi {{customer}}, invoice anda terlampir' },
          file: { source: 'pdf', pdfText: 'Invoice for {{customer}} — status: {{status}}', filename: 'invoice.pdf' },
          schedule: { at: '2026-12-10T01:00:00.000Z', windowMinutes: 60 },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description:
      'Batches created — one bulk batch per sending session, recipients distributed across them (or, when `recurring` is set, a recurring schedule created instead of sending now). Track each batch via GET /sessions/{sessionId}/messages/batch/{batchId}.',
    type: UnifiedSendResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed; a session is not found or not active; no valid targets resolved (including invalid target phones or unknown contact ids); the message/file/schedule combination is invalid (e.g. a file on a poll, delayToMs below delayMs, an unparseable schedule.at); or the spreadsheet could not be read',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: "API key role below OPERATOR, or a named session is outside the API key's allowedSessions scope",
    type: ApiErrorResponseDto,
  })
  async send(@CurrentApiKey() apiKey: ApiKey, @Body() dto: UnifiedSendDto): Promise<UnifiedSendResponseDto> {
    return this.unifiedSendService.send(dto, actorFromApiKey(apiKey));
  }

  @Get('send/spreadsheet-template')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary:
      'Download the spreadsheet target example (XLSX by default, like Fonnte): header name,phone,var1,var2 with example rows whose phones are international digits as text',
    description:
      'The template ships name,phone,var1,var2 columns. Add your own columns (e.g. customer, status) — every extra header becomes a named template variable: ' +
      'a `status` column fills {{status}} in the message for that row. Columns named var1, var2, … fill {{var1}}, {{var2}}.',
  })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['xlsx', 'csv'],
    description: 'Template format (default xlsx)',
    example: 'xlsx',
  })
  @ApiResponse({ status: 200, description: 'XLSX or CSV template download' })
  @ApiResponse({ status: 400, description: 'Unsupported template format (use xlsx or csv)', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'API key missing or invalid', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role below OPERATOR', type: ApiErrorResponseDto })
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
