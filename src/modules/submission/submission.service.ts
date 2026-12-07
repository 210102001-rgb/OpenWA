import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import ExcelJS from 'exceljs';
import { createLogger } from '../../common/services/logger.service';
import { renderTemplate } from '../../common/utils/template-render';
import { redactSsrfError, withSafeFetch } from '../../common/security/ssrf-guard';
import type { MessageService } from '../message/message.service';
import { Session } from '../session/entities/session.entity';
import { ActorContext } from '../auth/actor-context';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { ConversationState, SubmissionContext } from '../conversation/entities/conversation-state.entity';
import { normalizeText } from '../conversation/sender-identity';
import { PhonebookService } from '../phonebook/phonebook.service';
import { DEFAULT_COUNTRY_CODE, normalizePhone } from '../phonebook/phone.util';
import { toCsv } from '../phonebook/csv.util';
import { SubmissionForm, SubmissionQuestion } from './entities/submission-form.entity';
import { SubmissionResponse } from './entities/submission-response.entity';
import {
  CreateSubmissionFormDto,
  StartSubmissionDto,
  SubmissionQuestionDto,
  UpdateSubmissionFormDto,
} from './dto/submission.dto';

/** Per-session form cap, mirroring the automation rule cap's reasoning (every inbound message is trigger-checked). */
export const SUBMISSION_MAX_PER_SESSION = 32;
export const SUBMISSION_WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_ANSWER_LENGTH = 4096;

export interface StartSubmissionResult {
  stateId: string;
  formId: string;
  senderPhone: string;
  questionCount: number;
}

/**
 * Fonnte-style Submission forms: a keyword starts a chain of questions over WhatsApp;
 * answers land in submission_responses and fan out to admin numbers, an optional webhook,
 * and an optional phonebook group. The runtime half (findTrigger/startFromInbound/
 * handleAnswer) is driven by AutomationRulesService's inbound pipeline and never throws
 * into the receive path; the CRUD half is owner-scoped with the session fence applied
 * (session-restricted keys only reach their own sessions' forms, misses are 404).
 *
 * MessageService is resolved lazily via ModuleRef, the same escape hatch the automation
 * service uses: MessageModule imports SessionModule, and SessionModule (through the
 * projector) reaches this module's runtime, so a constructor dependency would cycle.
 */
@Injectable()
export class SubmissionService {
  private readonly logger = createLogger('SubmissionService');

  private messageService?: MessageService;

