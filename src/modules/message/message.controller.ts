import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Query,
  Res,
  HttpCode,
  HttpStatus,
  StreamableFile,
  BadRequestException,
  NotFoundException,
  HttpException,
  Delete,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import type { Response } from 'express';
import { MessageService, type GetMessagesOptions } from './message.service';
import {
  CSV_BOM,
  CSV_MIME,
  XLSX_HEADER_STYLE_ID,
  EXPORT_ROW_LIMIT,
  XLSX_SHEET_FOOTER,
  XLSX_MIME,
  createBufferedTextWriter,
  createXlsxArchive,
  csvRow,
  exportRowCells,
  normalizeTimeZone,
  parseExportFormat,
  resolveExportLabels,
  xlsxRowXml,
  xlsxSheetHeaderXml,
  type ExportLabels,
} from './message-export';
import { BulkMessageService } from './bulk-message.service';
import { MessageDirection, MessageStatus } from './entities/message.entity';
import {
  SendTextMessageDto,
  SendMediaMessageDto,
  SendAudioMessageDto,
  MessageResponseDto,
  SEND_TEXT_BODY_EXAMPLES,
  SEND_IMAGE_BODY_EXAMPLES,
  SEND_VIDEO_BODY_EXAMPLES,
  SEND_AUDIO_BODY_EXAMPLES,
  SEND_DOCUMENT_BODY_EXAMPLES,
  SEND_STICKER_BODY_EXAMPLES,
} from './dto';
import { SendTemplateMessageDto } from './dto/send-template.dto';
import { SendBulkMessageDto, BulkMessageResponseDto, RescheduleBulkDto } from './dto/bulk-message.dto';
import { BatchStatus } from './entities/message-batch.entity';
import {
  SendLocationDto,
  SendContactDto,
  SendPollDto,
  ReplyMessageDto,
  ForwardMessageDto,
  ReactMessageDto,
  DeleteMessageDto,
  EditMessageDto,
  PinMessageDto,
  StarMessageDto,
  VotePollDto,
  UnpinMessageDto,
  ResendBulkMessageDto,
} from './dto/message-actions.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { createLogger } from '../../common/services/logger.service';

@ApiTags('messages')
@Controller('sessions/:sessionId/messages')
export class MessageController {
  private readonly logger = createLogger('MessageController');

  // One export at a time: two tabs exporting a 38k-message session at once is what drained the
  // database pool hard enough to drop the WhatsApp sessions, so the second request is refused.
  private exportInFlight: string | null = null;

