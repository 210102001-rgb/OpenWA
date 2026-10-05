import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  HttpCode,
  HttpStatus,
  Header,
  Res,
  BadRequestException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery } from '@nestjs/swagger';
import { BillingService } from './billing.service';
import { BillingPackage } from './entities/billing-package.entity';
import { BillingInvoice, InvoiceStatus } from './entities/billing-invoice.entity';
import { BillingPaymentSettings } from './entities/billing-payment-settings.entity';
import {
  CreateBillingOrderDto,
  CreatePackageDto,
  UpdatePackageDto,
  CreateOrderDto,
  UpdateInvoiceStatusDto,
  UpdateInvoicePaymentDto,
  PackageResponseDto,
  InvoiceResponseDto,
} from './dto/billing.dto';
import { RequireRole, RequireUnscopedKey, CurrentApiKey } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('packages')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({ summary: 'List billing packages (active only by default)' })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiResponse({ status: 200, description: 'List of packages', type: [PackageResponseDto] })
  async listPackages(@Query('includeInactive') includeInactive?: string): Promise<BillingPackage[]> {
    return this.billingService.listPackages(includeInactive === 'true');
  }

  @Post('packages')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Create a billing package (superadmin only)' })
  @ApiResponse({ status: 201, description: 'Package created', type: PackageResponseDto })
  @ApiResponse({ status: 409, description: 'Package name already exists' })
  async createPackage(@Body() dto: CreatePackageDto): Promise<BillingPackage> {
    return this.billingService.createPackage(dto);
  }

  @Post('packages/seed')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Insert default packages when none exist (idempotent first-run helper)' })
  @ApiResponse({ status: 201, description: 'Package list after seeding', type: [PackageResponseDto] })
  async seedPackages(): Promise<BillingPackage[]> {
    return this.billingService.seedDefaultPackages();
  }

  @Patch('packages/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Update a billing package' })
  @ApiParam({ name: 'id', description: 'Package ID' })
  @ApiResponse({ status: 200, description: 'Package updated', type: PackageResponseDto })
  @ApiResponse({ status: 404, description: 'Package not found' })
  async updatePackage(@Param('id') id: string, @Body() dto: UpdatePackageDto): Promise<BillingPackage> {
    return this.billingService.updatePackage(id, dto);
  }

  @Delete('packages/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a billing package (invoices keep their snapshot)' })
  @ApiParam({ name: 'id', description: 'Package ID' })
  @ApiResponse({ status: 204, description: 'Package deleted' })
  @ApiResponse({ status: 404, description: 'Package not found' })
  async deletePackage(@Param('id') id: string): Promise<void> {
    return this.billingService.deletePackage(id);
  }

  @Get('invoices')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({ summary: 'List invoices, optionally filtered by session, status or scope' })
  @ApiQuery({ name: 'sessionId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: InvoiceStatus })
  @ApiQuery({ name: 'scope', required: false, enum: ['device', 'account'] })
  @ApiResponse({ status: 200, description: 'List of invoices', type: [InvoiceResponseDto] })
  async listInvoices(
    @Query('sessionId') sessionId?: string,
    @Query('status') status?: InvoiceStatus,
    @Query('scope') scope?: 'device' | 'account',
  ): Promise<BillingInvoice[]> {
    return this.billingService.listInvoices(sessionId, status, scope);
  }

  @Get('invoices/:id')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({ summary: 'Get invoice detail' })
  @ApiParam({ name: 'id', description: 'Invoice ID' })
  @ApiResponse({ status: 200, description: 'Invoice details', type: InvoiceResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async findInvoice(@Param('id') id: string): Promise<BillingInvoice> {
    return this.billingService.findInvoice(id);
  }

  @Get('invoices/:id/download')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({ summary: 'Download the invoice as a PDF document' })
  @ApiParam({ name: 'id', description: 'Invoice ID' })
  @ApiResponse({ status: 200, description: 'Invoice PDF' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @Header('Content-Type', 'application/pdf')
  async downloadInvoice(@Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    const invoice = await this.billingService.findInvoice(id);
    const pdf = await this.billingService.renderInvoicePdf(invoice);
    // Send the bytes explicitly: returning the Buffer lets Nest's Express adapter treat it as
    // an object and JSON-serialize it, so clients would download {"type":"Buffer",...} as .pdf.
    res.setHeader('Content-Length', String(pdf.length));
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    res.send(pdf);
  }

  @Patch('invoices/:id/status')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Mark an unpaid invoice as paid or cancelled (superadmin settlement)' })
  @ApiParam({ name: 'id', description: 'Invoice ID' })
  @ApiResponse({ status: 200, description: 'Invoice updated', type: InvoiceResponseDto })
  @ApiResponse({ status: 400, description: 'Invoice is already settled' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async setInvoiceStatus(@Param('id') id: string, @Body() dto: UpdateInvoiceStatusDto): Promise<BillingInvoice> {
    return this.billingService.setInvoiceStatus(id, dto);
  }

  @Get('payment')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({ summary: 'Get the global payment VA details shown on invoices' })
  async getPaymentSettings(): Promise<BillingPaymentSettings> {
    return this.billingService.getPaymentSettings();
  }

  @Patch('payment')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Update the global payment VA details (superadmin only)' })
  async updatePaymentSettings(@Body() dto: UpdateInvoicePaymentDto): Promise<BillingPaymentSettings> {
    return this.billingService.updatePaymentSettings(dto);
  }

  @Patch('invoices/:id/payment')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Set or update the VA number for an invoice (superadmin only)' })
  @ApiParam({ name: 'id', description: 'Invoice ID' })
  @ApiResponse({ status: 200, description: 'Invoice updated', type: InvoiceResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async setInvoicePayment(@Param('id') id: string, @Body() dto: UpdateInvoicePaymentDto): Promise<BillingInvoice> {
    return this.billingService.setInvoicePayment(id, dto);
  }

  @Post('orders')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Order a package for a device or for the whole account (creates an unpaid invoice)' })
  @ApiResponse({ status: 201, description: 'Invoice created', type: InvoiceResponseDto })
  @ApiResponse({ status: 400, description: 'sessionId is required for device orders' })
  @ApiResponse({ status: 404, description: 'Session or package not found' })
  async createBillingOrder(
    @Body() dto: CreateBillingOrderDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<BillingInvoice> {
    if (dto.scope === 'account') {
      return this.billingService.createAccountOrder(
        {
          packageId: dto.packageId,
          durationCount: dto.durationCount,
          durationUnit: dto.durationUnit,
          amount: dto.amount,
          notes: dto.notes,
        },
        apiKey?.name ? `Account (${apiKey.name})` : 'Account',
      );
    }
    if (!dto.sessionId) {
      throw new BadRequestException('sessionId is required when scope is device');
    }
    return this.billingService.createOrder(dto.sessionId, {
      packageId: dto.packageId,
      durationCount: dto.durationCount,
      durationUnit: dto.durationUnit,
      amount: dto.amount,
      notes: dto.notes,
    });
  }
}

/**
 * The per-session "Order" endpoint: `POST /sessions/:sessionId/orders`.
 * Lives under the sessions prefix (like templates) so the ApiKeyGuard's
 * `:sessionId` scope check applies to session-confined credentials.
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
