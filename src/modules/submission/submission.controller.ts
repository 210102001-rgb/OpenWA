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
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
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

const UNAUTHORIZED = 'Missing or invalid API key (also revoked or expired keys, and keys used from a disallowed IP).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const FORM_NOT_FOUND =
  'No such form visible to the caller (unknown id, another owner’s form, or a form on a session ' +
  'outside this key’s scope — all are the same 404).';
const INVALID_FORM =
  'Invalid form: DTO validation failed, the session does not exist, the per-session form limit is ' +
  'reached, a question text is empty, a choice question does not hold 2–12 choices, an admin number ' +
  'is not a valid phone, the webhookUrl is not a valid http(s) URL, or the saveToGroupId phonebook ' +
  'group does not exist for the caller.';

@ApiTags('submissions')
@Controller('submissions')
export class SubmissionController {
  constructor(private readonly submissionService: SubmissionService) {}

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List submission forms visible to the caller',
    description:
      'Lists the submission forms the caller may see — their own forms (admins see every owner’s), ' +
      'narrowed to the key’s session scope when the key is session-restricted — newest first. ' +
      'Filtering by a session outside the key’s scope returns an empty list, not an error.',
  })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Only forms listening on this session (device)',
    example: 'my-bot',
  })
  @ApiResponse({ status: 200, description: 'Forms, newest first.', type: [SubmissionFormResponseDto] })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async list(
    @CurrentApiKey() apiKey: ApiKey,
    @Query('sessionId') sessionId?: string,
  ): Promise<SubmissionFormResponseDto[]> {
    const forms = await this.submissionService.list(actorFromApiKey(apiKey), sessionId);
    return forms.map(form => SubmissionFormResponseDto.fromEntity(form));
  }

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create a submission form (keyword-triggered question chain)',
    description:
      'Creates a keyword-triggered question chain on a session. While the session’s responseSource is ' +
      '"autoreply", an inbound message matching the keyword (whole-message "exact" or "contains", ' +
      'case-insensitive; the first matching enabled form in creation order wins, ahead of autoreply ' +
      'rules) starts the form — under responseSource "flow" the keyword stays silent and forms start ' +
      'from flow start_submission nodes instead. The respondent is sent the opening message ' +
      'and then the questions one at a time — choice questions render as a numbered list and accept ' +
      'the number or the label, and an unrecognized answer re-asks the same question. The cancel ' +
      'keyword ends the run with the cancel message. On completion the response is stored, the closing ' +
      'message is sent, admin numbers receive a summary, the webhookUrl (when set) gets a JSON POST ' +
      'with { formId, formName, sessionId, sender, answers, completedAt }, and the respondent is saved ' +
      'into the saveToGroupId phonebook group (answers as var1..varN) when one is set. Admin numbers ' +
      'are normalized and de-duplicated on save.',
  })
  @ApiBody({
    type: CreateSubmissionFormDto,
    examples: {
      memberRegistration: {
        summary: 'Member registration with one text and one choice question',
        value: {
          sessionId: 'my-bot',
          name: 'Pendaftaran member',
          keyword: 'daftar',
          matchLogic: 'exact',
          opening: 'Halo {{name}}! Kami tanya beberapa hal untuk pendaftaran ya.',
          questions: [
            { text: 'Siapa nama lengkap kamu?', type: 'text' },
            { text: 'Pilih paket member:', type: 'choice', choices: ['Basic', 'Premium'] },
          ],
          closing: 'Terima kasih, pendaftaranmu kami terima!',
          cancelMessage: 'Pendaftaran dibatalkan. Ketik "daftar" untuk mulai lagi.',
          cancelKeyword: 'batal',
          adminNumbers: ['081234567890'],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Form created.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 400, description: INVALID_FORM, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'The session is outside this key’s session scope, or the key lacks the operator role.',
    type: ApiErrorResponseDto,
  })
  async create(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateSubmissionFormDto,
  ): Promise<SubmissionFormResponseDto> {
    return SubmissionFormResponseDto.fromEntity(await this.submissionService.create(actorFromApiKey(apiKey), dto));
  }

  @Get(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one submission form',
    description: 'Returns the form with its questions, messages, and completion fan-out settings.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The form.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
  async findOne(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<SubmissionFormResponseDto> {
    return SubmissionFormResponseDto.fromEntity(await this.submissionService.findOne(actorFromApiKey(apiKey), id));
  }

  @Patch(':id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a submission form',
    description:
      'Partially updates a form; omitted fields keep their stored values, and null clears webhookUrl ' +
      'or saveToGroupId. Sent fields are validated exactly like on create (questions, admin numbers, ' +
      'webhook URL, group), and moving the form to another session checks that session exists and is ' +
      'inside the key’s scope. Editing the questions under an in-flight run can end that run at its ' +
      'next answer if its current question no longer exists.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateSubmissionFormDto,
    examples: {
      disableTrigger: {
        summary: 'Disable the keyword trigger (API starts still work)',
        value: { enabled: false },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated form.', type: SubmissionFormResponseDto })
  @ApiResponse({ status: 400, description: INVALID_FORM, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'The target session of a session move is outside this key’s scope, or the key lacks the operator role.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Delete a submission form, its responses, and in-flight runs',
    description:
      'Deletes the form together with every stored response and any in-flight run, so respondents ' +
      'mid-form stop being asked questions. This is not recoverable — export the responses first if ' +
      'they matter.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Form deleted.' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
  async remove(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.submissionService.remove(actorFromApiKey(apiKey), id);
  }

  @Post(':id/start')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Start the form for one respondent (sends opening + question 1)',
    description:
      'Starts the form for one explicit phone number: the opening message and question 1 are sent ' +
      'immediately, and the respondent’s following inbound messages are consumed as answers until the ' +
      'form completes or is cancelled. The API call is explicit intent, so the form starts even when ' +
      'its keyword trigger is disabled (enabled=false). Starting replaces any conversation the ' +
      'respondent already has in flight on this session. If the opening cannot be sent (for example ' +
      'the session is not connected), the half-started run is discarded and the send failure is ' +
      'returned instead of a 202.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: StartSubmissionDto,
    examples: {
      startForRespondent: {
        summary: 'Start the form for one respondent',
        value: { phone: '081234567890', name: 'Budi' },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: 'Form started; answers arrive as inbound messages.',
    type: StartSubmissionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'DTO validation failed, the phone is not a valid number, or the opening message could not be ' +
      'sent (the run is discarded; send-path errors surface with their own status when they carry one).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
  async start(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: StartSubmissionDto,
  ): Promise<StartSubmissionResponseDto> {
    return this.submissionService.startViaApi(actorFromApiKey(apiKey), id, dto);
  }

  @Get(':id/responses')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List completed responses for a form',
    description:
      'Lists the form’s completed responses, newest completion first, each with its question/answer ' +
      'pairs in question order. In-flight and cancelled runs are not stored and never appear here. ' +
      'Non-numeric limit/offset values fall back to the defaults; limit is clamped to 1–200.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size 1–200 (default 50)', example: 50 })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)', example: 0 })
  @ApiResponse({
    status: 200,
    description: 'Responses page with the total count, newest first.',
    type: SubmissionResponseListDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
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
  @ApiOperation({
    summary: 'Export completed responses (phone, name, completedAt, one column per question)',
    description:
      'Downloads every completed response as a file, oldest completion first. Columns are phone, ' +
      'name, completedAt (ISO 8601), then one column per question of the form’s current question ' +
      'list, with answers matched by position — a response collected under an older question list ' +
      'exports its answers under the current columns. CSV is the default; format=xlsx returns a ' +
      'spreadsheet with the phone column kept as text so leading digits survive Excel.',
  })
  @ApiParam({ name: 'id', description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['csv', 'xlsx'],
    description: 'Export format (default csv)',
    example: 'csv',
  })
  @ApiResponse({
    status: 200,
    description: 'CSV (text/csv) or XLSX download, sent as an attachment.',
    content: {
      'text/csv': { schema: { type: 'string', format: 'binary' } },
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Unsupported export format (only csv and xlsx are accepted).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: FORM_NOT_FOUND, type: ApiErrorResponseDto })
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
