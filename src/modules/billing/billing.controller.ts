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
  ForbiddenException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { BillingService } from './billing.service';
import { BillingPackage } from './entities/billing-package.entity';
import { BillingInvoice, InvoiceStatus } from './entities/billing-invoice.entity';
import { BillingPaymentSettings } from './entities/billing-payment-settings.entity';
import {
  CreateBillingOrderDto,
  CreatePackageDto,
  UpdatePackageDto,
  UpdateInvoiceStatusDto,
  UpdateInvoicePaymentDto,
  PackageResponseDto,
  InvoiceResponseDto,
} from './dto/billing.dto';
import { RequireRole, RequireUnscopedKey, CurrentApiKey } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { sessionScopeVisible } from '../../common/security/session-scope';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('packages')
  @RequireRole(ApiKeyRole.VIEWER)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'List billing packages (active only by default)',
    description:
      'Returns packages ordered by monthly price (then creation time). Inactive packages are hidden unless includeInactive=true. Requires an unscoped API key.',
  })
  @ApiQuery({
    name: 'includeInactive',
    required: false,
    type: Boolean,
    description: 'Pass true to also return deactivated packages',
    example: false,
  })
  @ApiResponse({ status: 200, description: 'List of packages', type: [PackageResponseDto] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async listPackages(@Query('includeInactive') includeInactive?: string): Promise<BillingPackage[]> {
    return this.billingService.listPackages(includeInactive === 'true');
  }

  @Post('packages')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Create a billing package (superadmin only)',
    description:
      'Creates an active package that sessions can be ordered against. The name must be unique. Requires an unscoped admin API key.',
  })
  @ApiBody({
    type: CreatePackageDto,
    examples: {
      regular: {
        summary: 'Monthly/annual IDR package',
        value: { name: 'Regular', monthlyPrice: 50000, annualPrice: 500000, currency: 'IDR' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Package created', type: PackageResponseDto })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 409, description: 'A package with this name already exists', type: ApiErrorResponseDto })
  async createPackage(@Body() dto: CreatePackageDto): Promise<BillingPackage> {
    return this.billingService.createPackage(dto);
  }

  @Post('packages/seed')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Insert default packages when none exist (idempotent first-run helper)',
    description:
      'Seeds the built-in Regular and Master packages only when the package table is empty; on a deployment that already has packages it changes nothing and returns the current list (including inactive ones). Requires an unscoped admin API key.',
  })
  @ApiResponse({ status: 201, description: 'Package list after seeding', type: [PackageResponseDto] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async seedPackages(): Promise<BillingPackage[]> {
    return this.billingService.seedDefaultPackages();
  }

  @ApiBody({
    type: UpdatePackageDto,
    examples: { example: { summary: 'Update package price', value: { monthlyPrice: 99000, annualPrice: 990000 } } },
  })
  @Patch('packages/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update a billing package',
    description:
      'Partially updates a package: only the fields present in the body change. Renaming to a name another package already uses is rejected. Setting isActive=false stops new orders against the package without touching existing invoices. Requires an unscoped admin API key.',
  })
  @ApiParam({ name: 'id', description: 'Package ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Package updated', type: PackageResponseDto })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Package not found', type: ApiErrorResponseDto })
  @ApiResponse({ status: 409, description: 'A package with this name already exists', type: ApiErrorResponseDto })
  async updatePackage(@Param('id') id: string, @Body() dto: UpdatePackageDto): Promise<BillingPackage> {
    return this.billingService.updatePackage(id, dto);
  }

  @Delete('packages/:id')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a billing package (invoices keep their snapshot)',
    description:
      'Deletes the package row. Invoices already issued against it keep their frozen name/price snapshot and stay readable; their package reference is cleared. Requires an unscoped admin API key.',
  })
  @ApiParam({ name: 'id', description: 'Package ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 204, description: 'Package deleted' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Package not found', type: ApiErrorResponseDto })
  async deletePackage(@Param('id') id: string): Promise<void> {
    return this.billingService.deletePackage(id);
  }

  @Get('invoices')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: 'List invoices, optionally filtered by session, status or scope',
    description:
      'Returns invoices newest first. A session-scoped API key only ever sees invoices for its allowed sessions: the sessionId filter can narrow that set but never widen it, and account-scope invoices stay invisible to scoped keys. Asking for a session outside the key scope returns an empty list.',
  })
  @ApiQuery({
    name: 'sessionId',
    required: false,
    description: 'Only invoices issued for this session',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: InvoiceStatus,
    description: 'Only invoices in this payment state',
    example: InvoiceStatus.UNPAID,
  })
  @ApiQuery({
    name: 'scope',
    required: false,
    enum: ['device', 'account'],
    description: 'Only device (per-session) or account-wide invoices',
    example: 'device',
  })
  @ApiResponse({ status: 200, description: 'List of invoices', type: [InvoiceResponseDto] })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient for this route', type: ApiErrorResponseDto })
  async listInvoices(
    @Query('sessionId') sessionId?: string,
    @Query('status') status?: InvoiceStatus,
    @Query('scope') scope?: 'device' | 'account',
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<BillingInvoice[]> {
    return this.billingService.listInvoices(sessionId, status, scope, apiKey?.allowedSessions);
  }

  @Get('invoices/:id')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: 'Get invoice detail',
    description:
      'Returns one invoice with its frozen package/price snapshot. A session-scoped key gets the same 404 for an invoice outside its scope as for a missing one, so it cannot probe other sessions’ invoices.',
  })
  @ApiParam({ name: 'id', description: 'Invoice ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Invoice details', type: InvoiceResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient for this route', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Invoice not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  async findInvoice(@Param('id') id: string, @CurrentApiKey() apiKey?: ApiKey): Promise<BillingInvoice> {
    return this.billingService.findInvoiceVisible(id, apiKey?.allowedSessions);
  }

  @Get('invoices/:id/download')
  @RequireRole(ApiKeyRole.VIEWER)
  @ApiOperation({
    summary: 'Download the invoice as a PDF document',
    description:
      'Renders the invoice as a PDF attachment named after the invoice number (e.g. INV-20261209-AB12CD.pdf), including the effective VA payment details. The same session-scope visibility rule as the invoice detail endpoint applies.',
  })
  @ApiParam({ name: 'id', description: 'Invoice ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiResponse({ status: 200, description: 'Invoice PDF (application/pdf attachment)' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: 'API key role is insufficient for this route', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Invoice not found, or outside the API key session scope',
    type: ApiErrorResponseDto,
  })
  @Header('Content-Type', 'application/pdf')
  async downloadInvoice(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<void> {
    const invoice = await this.billingService.findInvoiceVisible(id, apiKey?.allowedSessions);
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
  @ApiOperation({
    summary: 'Mark an unpaid invoice as paid or cancelled (superadmin settlement)',
    description:
      'Manual settlement: moves an unpaid invoice to paid (stamping paidAt) or cancelled. Settled invoices are terminal and cannot change state again. Requires an unscoped admin API key.',
  })
  @ApiParam({ name: 'id', description: 'Invoice ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: UpdateInvoiceStatusDto,
    examples: {
      paid: { summary: 'Mark paid after bank transfer', value: { status: 'paid', notes: 'Transfer received 9 Dec' } },
      cancelled: { summary: 'Cancel the invoice', value: { status: 'cancelled' } },
    },
  })
  @ApiResponse({ status: 200, description: 'Invoice updated', type: InvoiceResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invoice is already paid or cancelled, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Invoice not found', type: ApiErrorResponseDto })
  async setInvoiceStatus(@Param('id') id: string, @Body() dto: UpdateInvoiceStatusDto): Promise<BillingInvoice> {
    return this.billingService.setInvoiceStatus(id, dto);
  }

  @Get('payment')
  @RequireRole(ApiKeyRole.VIEWER)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Get the global payment VA details shown on invoices',
    description:
      'Returns the deployment-wide virtual-account details printed on invoices that carry no per-invoice override. On first use the settings row is created empty (all fields null). Requires an unscoped API key.',
  })
  @ApiResponse({ status: 200, description: 'Global payment VA details' })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async getPaymentSettings(): Promise<BillingPaymentSettings> {
    return this.billingService.getPaymentSettings();
  }

  @Patch('payment')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Update the global payment VA details (superadmin only)',
    description:
      'Partially updates the global VA number/bank/holder/note. Values are trimmed; an empty string or null clears the field. Invoices with their own VA override are unaffected. Requires an unscoped admin API key.',
  })
  @ApiBody({
    type: UpdateInvoicePaymentDto,
    examples: {
      setVa: {
        summary: 'Set the global VA',
        value: { vaNumber: '8808 0000 1111 2222', vaBank: 'BCA', vaName: 'PT Goffi Beacon' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated global payment VA details' })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  async updatePaymentSettings(@Body() dto: UpdateInvoicePaymentDto): Promise<BillingPaymentSettings> {
    return this.billingService.updatePaymentSettings(dto);
  }

  @Patch('invoices/:id/payment')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({
    summary: 'Set or update the VA number for an invoice (superadmin only)',
    description:
      'Sets the per-invoice VA override shown on this invoice and its PDF instead of the global payment details. Fields are trimmed; an empty string or null clears a field. Requires an unscoped admin API key.',
  })
  @ApiParam({ name: 'id', description: 'Invoice ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @ApiBody({
    type: UpdateInvoicePaymentDto,
    examples: {
      setVa: {
        summary: 'Assign a VA to this invoice',
        value: { vaNumber: '8808 0000 1111 2222', vaBank: 'BCA', vaName: 'PT Goffi Beacon' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Invoice updated', type: InvoiceResponseDto })
  @ApiResponse({ status: 400, description: 'Request validation failed', type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description: 'API key role is insufficient, or a session-scoped key is not permitted on this route',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Invoice not found', type: ApiErrorResponseDto })
  async setInvoicePayment(@Param('id') id: string, @Body() dto: UpdateInvoicePaymentDto): Promise<BillingInvoice> {
    return this.billingService.setInvoicePayment(id, dto);
  }

  @Post('orders')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Order a package for a device or for the whole account (creates an unpaid invoice)',
    description:
      'Issues an unpaid invoice with the package price and coverage period snapshotted at order time. scope=device bills one session (sessionId required); scope=account bills the whole deployment and needs an unscoped key. Month/year durations use the package prices, day/week are prorated from the monthly price, and an explicit amount overrides the computed price.',
  })
  @ApiBody({
    type: CreateBillingOrderDto,
    examples: {
      device: {
        summary: 'One month for one session',
        value: {
          scope: 'device',
          sessionId: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
          packageId: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
          durationCount: 1,
          durationUnit: 'month',
        },
      },
      account: {
        summary: 'One year for the whole account',
        value: {
          scope: 'account',
          packageId: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
          durationCount: 1,
          durationUnit: 'year',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Invoice created', type: InvoiceResponseDto })
  @ApiResponse({
    status: 400,
    description: 'sessionId missing for a device order, the package is inactive, or the body failed validation',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid API key', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'Account order attempted with a session-scoped key, the session is outside the key scope, or the key role is insufficient',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session or package not found', type: ApiErrorResponseDto })
  @ApiResponse({
    status: 409,
    description: 'A unique invoice number could not be generated',
    type: ApiErrorResponseDto,
  })
  async createBillingOrder(
    @Body() dto: CreateBillingOrderDto,
    @CurrentApiKey() apiKey?: ApiKey,
  ): Promise<BillingInvoice> {
    if (dto.scope === 'account') {
      // An account order bills the whole deployment, not one session — a session-restricted key
      // must never place one (the ApiKeyGuard fence cannot see the body-carried scope).
      if (apiKey?.allowedSessions != null && apiKey.allowedSessions.length > 0) {
        throw new ForbiddenException('Account orders require an unscoped API key');
      }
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
    if (!sessionScopeVisible(apiKey?.allowedSessions, dto.sessionId)) {
      throw new ForbiddenException("sessionId is outside the API key's allowed sessions");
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
