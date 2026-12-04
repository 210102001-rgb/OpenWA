import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingPackage } from './entities/billing-package.entity';
import { BillingInvoice } from './entities/billing-invoice.entity';
import { BillingPaymentSettings } from './entities/billing-payment-settings.entity';
import { Session } from '../session/entities/session.entity';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { SessionOrderController } from './session-order.controller';

@Module({
  imports: [TypeOrmModule.forFeature([BillingPackage, BillingInvoice, BillingPaymentSettings, Session], 'data')],
  controllers: [BillingController, SessionOrderController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