  constructor(
    private readonly messageService: MessageService,
    private readonly bulkMessageService: BulkMessageService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get message history for a session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiQuery({ name: 'chatId', required: false, description: 'Filter by chat ID' })
  @ApiQuery({
    name: 'from',
    required: false,
    description:
      'Filter by sender. A phone also matches group messages via the author field and any lid that resolves to it.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Filter by delivery status. Repeat the parameter for multiple statuses.',
    enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
    isArray: true,
  })
  @ApiQuery({
    name: 'direction',
    required: false,
    description: 'Filter by direction.',
    enum: ['incoming', 'outgoing'],
  })
  @ApiQuery({ name: 'startDate', required: false, description: 'Only messages stored at or after this ISO timestamp' })
  @ApiQuery({ name: 'endDate', required: false, description: 'Only messages stored at or before this ISO timestamp' })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Free-text match against chat ID, sender and message body',
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Max messages to return (default 50)' })
  @ApiQuery({ name: 'offset', required: false, type: Number, description: 'Offset for pagination' })
  @ApiResponse({
    status: 200,
    description: 'Message history',
  })
  async getMessages(
    @Param('sessionId') sessionId: string,
    @Query('chatId') chatId?: string,
    @Query('from') from?: string,
    @Query('status') status?: string | string[],
    @Query('direction') direction?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.messageService.getMessages(sessionId, {
      chatId,
      from,
      status: this.parseStatusFilter(status),
      direction: this.parseDirection(direction),
      startDate: this.parseDateOnly('startDate', startDate),
      endDate: this.parseDateOnly('endDate', endDate),
      search,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  /**
   * Export the filtered history as a spreadsheet.
   *
   * The list endpoint deliberately caps `limit` at 100, so a client-side export of a 38k-message
   * session would mean ~400 requests and the whole file held in a browser tab. Here the rows are
   * read with keyset pagination and written into the response as they arrive: memory stays flat and
   * the download is a single request.
   */
  @Get('export')
  @ApiOperation({
    summary: 'Export message history as an Excel workbook (or CSV)',
    description:
      'Streams the same rows the history list shows — same filters, without the 100-row page cap. ' +
      'The default xlsx is a real Excel workbook; every cell is written as text so a chat JID keeps ' +
      'its digits instead of being turned into a number.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiQuery({ name: 'chatId', required: false, description: 'Filter by chat ID' })
  @ApiQuery({ name: 'from', required: false, description: 'Filter by sender' })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Filter by delivery status. Repeat the parameter for multiple statuses.',
    enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
    isArray: true,
  })
  @ApiQuery({ name: 'direction', required: false, description: 'Filter by direction.', enum: ['incoming', 'outgoing'] })
  @ApiQuery({ name: 'startDate', required: false, description: 'Only messages stored at or after this ISO timestamp' })
  @ApiQuery({ name: 'endDate', required: false, description: 'Only messages stored at or before this ISO timestamp' })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Free-text match against chat ID, sender and message body',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['xlsx', 'csv'], description: 'xlsx (default) or csv' })
  @ApiQuery({ name: 'lang', required: false, description: 'Header language: id or en (default en)' })
  @ApiQuery({
    name: 'tz',
    required: false,
    description: 'IANA time zone for the human-readable time column (default UTC)',
  })
  @ApiResponse({ status: 200, description: 'Excel workbook (xlsx) or CSV attachment' })
  async exportMessages(
    @Param('sessionId') sessionId: string,
    @Res() res: Response,
    @Query('chatId') chatId?: string,
    @Query('from') from?: string,
    @Query('status') status?: string | string[],
    @Query('direction') direction?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('format') format?: string,
    @Query('lang') lang?: string,
    @Query('tz') tz?: string,
  ): Promise<void> {
    // Everything that can fail with a 400 must fail BEFORE the first byte: once the response is a
    // stream of spreadsheet bytes, an error can no longer be reported as JSON.
    const exportFormat = parseExportFormat(format);
    if (!exportFormat) {
      throw new BadRequestException(`Invalid format "${format}" — expected xlsx or csv.`);
    }
    const timeZone = normalizeTimeZone(tz);
    if (!timeZone) {
      throw new BadRequestException(`Invalid tz "${tz}" — expected an IANA time zone.`);
    }

    const options: GetMessagesOptions = {
      chatId,
      from,
      status: this.parseStatusFilter(status),
      direction: this.parseDirection(direction),
      startDate: this.parseDateOnly('startDate', startDate),
      endDate: this.parseDateOnly('endDate', endDate),
      search,
    };
    // Nothing below can report an error once the body is a spreadsheet stream, so every check runs
    // BEFORE the first header: an unknown session is a 404, a database failure is a 500, a filter
    // that matches nothing is a 404, and a second simultaneous export is a 429.
    if (this.exportInFlight) {
      throw new HttpException(
        `Ekspor lain sedang berjalan (sesi ${this.exportInFlight}). Tunggu sampai selesai.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.exportInFlight = sessionId;
    try {
      await this.messageService.assertExportableSession(sessionId);
      const matching = await this.messageService.countForExport(sessionId, options);
      if (matching === 0) {
        throw new NotFoundException(`No messages match these filters for session "${sessionId}".`);
      }
      if (matching > EXPORT_ROW_LIMIT) {
        throw new BadRequestException(
          `Terlalu banyak ${matching} baris (batas ${EXPORT_ROW_LIMIT} per ekspor). ` +
            'Persempit rentang tanggal, misalnya 30 hari terakhir.',
        );
      }
      // One extra query before any byte is written: WhatsApp only sends a chat name with some
      // messages, so names are resolved per chat here instead of leaving the column mostly blank.
      const chatNames = await this.messageService.latestChatNames(sessionId);
      this.logger.log(`Ekspor riwayat ${sessionId}: ${matching} baris (${exportFormat})`);

      const labels = resolveExportLabels(lang);
      const filename = `riwayat-pesan-${new Date().toISOString().slice(0, 10)}.${exportFormat}`;

      res.setHeader('Content-Type', exportFormat === 'xlsx' ? XLSX_MIME : CSV_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      // A large session takes a while; keep nginx from buffering the whole file (or timing out).
      res.setHeader('X-Accel-Buffering', 'no');

      if (exportFormat === 'csv') {
        await this.streamCsvExport(res, sessionId, options, labels, timeZone, chatNames);
        return;
      }
      await this.streamXlsxExport(res, sessionId, options, labels, timeZone, chatNames);
    } finally {
      this.exportInFlight = null;
    }
  }

  private async streamXlsxExport(
    res: Response,
    sessionId: string,
    options: GetMessagesOptions,
    labels: ExportLabels,
    timeZone: string,
    chatNames: Map<string, string>,
  ): Promise<void> {
    const workbook = createXlsxArchive(res, labels.sheet);
    try {
      await workbook.sheet.write(xlsxSheetHeaderXml());
      await workbook.sheet.write(xlsxRowXml(labels.columns, 1, XLSX_HEADER_STYLE_ID));

      let rowNumber = 1;
      const result = await this.messageService.forEachMessageForExport(sessionId, options, async rows => {
        let chunk = '';
        for (const row of rows) {
          rowNumber += 1;
          chunk += xlsxRowXml(exportRowCells(row, timeZone, chatNames), rowNumber);
        }
        await workbook.sheet.write(chunk);
      });

      // Close <sheetData> and <worksheet>. Without this the part ends after the last </row>, which
      // Excel reports as a corrupt workbook: it "repairs" the file and drops the entire sheet.
      await workbook.sheet.write(XLSX_SHEET_FOOTER);
      await workbook.sheet.end();
      await workbook.finalize();
      if (result.truncated) {
        this.logger.warn(`Export riwayat ${sessionId} dipotong di ${result.rows} baris (batas ekspor).`);
      }
    } catch (error) {
      // The headers are already on the wire, so the only honest signal left is a broken download —
      // a half-written workbook would look like a valid file with rows missing.
      res.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private async streamCsvExport(
    res: Response,
    sessionId: string,
    options: GetMessagesOptions,
    labels: ExportLabels,
    timeZone: string,
    chatNames: Map<string, string>,
  ): Promise<void> {
    const writer = createBufferedTextWriter(res);
    try {
      await writer.write(CSV_BOM + csvRow(labels.columns));
      const result = await this.messageService.forEachMessageForExport(sessionId, options, async rows => {
        await writer.write(rows.map(row => csvRow(exportRowCells(row, timeZone, chatNames))).join(''));
      });
      await writer.flush();
      res.end();
      if (result.truncated) {
        this.logger.warn(`Export riwayat ${sessionId} dipotong di ${result.rows} baris (batas ekspor).`);
      }
    } catch (error) {
      res.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  }

  // ========== Query-param validation helpers ==========

  private parseStatusFilter(value: string | string[] | undefined): MessageStatus[] | undefined {
    if (value === undefined) return undefined;
    const values = (Array.isArray(value) ? value : [value]).filter(Boolean);
    if (values.length === 0) return undefined;
    const allowed = new Set<MessageStatus>(Object.values(MessageStatus));
    const unknown = values.find(v => !allowed.has(v as MessageStatus));
    if (unknown) {
      throw new BadRequestException(
        `Invalid status "${unknown}" — expected one of ${Object.values(MessageStatus).join(', ')}.`,
      );
    }
    return values as MessageStatus[];
  }

  private parseDirection(value: string | undefined): MessageDirection | undefined {
    if (value === undefined) return undefined;
    const allowed = new Set<MessageDirection>(Object.values(MessageDirection));
    if (!allowed.has(value as MessageDirection)) {
      throw new BadRequestException(
        `Invalid direction "${value}" — expected one of ${Object.values(MessageDirection).join(', ')}.`,
      );
    }
    return value as MessageDirection;
  }

  private parseDateOnly(name: string, value: string | undefined): string | undefined {
    if (value === undefined) return undefined;
    const parsed = new Date(value);
    // A date that could not be produced from the output expresses either a wrong
    // shape (e.g. `?startDate=nope`) or an out-of-range instant the engine cannot store.
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid ${name} "${value}" — expected an ISO 8601 timestamp.`);
    }
    return parsed.toISOString();
  }

  @Post('send-text')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a text message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  // Without an explicit example Swagger UI samples the body from EVERY property, which pairs
  // `linkPreview: false` with a `customLinkPreview` — the combination sendText rejects (#1068).
  @ApiBody({ type: SendTextMessageDto, examples: SEND_TEXT_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Message sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  async sendText(@Param('sessionId') sessionId: string, @Body() dto: SendTextMessageDto): Promise<MessageResponseDto> {
    return this.messageService.sendText(sessionId, dto);
  }

  @Post('send-template')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Render a stored text template and send it as a text message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Template rendered and sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  @ApiResponse({ status: 404, description: 'Session or template not found' })
  async sendTemplate(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendTemplateMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendTemplate(sessionId, dto);
  }

  @Post('send-image')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send an image message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  // Without an explicit example Swagger UI samples `url` AND `base64` into the body, and base64 wins
  // in buildMediaInput — so Execute uploaded the literal string "string" instead of the URL (#1068).
  @ApiBody({ type: SendMediaMessageDto, examples: SEND_IMAGE_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Image sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  async sendImage(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMediaMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendImage(sessionId, dto);
  }

  @Post('send-video')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a video message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiBody({ type: SendMediaMessageDto, examples: SEND_VIDEO_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Video sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  async sendVideo(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMediaMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendVideo(sessionId, dto);
  }

  @Post('send-audio')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send an audio/voice message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiBody({ type: SendAudioMessageDto, examples: SEND_AUDIO_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Audio sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  async sendAudio(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendAudioMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendAudio(sessionId, dto);
  }

  @Post('send-document')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a document/file' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiBody({ type: SendMediaMessageDto, examples: SEND_DOCUMENT_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Document sent',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  async sendDocument(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMediaMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendDocument(sessionId, dto);
  }

  // ========== Phase 3: Extended Messaging ==========

  @Post('send-location')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a location message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Location sent',
    type: MessageResponseDto,
  })
  async sendLocation(@Param('sessionId') sessionId: string, @Body() dto: SendLocationDto): Promise<MessageResponseDto> {
    return this.messageService.sendLocation(sessionId, dto);
  }

  @Post('send-contact')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a contact card message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Contact sent',
    type: MessageResponseDto,
  })
  async sendContact(@Param('sessionId') sessionId: string, @Body() dto: SendContactDto): Promise<MessageResponseDto> {
    return this.messageService.sendContact(sessionId, dto);
  }

  @Post('send-sticker')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a sticker message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiBody({ type: SendMediaMessageDto, examples: SEND_STICKER_BODY_EXAMPLES })
  @ApiResponse({
    status: 201,
    description: 'Sticker sent',
    type: MessageResponseDto,
  })
  async sendSticker(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendMediaMessageDto,
  ): Promise<MessageResponseDto> {
    return this.messageService.sendSticker(sessionId, dto);
  }

  @Post('send-poll')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Send a native WhatsApp poll' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Poll sent',
    type: MessageResponseDto,
  })
  async sendPoll(@Param('sessionId') sessionId: string, @Body() dto: SendPollDto): Promise<MessageResponseDto> {
    return this.messageService.sendPoll(sessionId, dto);
  }

  @Post('reply')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Reply to a message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Reply sent',
    type: MessageResponseDto,
  })
  async reply(@Param('sessionId') sessionId: string, @Body() dto: ReplyMessageDto): Promise<MessageResponseDto> {
    return this.messageService.reply(sessionId, dto);
  }

  @Post('forward')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Forward a message to another chat' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 201,
    description: 'Message forwarded',
    type: MessageResponseDto,
  })
  async forward(@Param('sessionId') sessionId: string, @Body() dto: ForwardMessageDto): Promise<MessageResponseDto> {
    return this.messageService.forward(sessionId, dto);
  }

  // ========== Phase 3: Reactions ==========

  @Post('react')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Add or remove a reaction to a message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 200,
    description: 'Reaction added or removed. Send empty emoji to remove reaction.',
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or message not found',
  })
  async react(@Param('sessionId') sessionId: string, @Body() dto: ReactMessageDto): Promise<{ success: boolean }> {
    await this.messageService.reactToMessage(sessionId, dto);
    return { success: true };
  }

