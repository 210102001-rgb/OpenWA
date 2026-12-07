import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Session } from '../session/entities/session.entity';
import { SessionSettings } from './entities/session-settings.entity';
import { QuickReply } from './entities/quick-reply.entity';
import { DeviceSettingsService } from './device-settings.service';
import { QuickReplyController, SessionSettingsController } from './device-settings.controller';

/**
 * Fonnte-style per-device settings (autoread, scope, response source, webhook toggles,
 * inbox, default reply) + quick replies. Imports no feature module — only entities — so
 * SessionModule, AutomationModule, and WebhookModule can all consume the service without
 * a cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SessionSettings, QuickReply], 'main'),
    TypeOrmModule.forFeature([Session], 'data'),
  ],
  controllers: [SessionSettingsController, QuickReplyController],
  providers: [DeviceSettingsService],
  exports: [DeviceSettingsService],
})
export class DeviceSettingsModule {}
