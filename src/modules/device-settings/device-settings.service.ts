import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Session } from '../session/entities/session.entity';
import { normalizePhone } from '../phonebook/phone.util';
import { createLogger } from '../../common/services/logger.service';
import { defaultSessionSettings, SessionSettings } from './entities/session-settings.entity';
import { QuickReply } from './entities/quick-reply.entity';
import { UpdateSessionSettingsDto } from './dto/session-settings.dto';

/** Most quick replies one session may carry — bounds stored config and picker size. */
export const QUICK_REPLY_MAX_PER_SESSION = 100;

/**
 * Fonnte-style per-device settings + quick replies. Settings rows are created lazily:
 * reads return the defaults for a session that never PATCHed, so every consumer
 * (projector, automation, webhook gate) can treat settings as always present.
 */
@Injectable()
export class DeviceSettingsService {
  private readonly logger = createLogger('DeviceSettingsService');

  constructor(
    @InjectRepository(SessionSettings, 'main')
    private readonly settingsRepository: Repository<SessionSettings>,
    @InjectRepository(QuickReply, 'main')
    private readonly quickReplyRepository: Repository<QuickReply>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
  ) {}

  /** Settings for a session, defaults when no row exists. Never 404s — hot-path safe. */
  async getSettings(sessionId: string): Promise<SessionSettings> {
    const row = await this.settingsRepository.findOne({ where: { sessionId } });
    return row ?? defaultSessionSettings(sessionId);
  }

  /** API read: like getSettings but 404s for a session that does not exist. */
  async getSettingsForApi(sessionId: string): Promise<SessionSettings> {
    await this.assertSessionExists(sessionId);
    return this.getSettings(sessionId);
  }

  async updateSettings(sessionId: string, dto: UpdateSessionSettingsDto): Promise<SessionSettings> {
    await this.assertSessionExists(sessionId);
    const settings = await this.getSettings(sessionId);
    if (dto.autoread !== undefined) settings.autoread = dto.autoread;
    if (dto.silentRead !== undefined) settings.silentRead = dto.silentRead;
    if (dto.autoreplyScope !== undefined) settings.autoreplyScope = dto.autoreplyScope;
    if (dto.responseSource !== undefined) settings.responseSource = dto.responseSource;
    if (dto.webhookOnConnect !== undefined) settings.webhookOnConnect = dto.webhookOnConnect;
    if (dto.webhookOnStatus !== undefined) settings.webhookOnStatus = dto.webhookOnStatus;
    if (dto.forwardAttachment !== undefined) settings.forwardAttachment = dto.forwardAttachment;
    if (dto.autodelete !== undefined) settings.autodelete = dto.autodelete;
    if (dto.inboxEnabled !== undefined) settings.inboxEnabled = dto.inboxEnabled;
    if (dto.defaultReplyEnabled !== undefined) settings.defaultReplyEnabled = dto.defaultReplyEnabled;
    if (dto.defaultReplyText !== undefined) settings.defaultReplyText = dto.defaultReplyText;
    if (settings.defaultReplyEnabled && !settings.defaultReplyText?.trim()) {
      throw new BadRequestException('defaultReplyText is required when defaultReplyEnabled is true');
    }
    if (dto.ownerNotificationEnabled !== undefined) {
      settings.ownerNotificationEnabled = dto.ownerNotificationEnabled;
    }
    if (dto.ownerPhone !== undefined) {
      settings.ownerPhone = dto.ownerPhone === null ? null : this.normalizeOwnerPhone(dto.ownerPhone);
    }
    if (settings.ownerNotificationEnabled && !settings.ownerPhone) {
      throw new BadRequestException('ownerPhone is required when ownerNotificationEnabled is true');
    }
    const saved = await this.settingsRepository.save(settings);
    this.logger.log('Session settings updated', { sessionId });
    return saved;
  }

  // ── Quick replies ─────────────────────────────────────────────────────────

  async listQuickReplies(sessionId: string): Promise<QuickReply[]> {
    await this.assertSessionExists(sessionId);
    return this.quickReplyRepository.find({ where: { sessionId }, order: { createdAt: 'ASC', id: 'ASC' } });
  }

  async createQuickReply(sessionId: string, label: string, text: string): Promise<QuickReply> {
    await this.assertSessionExists(sessionId);
    const count = await this.quickReplyRepository.count({ where: { sessionId } });
    if (count >= QUICK_REPLY_MAX_PER_SESSION) {
      throw new BadRequestException(
        `Quick reply limit reached for this session (${count}/${QUICK_REPLY_MAX_PER_SESSION}); delete one before adding another`,
      );
    }
    const quickReply = this.quickReplyRepository.create({ sessionId, label: label.trim(), text });
    return this.saveQuickReplyUnique(quickReply);
  }

  async findQuickReply(sessionId: string, id: string): Promise<QuickReply> {
    const quickReply = await this.quickReplyRepository.findOne({ where: { id, sessionId } });
    if (!quickReply) {
      throw new NotFoundException(`Quick reply ${id} not found`);
    }
    return quickReply;
  }

  async updateQuickReply(sessionId: string, id: string, dto: { label?: string; text?: string }): Promise<QuickReply> {
    const quickReply = await this.findQuickReply(sessionId, id);
    if (dto.label !== undefined) quickReply.label = dto.label.trim();
    if (dto.text !== undefined) quickReply.text = dto.text;
    return this.saveQuickReplyUnique(quickReply);
  }

  async removeQuickReply(sessionId: string, id: string): Promise<void> {
    const quickReply = await this.findQuickReply(sessionId, id);
    await this.quickReplyRepository.remove(quickReply);
  }

  /**
   * Resolve a quick reply's text for a rule send. Returns null when the reference is
   * dangling (deleted after the rule was written) so the caller can fall back to the
   * rule's own replyText instead of failing the reply.
   */
  async resolveQuickReplyText(sessionId: string, quickReplyId: string): Promise<string | null> {
    const quickReply = await this.quickReplyRepository.findOne({ where: { id: quickReplyId, sessionId } });
    return quickReply?.text ?? null;
  }

  private normalizeOwnerPhone(ownerPhone: string): string {
    try {
      return normalizePhone(ownerPhone);
    } catch {
      throw new BadRequestException(`ownerPhone '${ownerPhone}' is not a valid phone number`);
    }
  }

  private async saveQuickReplyUnique(quickReply: QuickReply): Promise<QuickReply> {
    try {
      return await this.quickReplyRepository.save(quickReply);
    } catch (error) {
      if (error instanceof Error && /unique/i.test(error.message)) {
        throw new BadRequestException(`A quick reply labelled '${quickReply.label}' already exists for this session`);
      }
      throw error;
    }
  }

  private async assertSessionExists(sessionId: string): Promise<void> {
    const count = await this.sessionRepository.count({ where: { id: sessionId } });
    if (count === 0) {
      throw new NotFoundException(`Session ${sessionId} not found`);
    }
  }
}
