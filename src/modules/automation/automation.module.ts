import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutomationRule } from './entities/automation-rule.entity';
import { AutomationRulesService } from './automation-rules.service';
import { AutomationRuleController } from './automation-rule.controller';
import { ConversationModule } from '../conversation/conversation.module';

/**
 * Imports no feature module that leads back to SessionModule: SessionModule imports this
 * one (the projector fires rule evaluation). ConversationModule is a TypeORM-only leaf.
 * The reply dependency (MessageService) and the submission runtime are resolved lazily
 * via ModuleRef inside the service for exactly that reason.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AutomationRule], 'data'), ConversationModule],
  controllers: [AutomationRuleController],
  providers: [AutomationRulesService],
  exports: [AutomationRulesService],
})
export class AutomationModule {}
