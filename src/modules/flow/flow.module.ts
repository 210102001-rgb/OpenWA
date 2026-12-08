import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Flow } from './entities/flow.entity';
import { FlowService } from './flow.service';
import { FlowRuntimeService } from './flow-runtime.service';
import { FlowSchedulerService } from './flow-scheduler.service';
import { FlowController } from './flow.controller';
import { Session } from '../session/entities/session.entity';
import { SubmissionForm } from '../submission/entities/submission-form.entity';
import { ConversationModule } from '../conversation/conversation.module';
import { RotatorModule } from '../rotator/rotator.module';
import { SubmissionModule } from '../submission/submission.module';
import { AiModule } from '../ai/ai.module';

/**
 * Fase 4 flow engine: visual node-graph automations per session. Imports no
 * SessionModule/MessageModule (repositories + lazy MessageService only), so the
 * automation pipeline can reach the runtime without a module cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Flow, SubmissionForm], 'main'),
    TypeOrmModule.forFeature([Session], 'data'),
    ConversationModule,
    RotatorModule,
    SubmissionModule,
    AiModule,
  ],
  controllers: [FlowController],
  providers: [FlowService, FlowRuntimeService, FlowSchedulerService],
  exports: [FlowService, FlowRuntimeService],
})
export class FlowModule {}