  constructor(
    @InjectRepository(SubmissionForm, 'main')
    private readonly formRepository: Repository<SubmissionForm>,
    @InjectRepository(SubmissionResponse, 'main')
    private readonly responseRepository: Repository<SubmissionResponse>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
    private readonly conversationState: ConversationStateService,
    private readonly phonebookService: PhonebookService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  // ── Scoping helpers ────────────────────────────────────────────────────────

  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  private sessionFence(actor: ActorContext): string[] | null {
    return actor.allowedSessions && actor.allowedSessions.length > 0 ? actor.allowedSessions : null;
  }

  /** Session must exist (400) and sit inside the caller's session fence (403). */
  private async assertSessionUsable(actor: ActorContext, sessionId: string): Promise<void> {
    const session = await this.sessionRepository.findOne({ where: { id: sessionId }, select: { id: true } });
    if (!session) {
      throw new BadRequestException(`Session '${sessionId}' not found`);
    }
    const fence = this.sessionFence(actor);
    if (fence && !fence.includes(sessionId)) {
      throw new ForbiddenException(`Session '${sessionId}' is not accessible with this API key`);
    }
  }

  /** Owner-scoped + session-fenced lookup; every miss is the same 404. */
  private async visibleForm(actor: ActorContext, id: string): Promise<SubmissionForm> {
    const form = await this.formRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    const fence = this.sessionFence(actor);
    if (!form || (fence && !fence.includes(form.sessionId))) {
      throw new NotFoundException(`Submission form ${id} not found`);
    }
    return form;
  }

  // ── Validation ─────────────────────────────────────────────────────────────

  private validateQuestions(questions: SubmissionQuestionDto[]): SubmissionQuestion[] {
    return questions.map((question, i) => {
      const text = question.text?.trim();
      if (!text) {
        throw new BadRequestException(`questions[${i}].text must not be empty`);
      }
      if (question.type === 'choice') {
        const choices = (question.choices ?? []).map(choice => choice.trim()).filter(Boolean);
        if (choices.length < 2 || choices.length > 12) {
          throw new BadRequestException(`questions[${i}] is a choice question and needs 2–12 choices`);
        }
        return { text, type: 'choice' as const, choices };
      }
      return { text, type: 'text' as const };
    });
  }

  private validateAdminNumbers(numbers: string[] | undefined, countryCode: string): string[] {
    const normalized: string[] = [];
    for (const raw of numbers ?? []) {
      try {
        const phone = normalizePhone(raw, countryCode);
        if (!normalized.includes(phone)) normalized.push(phone);
      } catch (err) {
        throw new BadRequestException(
          `Invalid admin number '${raw}': ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return normalized;
  }

  private validateWebhookUrl(raw: string | null | undefined): string | null {
    if (raw === undefined || raw === null || raw.trim() === '') return null;
    let url: URL;
    try {
      url = new URL(raw.trim());
    } catch {
      throw new BadRequestException(`Invalid webhookUrl '${raw}'`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new BadRequestException('webhookUrl must use http or https');
    }
    return url.toString();
  }

  private async validateGroup(actor: ActorContext, groupId: string | null | undefined): Promise<string | null> {
    if (groupId === undefined || groupId === null) return null;
    try {
      await this.phonebookService.findGroup(actor, groupId);
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new BadRequestException(`Phonebook group '${groupId}' not found`);
      }
      throw err;
    }
    return groupId;
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  async list(actor: ActorContext, sessionId?: string): Promise<SubmissionForm[]> {
    const fence = this.sessionFence(actor);
    const where: Record<string, unknown> = { ...this.ownerScope(actor) };
    if (sessionId) {
      where.sessionId = sessionId;
      if (fence && !fence.includes(sessionId)) return [];
    } else if (fence) {
      where.sessionId = In(fence);
    }
    return this.formRepository.find({ where, order: { createdAt: 'DESC', id: 'DESC' } });
  }

  async create(actor: ActorContext, dto: CreateSubmissionFormDto): Promise<SubmissionForm> {
    await this.assertSessionUsable(actor, dto.sessionId);
    const existing = await this.formRepository.count({ where: { sessionId: dto.sessionId } });
    if (existing >= SUBMISSION_MAX_PER_SESSION) {
      throw new BadRequestException(
        `Submission form limit reached for this session (${existing}/${SUBMISSION_MAX_PER_SESSION}); delete one before adding another`,
      );
    }
    const countryCode = dto.countryCode ?? DEFAULT_COUNTRY_CODE;
    const form = this.formRepository.create({
      ownerId: actor.ownerId,
      sessionId: dto.sessionId,
      name: dto.name.trim(),
      keyword: dto.keyword.trim(),
      matchLogic: dto.matchLogic ?? 'exact',
      opening: dto.opening,
      questions: this.validateQuestions(dto.questions),
      closing: dto.closing,
      cancelMessage: dto.cancelMessage,
      cancelKeyword: dto.cancelKeyword?.trim() || 'batal',
      adminNumbers: this.validateAdminNumbers(dto.adminNumbers, countryCode),
      webhookUrl: this.validateWebhookUrl(dto.webhookUrl),
      saveToGroupId: await this.validateGroup(actor, dto.saveToGroupId),
      enabled: dto.enabled ?? true,
    });
    const saved = await this.formRepository.save(form);
    this.logger.log('Submission form created', { formId: saved.id, sessionId: saved.sessionId });
    return saved;
  }

  async findOne(actor: ActorContext, id: string): Promise<SubmissionForm> {
    return this.visibleForm(actor, id);
  }

  async update(actor: ActorContext, id: string, dto: UpdateSubmissionFormDto): Promise<SubmissionForm> {
    const form = await this.visibleForm(actor, id);
    const countryCode = dto.countryCode ?? DEFAULT_COUNTRY_CODE;
    if (dto.sessionId !== undefined && dto.sessionId !== form.sessionId) {
      await this.assertSessionUsable(actor, dto.sessionId);
      form.sessionId = dto.sessionId;
    }
    if (dto.name !== undefined) form.name = dto.name.trim();
    if (dto.keyword !== undefined) form.keyword = dto.keyword.trim();
    if (dto.matchLogic !== undefined) form.matchLogic = dto.matchLogic;
    if (dto.opening !== undefined) form.opening = dto.opening;
    if (dto.questions !== undefined) form.questions = this.validateQuestions(dto.questions);
    if (dto.closing !== undefined) form.closing = dto.closing;
    if (dto.cancelMessage !== undefined) form.cancelMessage = dto.cancelMessage;
    if (dto.cancelKeyword !== undefined) form.cancelKeyword = dto.cancelKeyword.trim() || 'batal';
    if (dto.adminNumbers !== undefined) form.adminNumbers = this.validateAdminNumbers(dto.adminNumbers, countryCode);
    if (dto.webhookUrl !== undefined) form.webhookUrl = this.validateWebhookUrl(dto.webhookUrl);
    if (dto.saveToGroupId !== undefined) form.saveToGroupId = await this.validateGroup(actor, dto.saveToGroupId);
    if (dto.enabled !== undefined) form.enabled = dto.enabled;
    return this.formRepository.save(form);
  }

  async remove(actor: ActorContext, id: string): Promise<void> {
    const form = await this.visibleForm(actor, id);
    await this.responseRepository.delete({ formId: form.id });
    await this.conversationState.clearByRef('submission', form.id);
    await this.formRepository.remove(form);
    this.logger.log('Submission form deleted', { formId: form.id });
  }

  // ── Responses ──────────────────────────────────────────────────────────────

  async listResponses(
    actor: ActorContext,
    formId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ data: SubmissionResponse[]; total: number }> {
    const form = await this.visibleForm(actor, formId);
    const take = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
    const skip = Math.max(Math.trunc(offset) || 0, 0);
    const [data, total] = await this.responseRepository.findAndCount({
      where: { formId: form.id },
      order: { completedAt: 'DESC', id: 'DESC' },
      take,
      skip,
    });
    return { data, total };
  }

  /** Export rows: phone, name, completedAt, then one column per (current) question, answers by position. */
  private async exportRows(actor: ActorContext, formId: string): Promise<string[][]> {
    const form = await this.visibleForm(actor, formId);
    const responses = await this.responseRepository.find({
      where: { formId: form.id },
      order: { completedAt: 'ASC', id: 'ASC' },
    });
    const header = ['phone', 'name', 'completedAt', ...form.questions.map(q => q.text)];
    const rows = responses.map(response => [
      response.senderPhone,
      response.senderName ?? '',
      response.completedAt.toISOString(),
      ...form.questions.map((_, i) => response.answers[i]?.answer ?? ''),
    ]);
    return [header, ...rows];
  }

  async exportResponsesCsv(actor: ActorContext, formId: string): Promise<string> {
    return toCsv(await this.exportRows(actor, formId));
  }

  async exportResponsesXlsx(actor: ActorContext, formId: string): Promise<Buffer> {
    const rows = await this.exportRows(actor, formId);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Responses');
    rows.forEach((row, rowIndex) => {
      const sheetRow = sheet.addRow(row);
      if (rowIndex === 0) {
        sheetRow.font = { bold: true };
      } else {
        // Text format keeps phone digits intact when opened in Excel.
        sheetRow.getCell(1).numFmt = '@';
      }
    });
    sheet.columns.forEach((column, i) => {
      column.width = i === 0 ? 18 : i === 1 ? 24 : i === 2 ? 22 : 30;
    });
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  // ── Runtime (driven by the inbound pipeline; never throws) ─────────────────

  /** First enabled form whose keyword matches, in creation order. */
  async findTrigger(sessionId: string, body: string): Promise<SubmissionForm | null> {
    const normalized = normalizeText(body);
    if (!normalized) return null;
    const forms = await this.formRepository.find({
      where: { sessionId, enabled: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    for (const form of forms) {
      const keyword = normalizeText(form.keyword);
      if (!keyword) continue;
      if (form.matchLogic === 'contains' ? normalized.includes(keyword) : normalized === keyword) {
        return form;
      }
    }
    return null;
  }

  /** Keyword-triggered start. A failed opening send clears the state again. */
  async startFromInbound(
    form: SubmissionForm,
    sender: { senderPhone: string; senderName: string | null; chatId: string },
  ): Promise<void> {
    try {
      const state = await this.beginState(form, sender.senderPhone, sender.senderName, sender.chatId);
      const sent = await this.sendOpening(form, sender.chatId, sender.senderPhone, sender.senderName);
      if (!sent) {
        await this.conversationState.clearById(state.id);
        return;
      }
      this.logger.log('Submission started', { formId: form.id, sessionId: form.sessionId });
    } catch (error) {
      this.logger.warn('Submission start failed', {
        formId: form.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * API-triggered start: same flow as a keyword start, addressed to an explicit phone.
   * Runs even when the form's trigger is disabled (the API call is the explicit intent).
   * A refused opening send clears the state and surfaces as a precise 400.
   */
  async startViaApi(actor: ActorContext, formId: string, dto: StartSubmissionDto): Promise<StartSubmissionResult> {
    const form = await this.visibleForm(actor, formId);
    let phone: string;
    try {
      phone = normalizePhone(dto.phone, dto.countryCode ?? DEFAULT_COUNTRY_CODE);
    } catch (err) {
      throw new BadRequestException(
        `Invalid phone '${dto.phone}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const chatId = `${phone}@c.us`;
    const state = await this.beginState(form, phone, dto.name ?? null, chatId);
    try {
      await this.sendOpeningOrThrow(form, chatId, phone, dto.name ?? null);
    } catch (error) {
      await this.conversationState.clearById(state.id);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        `Could not start submission: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.logger.log('Submission started via API', { formId: form.id, sessionId: form.sessionId });
    return { stateId: state.id, formId: form.id, senderPhone: phone, questionCount: form.questions.length };
  }

  /**
   * Start a form by id for the flow engine's start_submission node. The form must belong
   * to the run's session; a missing or foreign form returns false so the flow can end
   * quietly instead of failing the chat. Like the API start, this is explicit intent, so
   * a form whose keyword trigger is disabled still starts. Starting replaces the sender's
   * conversation state with the submission state (one in-flight conversation per sender),
   * which is what ends the calling flow.
   */
  async startById(
    formId: string,
    sessionId: string,
    sender: { senderPhone: string; senderName: string | null; chatId: string },
  ): Promise<boolean> {
    const form = await this.formRepository.findOne({ where: { id: formId } });
    if (!form || form.sessionId !== sessionId) return false;
    await this.startFromInbound(form, sender);
    return true;
  }

  /** Consume one message as the answer to the state's current question. Never throws. */
  async handleAnswer(state: ConversationState, body: string, senderName: string | null): Promise<void> {
    try {
      await this.handleAnswerInner(state, body, senderName);
    } catch (error) {
      this.logger.warn('Submission answer handling failed', {
        formId: state.refId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async handleAnswerInner(state: ConversationState, body: string, senderName: string | null): Promise<void> {
    const form = await this.formRepository.findOne({ where: { id: state.refId } });
    if (!form) {
      await this.conversationState.clearById(state.id);
      return;
    }
    const context = state.context as SubmissionContext;
    const name = senderName ?? context.senderName ?? null;
    const variables = { name: name ?? state.senderPhone, sender: state.senderPhone };

    if (normalizeText(body) === normalizeText(form.cancelKeyword)) {
      await this.sendText(form.sessionId, context.chatId, renderTemplate(form.cancelMessage, variables));
      await this.conversationState.clearById(state.id);
      this.logger.log('Submission cancelled', { formId: form.id });
      return;
    }

    const question = form.questions[state.stepIndex];
    if (!question) {
      // The form was edited under the in-flight run; nothing sane to ask next.
      await this.conversationState.clearById(state.id);
      return;
    }

    const parsed = this.parseAnswer(question, body);
    if (parsed === null) {
      const prefix = question.type === 'choice' ? 'Pilihan tidak dikenali.' : 'Mohon balas dengan teks.';
      await this.sendText(form.sessionId, context.chatId, `${prefix}\n\n${this.renderQuestion(question, variables)}`);
      await this.conversationState.progress(state, {});
      return;
    }

    const answers = [...context.answers, { question: question.text, answer: parsed }];
    const nextIndex = state.stepIndex + 1;

    if (nextIndex < form.questions.length) {
      // Record the answer before sending the next question: a dead engine must not lose it.
      await this.conversationState.progress(state, {
        stepIndex: nextIndex,
        context: { ...context, senderName: name ?? undefined, answers },
      });
      await this.sendText(form.sessionId, context.chatId, this.renderQuestion(form.questions[nextIndex], variables));
      return;
    }

    // Completion: the stored response is the durable artifact — save it before any send.
    const response = await this.responseRepository.save(
      this.responseRepository.create({
        formId: form.id,
        sessionId: form.sessionId,
        senderPhone: state.senderPhone,
        senderName: name,
        answers,
        completedAt: new Date(),
      }),
    );
    await this.conversationState.clearById(state.id);
    this.logger.log('Submission completed', { formId: form.id, responseId: response.id });

    await this.sendText(form.sessionId, context.chatId, renderTemplate(form.closing, variables));
    await this.notifyAdmins(form, response);
    if (form.webhookUrl) {
      void this.deliverWebhook(form, response);
    }
    if (form.saveToGroupId) {
      await this.saveToGroup(form, response);
    }
  }

  // ── Runtime helpers ────────────────────────────────────────────────────────

  private async beginState(
    form: SubmissionForm,
    senderPhone: string,
    senderName: string | null,
    chatId: string,
  ): Promise<ConversationState> {
    const context: SubmissionContext = { chatId, senderName: senderName ?? undefined, answers: [] };
    return this.conversationState.start(form.sessionId, senderPhone, 'submission', form.id, context);
  }

  private async sendOpening(
    form: SubmissionForm,
    chatId: string,
    senderPhone: string,
    senderName: string | null,
  ): Promise<boolean> {
    try {
      await this.sendOpeningOrThrow(form, chatId, senderPhone, senderName);
      return true;
    } catch (error) {
      this.logger.warn('Submission opening send failed', {
        formId: form.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private async sendOpeningOrThrow(
    form: SubmissionForm,
    chatId: string,
    senderPhone: string,
    senderName: string | null,
  ): Promise<void> {
    const variables = { name: senderName ?? senderPhone, sender: senderPhone };
    const messageService = this.resolveMessageService();
    if (!messageService) {
      throw new BadRequestException('Message sending is unavailable');
    }
    await messageService.sendText(form.sessionId, {
      chatId,
      text: renderTemplate(form.opening, variables),
    });
    await messageService.sendText(form.sessionId, {
      chatId,
      text: this.renderQuestion(form.questions[0], variables),
    });
  }

  private renderQuestion(question: SubmissionQuestion, variables: Record<string, string>): string {
    const text = renderTemplate(question.text, variables);
    if (question.type !== 'choice' || !question.choices?.length) return text;
    const list = question.choices.map((choice, i) => `${i + 1}. ${choice}`).join('\n');
    return `${text}\n\n${list}`;
  }

  /** The accepted answer text, or null when the reply does not answer the question. */
  private parseAnswer(question: SubmissionQuestion, body: string): string | null {
    const trimmed = body.trim();
    if (question.type === 'text') {
      return trimmed ? trimmed.slice(0, MAX_ANSWER_LENGTH) : null;
    }
    const choices = question.choices ?? [];
    const input = normalizeText(body);
    if (/^\d+$/.test(input)) {
      const n = Number.parseInt(input, 10);
      return n >= 1 && n <= choices.length ? choices[n - 1] : null;
    }
    const exact = choices.find(choice => normalizeText(choice) === input);
    if (exact) return exact;
    if (input.length >= 2) {
      const contains = choices.find(choice => {
        const label = normalizeText(choice);
        return label.includes(input) || input.includes(label);
      });
      if (contains) return contains;
    }
    return null;
  }

  private async notifyAdmins(form: SubmissionForm, response: SubmissionResponse): Promise<void> {
    if (form.adminNumbers.length === 0) return;
    const lines = [
      `Submission baru: ${form.name}`,
      `Dari: ${response.senderName ?? response.senderPhone} (${response.senderPhone})`,
      '',
      ...response.answers.flatMap((answer, i) => [`${i + 1}. ${answer.question}`, `→ ${answer.answer}`]),
    ];
    const text = lines.join('\n');
    for (const admin of form.adminNumbers) {
      await this.sendText(form.sessionId, `${admin}@c.us`, text);
    }
  }

  /** Fire-and-forget completion webhook through the SSRF guard; failures only log. */
  async deliverWebhook(form: SubmissionForm, response: SubmissionResponse): Promise<void> {
    if (!form.webhookUrl) return;
    const payload = {
      formId: form.id,
      formName: form.name,
      sessionId: form.sessionId,
      sender: response.senderPhone,
      answers: response.answers,
      completedAt: response.completedAt.toISOString(),
    };
    try {
      await withSafeFetch(
        form.webhookUrl,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(SUBMISSION_WEBHOOK_TIMEOUT_MS),
        },
        res => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
        },
      );
      this.logger.log('Submission webhook delivered', { formId: form.id, responseId: response.id });
    } catch (error) {
      this.logger.warn(
        `Submission webhook failed for form ${form.id}: ${redactSsrfError(error, this.logger, 'a submission webhook')}`,
      );
    }
  }

  private async saveToGroup(form: SubmissionForm, response: SubmissionResponse): Promise<void> {
    if (!form.saveToGroupId) return;
    const variables: Record<string, string> = {};
    response.answers.forEach((answer, i) => {
      variables[`var${i + 1}`] = answer.answer;
    });
    try {
      await this.phonebookService.upsertContact(
        { ownerId: form.ownerId, isAdmin: false, allowedSessions: null },
        {
          name: response.senderName ?? undefined,
          phone: response.senderPhone,
          variables,
          groupId: form.saveToGroupId,
        },
      );
    } catch (error) {
      this.logger.warn('Submission save-to-group failed', {
        formId: form.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Send one runtime message; false (never throws) when the send path refuses. */
  private async sendText(sessionId: string, chatId: string, text: string): Promise<boolean> {
    try {
      const messageService = this.resolveMessageService();
      if (!messageService) return false;
      await messageService.sendText(sessionId, { chatId, text });
      return true;
    } catch (error) {
      this.logger.warn('Submission message send failed', {
        sessionId,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private resolveMessageService(): MessageService | undefined {
    if (!this.messageService) {
      try {
        // Deferred require, same cycle-avoidance as AutomationRulesService (see class doc).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { MessageService: token } = require('../message/message.service') as {
          MessageService: new (...args: never[]) => MessageService;
        };
        this.messageService = this.moduleRef?.get(token, { strict: false });
      } catch (error) {
        this.logger.warn('MessageService is not resolvable; submission sends are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.messageService;
  }
}
