import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhonebookGroup } from './entities/phonebook-group.entity';
import { PhonebookContact } from './entities/phonebook-contact.entity';
import { PhonebookService } from './phonebook.service';
import { PhonebookController } from './phonebook.controller';

@Module({
  imports: [TypeOrmModule.forFeature([PhonebookGroup, PhonebookContact], 'main')],
  controllers: [PhonebookController],
  providers: [PhonebookService],
  exports: [PhonebookService],
})
export class PhonebookModule {}
