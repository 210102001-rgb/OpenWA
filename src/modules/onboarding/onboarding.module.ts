import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KnowledgeEntry } from '../ai/entities/knowledge-entry.entity';
import { MailModule } from '../mail/mail.module';
import { Session } from '../session/entities/session.entity';
import { OnboardingProgress } from './entities/onboarding-progress.entity';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';

/**
 * Guided first-setup checklist. Reads live setup signals through repositories + the mail
 * settings service only (no SessionModule/AiModule import), so it adds no module cycle:
 * the session step derives from the sessions table, email from EmailSettingsService, and
 * knowledge from the owner's knowledge_entries count.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([OnboardingProgress, KnowledgeEntry], 'main'),
    TypeOrmModule.forFeature([Session], 'data'),
    MailModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
