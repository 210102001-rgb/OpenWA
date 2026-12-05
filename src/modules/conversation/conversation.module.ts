import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConversationState } from './entities/conversation-state.entity';
import { ConversationStateService } from './conversation-state.service';

/**
 * Shared in-flight conversation state for the multi-step Fonnte features (chaining menus
 * in the automation module, submission forms in the submission module). Deliberately a
 * leaf module — TypeORM only — so both consumers can import it without a module cycle.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ConversationState], 'main')],
  providers: [ConversationStateService],
  exports: [ConversationStateService],
})
export class ConversationModule {}
