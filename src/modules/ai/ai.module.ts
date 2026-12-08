import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiProviderConfig } from './entities/ai-provider-config.entity';
import { KnowledgeEntry } from './entities/knowledge-entry.entity';
import { AiUsageLog } from './entities/ai-usage-log.entity';
import { AiService } from './ai.service';
import { AiReplyService } from './ai-reply.service';
import { AiProviderClient } from './ai-provider.client';
import { AiController } from './ai.controller';
import { Message } from '../message/entities/message.entity';
import { User } from '../auth/entities/user.entity';
import { ApiKey } from '../auth/entities/api-key.entity';
import { RotatorModule } from '../rotator/rotator.module';
import { DeviceSettingsModule } from '../device-settings/device-settings.module';

/**
 * Fase 4 AI reply: owner provider config + knowledge base + answering pipeline.
 * Imports no SessionModule/MessageModule (repositories + lazy MessageService only),
 * so the automation pipeline can reach it without a module cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([AiProviderConfig, KnowledgeEntry, AiUsageLog, User, ApiKey], 'main'),
    TypeOrmModule.forFeature([Message], 'data'),
    RotatorModule,
    DeviceSettingsModule,
  ],
  controllers: [AiController],
  providers: [AiService, AiReplyService, AiProviderClient],
  exports: [AiService, AiReplyService],
})
export class AiModule {}
