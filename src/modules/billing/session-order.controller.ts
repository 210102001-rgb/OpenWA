import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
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
  @ApiOperation({
    summary: 'Order a package for the session (creates an unpaid invoice)',
    description:
      'Issues an unpaid invoice for this session with the package price and coverage period snapshotted at order time. Month/year durations use the package prices, day/week are prorated from the monthly price, and an explicit amount overrides the computed price. A session-scoped key can only order for its allowed sessions.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: CreateOrderDto,
    examples: {
      monthly: {
        summary: 'One month at the package price',
        value: { packageId: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3', durationCount: 1, durationUnit: 'month' },
      },
      customAmount: {
        summary: 'Three months with a negotiated amount',
        value: {
          packageId: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
          durationCount: 3,
          durationUnit: 'month',
          amount: 135000,
          notes: 'Promo Q1',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Invoice created', type: InvoiceResponseDto })
  @ApiResponse({
    status: 400,
    description: 'The package is inactive, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session or package not found', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'A unique invoice number could not be generated',
    type: ApiErrorResponseDto,
  })
  async createOrder(@Param('sessionId') sessionId: string, @Body() dto: CreateOrderDto): Promise<BillingInvoice> {
    return this.billingService.createOrder(sessionId, dto);
  }

  @Get()
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List invoices for the session',
    description:
      'Returns every invoice issued for this session, newest first. A session-scoped key can only list its allowed sessions.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Session invoices', type: [InvoiceResponseDto] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Session is outside the API key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  async listSessionOrders(@Param('sessionId') sessionId: string): Promise<BillingInvoice[]> {
    return this.billingService.listInvoices(sessionId);
  }
}
