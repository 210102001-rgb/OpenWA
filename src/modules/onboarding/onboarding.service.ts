import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { ActorContext } from '../auth/actor-context';
import { KnowledgeEntry } from '../ai/entities/knowledge-entry.entity';
import { EmailSettingsService } from '../mail/email-settings.service';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { OnboardingProgress } from './entities/onboarding-progress.entity';
import { UpdateOnboardingProgressDto } from './dto/onboarding.dto';
import {
  completionPercent,
  effectiveSteps,
  isCompleted,
  legacyBackfillSteps,
  type OnboardingLiveState,
  type OnboardingProgressView,
} from './onboarding-steps';

/**
 * Guided first-setup progress, owner-scoped like the phonebook/AI surfaces: a caller only ever
 * reads or writes their OWN row; admins may additionally READ another owner's progress
 * (support visibility), never write it. Effective step states merge the stored marks with
 * live system state on every read, so finishing a step outside the wizard (connecting a
 * session on the Sessions page, saving email settings) is reflected immediately — and users
 * who completed setup before the wizard existed are backfilled as completed instead of being
 * nagged.
 */
@Injectable()
export class OnboardingService {
  private readonly logger = createLogger('OnboardingService');

  constructor(
    @InjectRepository(OnboardingProgress, 'main')
    private readonly progressRepository: Repository<OnboardingProgress>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
    @InjectRepository(KnowledgeEntry, 'main')
    private readonly knowledgeRepository: Repository<KnowledgeEntry>,
    private readonly emailSettingsService: EmailSettingsService,
  ) {}

  /** The caller's own progress (created + legacy-backfilled on first read). */
  async getProgress(actor: ActorContext): Promise<OnboardingProgressView> {
    return this.viewFor(actor, actor.ownerId);
  }

  /** Another owner's progress — admin support visibility only. */
  async getProgressForOwner(actor: ActorContext, ownerId: string): Promise<OnboardingProgressView> {
    this.assertCanView(actor, ownerId);
    return this.viewFor(actor, ownerId);
  }

  /** Apply a step mark / dismissal / reset to the caller's OWN progress and return the view. */
  async updateProgress(actor: ActorContext, dto: UpdateOnboardingProgressDto): Promise<OnboardingProgressView> {
    if (dto.step !== undefined && dto.stepStatus === undefined) {
      throw new BadRequestException('stepStatus is required when step is provided');
    }
    if (dto.step === undefined && dto.stepStatus !== undefined) {
      throw new BadRequestException('step is required when stepStatus is provided');
    }

    const row = await this.ensureRow(actor, actor.ownerId);

    if (dto.reset) {
      row.steps = {};
      row.dismissed = false;
      row.completedAt = null;
    }
    if (dto.step !== undefined && dto.stepStatus !== undefined) {
      row.steps = { ...row.steps, [dto.step]: dto.stepStatus };
    }
    if (dto.dismissed !== undefined) {
      row.dismissed = dto.dismissed;
    }

    const view = await this.toView(actor, row);
    row.completedAt = view.completed ? (row.completedAt ?? new Date()) : null;
    const saved = await this.progressRepository.save(row);
    this.logger.log('Onboarding progress updated', {
      ownerId: actor.ownerId,
      step: dto.step,
      stepStatus: dto.stepStatus,
      dismissed: saved.dismissed,
      completed: view.completed,
    });
    return { ...view, completedAt: saved.completedAt, updatedAt: saved.updatedAt };
  }

  private assertCanView(actor: ActorContext, ownerId: string): void {
    if (ownerId !== actor.ownerId && !actor.isAdmin) {
      throw new ForbiddenException('Onboarding progress belongs to another user');
    }
  }

  private async viewFor(actor: ActorContext, ownerId: string): Promise<OnboardingProgressView> {
    const row = await this.ensureRow(actor, ownerId);
    return this.toView(actor, row);
  }

  /**
   * Load the owner's row, creating it on first contact. A legacy user (ready session +
   * configured email, no row) is backfilled as fully completed so the wizard never nags
   * them; a genuinely new user starts with an empty map and live derivation fills the rest.
   */
  private async ensureRow(actor: ActorContext, ownerId: string): Promise<OnboardingProgress> {
    const existing = await this.progressRepository.findOne({ where: { ownerId } });
    if (existing) return existing;

    const live = await this.liveState(actor, ownerId);
    const backfill = legacyBackfillSteps(live);
    const row = this.progressRepository.create({
      ownerId,
      steps: backfill ?? {},
      dismissed: false,
      completedAt: backfill ? new Date() : null,
    });
    const saved = await this.progressRepository.save(row);
    if (backfill) {
      this.logger.log('Onboarding backfilled as completed for legacy user', { ownerId });
    }
    return saved;
  }

  private async toView(actor: ActorContext, row: OnboardingProgress): Promise<OnboardingProgressView> {
    const live = await this.liveState(actor, row.ownerId);
    const steps = effectiveSteps(row.steps ?? {}, live);
    const completed = isCompleted(steps);

    // Persist a completion the live state just earned (e.g. the session connected outside
    // the wizard) so completedAt survives even if the session later disconnects.
    if (completed && !row.completedAt) {
      row.completedAt = new Date();
      row.steps = Object.fromEntries(steps.map(step => [step.key, step.status]));
      await this.progressRepository.save(row);
    }

    return {
      ownerId: row.ownerId,
      steps,
      completed,
      dismissed: row.dismissed,
      completedAt: completed ? row.completedAt : null,
      percent: completionPercent(steps),
      live,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * Live setup signals for an owner. Sessions carry no owner column — visibility follows the
   * caller's allowedSessions scope exactly like SessionService.findAll (unscoped/admin keys
   * see every session). When an admin inspects another owner, their own unscoped view is
   * used, matching the admin-sees-all model of the other owner-scoped surfaces.
   */
  private async liveState(actor: ActorContext, ownerId: string): Promise<OnboardingLiveState> {
    const scope = ownerId === actor.ownerId ? actor.allowedSessions : null;
    const readyCount = await this.sessionRepository.count({
      where: {
        status: SessionStatus.READY,
        ...(scope && scope.length > 0 ? { id: In(scope) } : {}),
      },
    });
    const email = await this.emailSettingsService.getEffective();
    const knowledgeCount = await this.knowledgeRepository.count({ where: { ownerId } });
    return {
      hasReadySession: readyCount > 0,
      emailConfigured: email.enabled && !!email.host,
      knowledgeCount,
    };
  }
}
