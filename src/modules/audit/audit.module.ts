import { Module, Global } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditLog } from './entities/audit-log.entity';
import { ApiCallLog } from './entities/api-call-log.entity';
import { AuditService } from './audit.service';
import { AuditController } from './audit.controller';
import { ApiCallLogInterceptor } from '../../common/interceptors/api-call-log.interceptor';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog, ApiCallLog], 'main')],
  controllers: [AuditController],
  providers: [
    AuditService,
    {
      provide: APP_INTERCEPTOR,
      useClass: ApiCallLogInterceptor,
    },
  ],
  exports: [AuditService, TypeOrmModule],
})
export class AuditModule {}
