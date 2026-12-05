import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Template } from './entities/template.entity';
import { PollTemplate } from './entities/poll-template.entity';
import { TemplateService } from './template.service';
import { TemplateController } from './template.controller';
import { PollTemplateService } from './poll-template.service';
import { PollTemplateController } from './poll-template.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Template], 'data'),
    // Poll templates are account-level (Fonnte), so they live on the main connection next to
    // the phonebook — unlike session-scoped text templates on the data connection.
    TypeOrmModule.forFeature([PollTemplate], 'main'),
  ],
  controllers: [TemplateController, PollTemplateController],
  providers: [TemplateService, PollTemplateService],
  exports: [TemplateService, PollTemplateService],
})
export class TemplateModule {}
