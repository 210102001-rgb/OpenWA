import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SubmissionForm } from './entities/submission-form.entity';
import { SubmissionResponse } from './entities/submission-response.entity';
import { Session } from '../session/entities/session.entity';
import { SubmissionService } from './submission.service';
import { SubmissionController } from './submission.controller';
import { ConversationModule } from '../conversation/conversation.module';
import { PhonebookModule } from '../phonebook/phonebook.module';

/**
 * Fonnte-style Submission forms. Imports no SessionModule: session existence is checked
 * through the Session repository directly, and MessageService is resolved lazily (see
 * SubmissionService) — SessionModule reaches this module's runtime through the
 * automation pipeline, so importing it here would close a module cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SubmissionForm, SubmissionResponse], 'main'),
    TypeOrmModule.forFeature([Session], 'data'),
    ConversationModule,
    PhonebookModule,
  ],
  controllers: [SubmissionController],
  providers: [SubmissionService],
  exports: [SubmissionService],
})
export class SubmissionModule {}
