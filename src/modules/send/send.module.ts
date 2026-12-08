import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RecurringSchedule } from './entities/recurring-schedule.entity';
import { UnifiedSendService } from './unified-send.service';
import { RecurringScheduleService } from './recurring-schedule.service';
import { RecurringSchedulerService } from './recurring-scheduler.service';
import { SendController } from './send.controller';
import { RecurringScheduleController } from './recurring.controller';
import { MessageModule } from '../message/message.module';
import { PhonebookModule } from '../phonebook/phonebook.module';
import { TemplateModule } from '../template/template.module';
import { SessionModule } from '../session/session.module';
import { GroupModule } from '../group/group.module';
import { ContactModule } from '../contact/contact.module';
import { FollowUpModule } from '../followup/follow-up.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([RecurringSchedule], 'main'),
    MessageModule,
    PhonebookModule,
    TemplateModule,
    SessionModule,
    GroupModule,
    ContactModule,
    FollowUpModule,
  ],
  controllers: [SendController, RecurringScheduleController],
  providers: [UnifiedSendService, RecurringScheduleService, RecurringSchedulerService],
  exports: [UnifiedSendService, RecurringScheduleService],
})
export class SendModule {}
