import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { BillingService } from './billing.service';
import { BillingInvoice } from './entities/billing-invoice.entity';
import { CreateOrderDto, InvoiceResponseDto } from './dto/billing.dto';
import { RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';

/**
 * The per-session "Order" endpoint: `POST /sessions/:sessionId/orders`.
 * Lives under the sessions prefix (like templates) so the ApiKeyGuard's
 * `:sessionId` scope check applies to session-confined credentials.
 *
 * Kept in its own file (not alongside BillingController) so the structural
 * route-fence guard, which reads one controller class per file, sees the
 * `:sessionId` session dimension on this controller's prefix.
 */
@ApiTags('billing')
@Controller('sessions/:sessionId/orders')
export class SessionOrderController {
  constructor(private readonly billingService: BillingService) {}

  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Order a package for the session (creates an unpaid invoice)' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 201, description: 'Invoice created', type: InvoiceResponseDto })
  @ApiResponse({ status: 404, description: 'Session or package not found' })
  async createOrder(@Param('sessionId') sessionId: string, @Body() dto: CreateOrderDto): Promise<BillingInvoice> {
    return this.billingService.createOrder(sessionId, dto);
  }

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List invoices for the session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Session invoices', type: [InvoiceResponseDto] })
  async listSessionOrders(@Param('sessionId') sessionId: string): Promise<BillingInvoice[]> {
    return this.billingService.listInvoices(sessionId);
  }
}
