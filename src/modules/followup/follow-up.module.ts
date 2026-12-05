import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FollowUp } from './entities/follow-up.entity';
import { Session } from '../session/entities/session.entity';
import { FollowUpService } from './follow-up.service';
import { FollowUpSchedulerService } from './follow-up-scheduler.service';
import { FollowUpController } from './follow-up.controller';
import { MessageModule } from '../message/message.module';
import { PhonebookModule } from '../phonebook/phonebook.module';

/**
 * Fonnte-style Follow Ups. Sends ride BulkMessageService (MessageModule); session
 * existence is checked through the Session repository so this module needs no
 * SessionModule import. SendModule imports this module for the unified-send attachment.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([FollowUp], 'main'),
    TypeOrmModule.forFeature([Session], 'data'),
    MessageModule,
    PhonebookModule,
  ],
  controllers: [FollowUpController],
  providers: [FollowUpService, FollowUpSchedulerService],
  exports: [FollowUpService],
})
export class FollowUpModule {}
