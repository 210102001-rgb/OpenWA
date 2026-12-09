import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsInt, Min, Max, MaxLength, IsBoolean, IsUUID, IsIn } from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import { InvoiceStatus } from '../entities/billing-invoice.entity';

const NAME_MAX_LENGTH = 100;
const NOTES_MAX_LENGTH = 1024;
/** Upper bound for the duration count — guards against quantity typos (e.g. an extra zero). */
const MAX_DURATION_COUNT = 120;

export class CreatePackageDto {
  @ApiProperty({ description: 'Package display name', example: 'Regular', maxLength: NAME_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({ description: 'Price per 30 days in whole currency units (e.g. IDR)', example: 50000 })
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  monthlyPrice!: number;

  @ApiProperty({ description: 'Price per 365 days in whole currency units', example: 500000 })
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  annualPrice!: number;

  @ApiPropertyOptional({ description: 'ISO currency code', example: 'IDR', default: 'IDR' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}

export class UpdatePackageDto {
  @ApiPropertyOptional({ description: 'Package display name', example: 'Regular', maxLength: NAME_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiPropertyOptional({ description: 'Price per 30 days in whole currency units', example: 50000 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  monthlyPrice?: number;

  @ApiPropertyOptional({ description: 'Price per 365 days in whole currency units', example: 500000 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  annualPrice?: number;

  @ApiPropertyOptional({ description: 'ISO currency code', example: 'IDR' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ description: 'Inactive packages cannot be ordered', example: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateOrderDto {
  @ApiProperty({ description: 'Package to order for the session', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @IsUUID()
  packageId!: string;

  @ApiPropertyOptional({
    description: 'Duration quantity chosen at order time (pairs with durationUnit)',
    example: 1,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_COUNT)
  durationCount?: number;

  @ApiPropertyOptional({
    description: 'Duration unit chosen at order time',
    enum: ['day', 'week', 'month', 'year'],
    default: 'month',
  })
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  durationUnit?: 'day' | 'week' | 'month' | 'year';

  @ApiPropertyOptional({
    description: 'Final amount override. Omit for the automatic price from package + duration.',
    example: 75000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({
    description: 'Operator note stored on the invoice',
    example: 'Promo Q1',
    maxLength: NOTES_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class CreateBillingOrderDto {
  @ApiProperty({
    description: 'What the order applies to: one device (session) or the whole account',
    enum: ['device', 'account'],
    example: 'device',
  })
  @IsIn(['device', 'account'])
  scope!: 'device' | 'account';

  @ApiPropertyOptional({
    description: 'Session id — required when scope is device, ignored for account orders',
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string;

  @ApiProperty({ description: 'Package to order', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @IsUUID()
  packageId!: string;

  @ApiPropertyOptional({
    description: 'Duration quantity chosen at order time (pairs with durationUnit)',
    example: 1,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_COUNT)
  durationCount?: number;

  @ApiPropertyOptional({
    description: 'Duration unit chosen at order time',
    enum: ['day', 'week', 'month', 'year'],
    default: 'month',
  })
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  durationUnit?: 'day' | 'week' | 'month' | 'year';

  @ApiPropertyOptional({
    description: 'Final amount override. Omit for the automatic price from package + duration.',
    example: 75000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({
    description: 'Operator note stored on the invoice',
    example: 'Promo Q1',
    maxLength: NOTES_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class UpdateInvoiceStatusDto {
  @ApiProperty({ description: 'New invoice status', enum: InvoiceStatus, example: InvoiceStatus.PAID })
  @IsIn([InvoiceStatus.PAID, InvoiceStatus.CANCELLED])
  status!: InvoiceStatus.PAID | InvoiceStatus.CANCELLED;

  @ApiPropertyOptional({
    description: 'Operator note stored on the invoice',
    example: 'Promo Q1',
    maxLength: NOTES_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}

export class UpdateInvoicePaymentDto {
  @ApiPropertyOptional({
    description: 'Virtual account number for this invoice (set by super admin)',
    example: '8808 0000 1111 2222',
    maxLength: 100,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vaNumber?: string | null;

  @ApiPropertyOptional({ description: 'Bank name behind the VA', example: 'BCA', maxLength: 50, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vaBank?: string | null;

  @ApiPropertyOptional({
    description: 'Account holder name',
    example: 'PT Goffi Beacon',
    maxLength: 100,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vaName?: string | null;

  @ApiPropertyOptional({
    description: 'Extra payment instructions',
    example: 'Transfer before the due date',
    maxLength: NOTES_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  vaNote?: string | null;
}

export class PackageResponseDto {
  @ApiProperty({ description: 'Package ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  id!: string;

  @ApiProperty({ description: 'Package display name (unique)', example: 'Regular' })
  name!: string;

  @ApiProperty({ description: 'Price per 30 days in whole currency units', example: 50000 })
  monthlyPrice!: number;

  @ApiProperty({ description: 'Price per 365 days in whole currency units', example: 500000 })
  annualPrice!: number;

  @ApiProperty({ description: 'ISO currency code', example: 'IDR' })
  currency!: string;

  @ApiProperty({ description: 'Whether the package can currently be ordered', example: true })
  isActive!: boolean;

  @ApiProperty({ description: 'Creation timestamp', example: '2026-12-01T03:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp', example: '2026-12-09T03:00:00.000Z' })
  updatedAt!: Date;
}

export class InvoiceResponseDto {
  @ApiProperty({ description: 'Invoice ID', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  id!: string;

  @ApiProperty({ description: 'Human-readable invoice number (INV-YYYYMMDD-XXXXXX)', example: 'INV-20261209-AB12CD' })
  invoiceNumber!: string;

  @ApiProperty({
    description: 'What the order applies to: one device (session) or the whole account',
    enum: ['device', 'account'],
    example: 'device',
  })
  orderScope!: 'device' | 'account';

  @ApiPropertyOptional({
    description: 'Billed session ID; null for account-scope invoices',
    type: String,
    nullable: true,
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  sessionId!: string | null;

  @ApiProperty({
    description: 'Session name snapshot at order time (account label for account orders)',
    example: 'Sales phone',
  })
  sessionName!: string;

  @ApiPropertyOptional({
    description: 'Ordered package ID; null after the package is deleted',
    type: String,
    nullable: true,
    example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3',
  })
  packageId!: string | null;

  @ApiProperty({ description: 'Package name snapshot frozen at order time', example: 'Regular' })
  packageName!: string;

  @ApiProperty({ description: 'Invoice total in whole currency units', example: 50000 })
  amount!: number;

  @ApiProperty({ description: 'ISO currency code', example: 'IDR' })
  currency!: string;

  @ApiProperty({ description: 'Coverage label for the billed period', example: 'November 2026' })
  billingPeriod!: string;

  @ApiProperty({ description: 'Payment state', enum: InvoiceStatus, example: InvoiceStatus.UNPAID })
  status!: InvoiceStatus;

  @ApiPropertyOptional({
    description: 'Coverage period start',
    type: String,
    nullable: true,
    example: '2026-11-01T00:00:00.000Z',
  })
  periodStart!: Date | null;

  @ApiPropertyOptional({
    description: 'Coverage period end',
    type: String,
    nullable: true,
    example: '2026-11-30T23:59:59.999Z',
  })
  periodEnd!: Date | null;

  @ApiPropertyOptional({
    description: 'When the invoice was marked paid; null while unpaid or cancelled',
    type: String,
    nullable: true,
    example: '2026-12-09T03:00:00.000Z',
  })
  paidAt!: Date | null;

  @ApiPropertyOptional({
    description: 'Operator note stored on the invoice',
    type: String,
    nullable: true,
    example: 'Promo Q1',
  })
  notes!: string | null;

  @ApiPropertyOptional({
    description: 'Per-invoice VA override number; null falls back to the global payment settings',
    type: String,
    nullable: true,
    example: '8808 0000 1111 2222',
  })
  vaNumber!: string | null;

  @ApiPropertyOptional({
    description: 'Bank name behind the VA override',
    type: String,
    nullable: true,
    example: 'BCA',
  })
  vaBank!: string | null;

  @ApiPropertyOptional({
    description: 'VA account holder name',
    type: String,
    nullable: true,
    example: 'PT Goffi Beacon',
  })
  vaName!: string | null;

  @ApiPropertyOptional({
    description: 'Extra payment instructions for this invoice',
    type: String,
    nullable: true,
    example: 'Transfer before the due date',
  })
  vaNote!: string | null;

  @ApiProperty({ description: 'Creation timestamp', example: '2026-12-01T03:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp', example: '2026-12-09T03:00:00.000Z' })
  updatedAt!: Date;
}