  @Get(':chatId/history')
  @ApiOperation({
    summary: 'Fetch chat history live from WhatsApp',
    description:
      'Reads messages directly from the WhatsApp client for the given chat, bypassing the local DB. ' +
      'Useful for retrieving messages that arrived before the gateway was started.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'chatId', description: 'Chat ID (e.g. 1234567890@c.us or groupId@g.us)' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Max messages to return (default 50)' })
  @ApiQuery({
    name: 'includeMedia',
    required: false,
    type: Boolean,
    description: 'When true, downloads media (base64) for messages that have it. Slower; default false.',
  })
  @ApiQuery({
    name: 'deep',
    required: false,
    type: Boolean,
    description:
      'When true, raises the limit ceiling from 100 to 2000 for reaching further back in history ' +
      '(whatsapp-web.js only; loads earlier messages on demand). Forces metadata-only (includeMedia ' +
      'is ignored). Large/slow requests may increase WhatsApp rate-limiting risk; default false.',
  })
  @ApiResponse({ status: 200, description: 'Chat history (most recent messages)' })
  async getChatHistory(
    @Param('sessionId') sessionId: string,
    @Param('chatId') chatId: string,
    @Query('limit') limit?: string,
    @Query('includeMedia') includeMedia?: string,
    @Query('deep') deep?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    // Parse the limit defensively: a non-numeric query value (?limit=abc) yields NaN,
    // so fall back to undefined and let the service apply its default + clamp.
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    // A client that disconnects mid-history (includeMedia can mean dozens of multi-MB downloads) must
    // stop the loop: `close` fires on premature disconnect AND after a normal finish — aborting then is
    // a no-op because the loop has already run to completion.
    const abort = new AbortController();
    res?.on('close', () => abort.abort());
    return this.messageService.getChatHistory(
      sessionId,
      chatId,
      parsedLimit !== undefined && !Number.isNaN(parsedLimit) ? parsedLimit : undefined,
      includeMedia === 'true' || includeMedia === '1',
      deep === 'true' || deep === '1',
      abort.signal,
    );
  }

