import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity';
import { Session } from '../session/entities/session.entity';
import { DisconnectAlertService } from './disconnect-alert.service';
import { EmailSettingsController } from './email-settings.controller';
import { EmailSettingsService } from './email-settings.service';
import { EmailSettings } from './entities/email-settings.entity';
import { MailService } from './mail.service';

/**
 * Notification email: SMTP sys_pref (settings/email endpoints), the nodemailer sender,
 * and the session-disconnect alert. Imports no feature module — only entities — so
 * SessionModule can consume DisconnectAlertService without a cycle. AuditService comes
 * from the global AuditModule.
 */
@Module({
  imports: [TypeOrmModule.forFeature([EmailSettings, User], 'main'), TypeOrmModule.forFeature([Session], 'data')],
  controllers: [EmailSettingsController],
  providers: [EmailSettingsService, MailService, DisconnectAlertService],
  exports: [EmailSettingsService, MailService, DisconnectAlertService],
})
export class MailModule {}
