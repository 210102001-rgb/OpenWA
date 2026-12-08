import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhonebookGroup } from './entities/phonebook-group.entity';
import { PhonebookContact } from './entities/phonebook-contact.entity';
import { PhonebookService } from './phonebook.service';
import { PhonebookController } from './phonebook.controller';
import { SessionModule } from '../session/session.module';
import { ContactModule } from '../contact/contact.module';

@Module({
  // SessionModule/ContactModule feed the WhatsApp import (session scoping + engine contacts);
  // neither imports PhonebookModule back, so the dependency stays one-directional.
  imports: [TypeOrmModule.forFeature([PhonebookGroup, PhonebookContact], 'main'), SessionModule, ContactModule],
  controllers: [PhonebookController],
  providers: [PhonebookService],
  exports: [PhonebookService],
})
export class PhonebookModule {}
