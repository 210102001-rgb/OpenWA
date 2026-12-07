import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RotatorPool } from './entities/rotator-pool.entity';
import { RotatorService } from './rotator.service';
import { RotatorController } from './rotator.controller';

/**
 * Fonnte-style recipient rotators (weighted pools for autoreply forwarding). Main-DB,
 * owner-scoped like the phonebook; imports no feature module so AutomationModule can
 * consume RotatorService without a cycle.
 */
@Module({
  imports: [TypeOrmModule.forFeature([RotatorPool], 'main')],
  controllers: [RotatorController],
  providers: [RotatorService],
  exports: [RotatorService],
})
export class RotatorModule {}
