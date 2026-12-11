import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsController } from './settings.controller';
import { UiSettings } from './entities/ui-settings.entity';
import { UiSettingsController } from './ui-settings.controller';
import { UiSettingsService } from './ui-settings.service';

/**
 * Deployment settings: the env-derived read-only /settings view, plus the
 * DB-backed dashboard module-visibility settings (/settings/ui). AuditService
 * comes from the global AuditModule.
 */
@Module({
  imports: [TypeOrmModule.forFeature([UiSettings], 'main')],
  controllers: [SettingsController, UiSettingsController],
  providers: [UiSettingsService],
})
export class SettingsModule {}