  @Get(':chatId/:messageId/reactions')
  @ApiOperation({ summary: 'Get reactions for a specific message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'chatId', description: 'Chat ID containing the message' })
  @ApiParam({ name: 'messageId', description: 'Message ID to get reactions for' })
  @ApiResponse({
    status: 200,
    description: 'List of reactions with senders',
  })
  async getReactions(
    @Param('sessionId') sessionId: string,
    @Param('chatId') chatId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.messageService.getMessageReactions(sessionId, chatId, messageId);
  }

  // Three path segments, so it never collides with `:chatId/history` (two) regardless of
  // declaration order — Nest/Express match on segment count first.
  @Get(':chatId/:messageId/media')
  @ApiOperation({ summary: 'Download a message’s archived media' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'chatId', description: 'Chat ID containing the message' })
  @ApiParam({ name: 'messageId', description: 'WhatsApp message ID whose media to download' })
  @ApiResponse({ status: 200, description: 'The archived media bytes, served as an attachment.' })
  @ApiResponse({
    status: 404,
    description:
      'Nothing archived for this message — archiving was off when it arrived, the message carries no ' +
      'media, the media was above the archive cap, retention has since cleared it, or the message ' +
      'was sent BY this account (only inbound media is archived).',
  })
  async getChatMedia(
    @Param('sessionId') sessionId: string,
    @Param('chatId') chatId: string,
    @Param('messageId') messageId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, mimetype } = await this.messageService.getChatMedia(sessionId, chatId, messageId);
    // attachment + nosniff together: the mimetype is already reduced to an inert set, and forcing a
    // download means even a mistake there cannot render as active content on the API origin. The
    // dashboard renders chat media from the inline copy, so nothing depends on inline display here.
    res.set({
      'Content-Type': mimetype,
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'attachment',
    });
    return new StreamableFile(buffer);
  }

  // ========== Delete Message ==========

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Delete a message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 200,
    description: 'Message deleted',
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or message not found',
  })
  async deleteMessage(
    @Param('sessionId') sessionId: string,
    @Body() dto: DeleteMessageDto,
  ): Promise<{ success: boolean }> {
    await this.messageService.deleteMessage(sessionId, dto);
    return { success: true };
  }

  @Delete()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Clear message history',
    description:
      'Hard-deletes the stored local rows matching the same status/direction/date/search filters ' +
      'as GET /. Unlike POST /delete this does not revoke anything on WhatsApp — it drops the local ' +
      'log rows so the history page can be flushed (e.g. all pending or failed rows).',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Only clear rows with these delivery statuses. Repeat the parameter for multiple statuses.',
    enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
    isArray: true,
  })
  @ApiQuery({
    name: 'direction',
    required: false,
    description: 'Only clear rows with this direction.',
    enum: ['incoming', 'outgoing'],
  })
  @ApiQuery({
    name: 'startDate',
    required: false,
    description: 'Only clear rows stored at or after this ISO timestamp',
  })
  @ApiQuery({ name: 'endDate', required: false, description: 'Only clear rows stored at or before this ISO timestamp' })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Only clear rows whose chat ID, sender or body matches this free-text value',
  })
  @ApiQuery({ name: 'chatId', required: false, description: 'Only clear rows for this chat ID' })
  @ApiQuery({ name: 'from', required: false, description: 'Only clear rows sent by this sender' })
  @ApiQuery({
    name: 'id',
    required: false,
    description: 'Only clear these specific stored row ids (UUIDs). Repeat the parameter for multiple ids.',
  })
  @ApiResponse({ status: 200, description: 'The number of rows deleted from the local history' })
  async clearMessages(
    @Param('sessionId') sessionId: string,
    @Query('status') status?: string | string[],
    @Query('direction') direction?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('chatId') chatId?: string,
    @Query('from') from?: string,
    @Query('id') id?: string | string[],
  ): Promise<{ deleted: number }> {
    return this.messageService.clearMessages(sessionId, {
      status: this.parseStatusFilter(status),
      direction: this.parseDirection(direction),
      startDate: this.parseDateOnly('startDate', startDate),
      endDate: this.parseDateOnly('endDate', endDate),
      search,
      chatId,
      from,
      ids: id,
    });
  }

  @Post('vote-poll')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Cast a vote on a poll' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Vote cast' })
  @ApiResponse({ status: 400, description: 'Session not active, or the target message is not a poll' })
  @ApiResponse({ status: 404, description: 'Poll not found in the chat’s recent history' })
  @ApiResponse({ status: 501, description: 'Not supported on the Baileys engine' })
  async votePoll(@Param('sessionId') sessionId: string, @Body() dto: VotePollDto): Promise<{ success: boolean }> {
    return this.messageService.votePoll(sessionId, dto);
  }

  // ========== Pin / Unpin ==========

  @Post('pin')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Pin a message in its chat' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Message pinned' })
  @ApiResponse({
    status: 400,
    description: 'Session not active, or durationSeconds is not one of 86400 / 604800 / 2592000',
  })
  @ApiResponse({ status: 403, description: 'The engine refused the pin — in a group only admins may pin' })
  @ApiResponse({ status: 404, description: 'Message not found in the chat' })
  async pinMessage(@Param('sessionId') sessionId: string, @Body() dto: PinMessageDto): Promise<{ success: boolean }> {
    return this.messageService.pinMessage(sessionId, dto);
  }

  @Post('unpin')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Remove a message’s pin' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Message unpinned' })
  @ApiResponse({ status: 400, description: 'Session not active' })
  @ApiResponse({ status: 403, description: 'The engine refused the unpin — in a group only admins may unpin' })
  @ApiResponse({ status: 404, description: 'Message not found in the chat' })
  async unpinMessage(
    @Param('sessionId') sessionId: string,
    @Body() dto: UnpinMessageDto,
  ): Promise<{ success: boolean }> {
    return this.messageService.unpinMessage(sessionId, dto);
  }

  @Post('star')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Star or unstar a message' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 200,
    description:
      'Instruction delivered. On whatsapp-web.js the engine silently ignores a message it will not ' +
      'star, so this does not guarantee the star is set.',
  })
  @ApiResponse({ status: 400, description: 'Session not active' })
  @ApiResponse({ status: 404, description: 'Message not found in the chat' })
  async starMessage(@Param('sessionId') sessionId: string, @Body() dto: StarMessageDto): Promise<{ success: boolean }> {
    return this.messageService.starMessage(sessionId, dto);
  }

  // ========== Edit Message ==========

  @Post('edit')
  @HttpCode(HttpStatus.OK)
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Edit the text of a message sent by this account' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 200,
    description: 'Message edited',
    type: MessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active, invalid request, or the send was blocked by a plugin',
  })
  @ApiResponse({
    status: 403,
    description: 'The message was not sent by this account, or the engine refused the edit',
  })
  @ApiResponse({ status: 404, description: 'Message not found' })
  async edit(@Param('sessionId') sessionId: string, @Body() dto: EditMessageDto): Promise<MessageResponseDto> {
    return this.messageService.editMessage(sessionId, dto);
  }

  @Post('resend-bulk')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Re-send stored text messages in bulk',
    description:
      'Re-sends stored outgoing text messages by their local row ids. Each id produces a NEW outbound ' +
      'send (the original row is kept). Non-text or incoming rows are reported as skipped, never sent.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 201, description: 'Per-message resend outcomes' })
  @ApiResponse({ status: 400, description: 'Session not active or invalid request' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  async resendBulk(@Param('sessionId') sessionId: string, @Body() dto: ResendBulkMessageDto) {
    return this.messageService.resendBulk(sessionId, dto.ids);
  }

  // ========== Bulk Messaging ==========

  @Post('send-bulk')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send messages to multiple recipients (async batch processing)' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({
    status: 202,
    description: 'Batch created and processing started',
    type: BulkMessageResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Session not active or invalid request',
  })
  async sendBulk(
    @Param('sessionId') sessionId: string,
    @Body() dto: SendBulkMessageDto,
  ): Promise<BulkMessageResponseDto> {
    const batch = await this.bulkMessageService.createBatch(sessionId, dto);
    const estimatedTime = new Date(Date.now() + batch.messages.length * (batch.options?.delayBetweenMessages || 3000));

    return {
      batchId: batch.batchId,
      status: batch.status,
      totalMessages: batch.messages.length,
      estimatedCompletionTime: estimatedTime.toISOString(),
      scheduledAt: batch.scheduleAt ? batch.scheduleAt.toISOString() : null,
      statusUrl: `/api/sessions/${sessionId}/messages/batch/${batch.batchId}`,
    };
  }

  @Get(['batch', 'bulk'])
  @ApiOperation({ summary: 'List bulk batches for a session (filter by status, e.g. scheduled)' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiQuery({ name: 'status', required: false, enum: BatchStatus, description: 'Only batches in this status' })
  @ApiQuery({ name: 'limit', required: false, description: 'Max batches to return (1–200, default 50)' })
  @ApiQuery({ name: 'offset', required: false, description: 'Batches to skip (default 0)' })
  @ApiResponse({ status: 200, description: 'Batch summaries, newest first' })
  async listBatches(
    @Param('sessionId') sessionId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    if (status !== undefined && !Object.values(BatchStatus).includes(status as BatchStatus)) {
      throw new BadRequestException(`status must be one of: ${Object.values(BatchStatus).join(', ')}`);
    }
    const batches = await this.bulkMessageService.listBatches(sessionId, {
      status: status as BatchStatus | undefined,
      limit: limit === undefined ? undefined : Number(limit),
      offset: offset === undefined ? undefined : Number(offset),
    });
    return batches.map(batch => ({
      batchId: batch.batchId,
      status: batch.status,
      totalMessages: batch.messages.length,
      progress: batch.progress,
      scheduledAt: batch.scheduleAt ? batch.scheduleAt.toISOString() : null,
      scheduleWindowMinutes: batch.scheduleWindowMinutes ?? 0,
      createdAt: batch.createdAt,
      startedAt: batch.startedAt,
      completedAt: batch.completedAt,
    }));
  }

  @Get('batch/:batchId')
  @ApiOperation({ summary: 'Get batch processing status' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'batchId', description: 'Batch ID' })
  @ApiResponse({
    status: 200,
    description: 'Batch status and progress',
  })
  @ApiResponse({
    status: 404,
    description: 'Batch not found',
  })
  async getBatchStatus(@Param('sessionId') sessionId: string, @Param('batchId') batchId: string) {
    const batch = await this.bulkMessageService.getBatchStatus(sessionId, batchId);
    return {
      batchId: batch.batchId,
      status: batch.status,
      progress: batch.progress,
      results: batch.results,
      scheduledAt: batch.scheduleAt ? batch.scheduleAt.toISOString() : null,
      scheduleWindowMinutes: batch.scheduleWindowMinutes ?? 0,
      startedAt: batch.startedAt,
      completedAt: batch.completedAt,
    };
  }

  @Post(['batch/:batchId/cancel', 'bulk/:batchId/cancel'])
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a running batch' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'batchId', description: 'Batch ID' })
  @ApiResponse({
    status: 200,
    description: 'Batch cancelled',
  })
  @ApiResponse({
    status: 400,
    description: 'Batch already completed, cancelled, or failed (terminal statuses are exclusive)',
  })
  @ApiResponse({
    status: 404,
    description: 'Batch not found',
  })
  async cancelBatch(@Param('sessionId') sessionId: string, @Param('batchId') batchId: string) {
    const batch = await this.bulkMessageService.cancelBatch(sessionId, batchId);
    return {
      batchId: batch.batchId,
      status: batch.status,
      progress: batch.progress,
    };
  }

  @Post(['bulk/:batchId/reschedule', 'batch/:batchId/reschedule'])
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reschedule a scheduled bulk batch to a new due time' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'batchId', description: 'Batch ID' })
  @ApiResponse({
    status: 200,
    description: 'Batch rescheduled',
  })
  @ApiResponse({
    status: 409,
    description: 'Batch is not in scheduled status',
  })
  @ApiResponse({
    status: 404,
    description: 'Batch not found',
  })
  async rescheduleBatch(
    @Param('sessionId') sessionId: string,
    @Param('batchId') batchId: string,
    @Body() dto: RescheduleBulkDto,
  ) {
    const batch = await this.bulkMessageService.rescheduleBatch(sessionId, batchId, dto.scheduleAt);
    return {
      batchId: batch.batchId,
      status: batch.status,
      scheduledAt: batch.scheduleAt ? batch.scheduleAt.toISOString() : null,
      scheduleWindowMinutes: batch.scheduleWindowMinutes ?? 0,
      progress: batch.progress,
    };
  }
}
